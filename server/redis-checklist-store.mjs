import { ChecklistError, emptyManifest } from './checklist-api.mjs'

// An entire print/handoff, including closures of older runs, is a single transaction.
// Run data stays opaque so Redis does not coerce an empty JS array into an object.
const commitScript = `
local revision = redis.call('HGET',KEYS[1],'revision') or '0'
if revision ~= ARGV[1] then return 0 end
if ARGV[7] ~= '' then
  local version = redis.call('HGET',KEYS[1],'outstandingRevision') or '0'
  if tonumber(version) + 1 ~= tonumber(ARGV[7]) then return 0 end
  redis.call('HSET',KEYS[1],'outstandingRevision',ARGV[7],'outstanding',ARGV[8])
end
local pairsCount = tonumber(ARGV[4])
for i = 1,pairsCount do
  redis.call('HSET',KEYS[1],ARGV[7 + i*2],ARGV[8 + i*2])
end
for i = 9 + pairsCount*2,#ARGV do redis.call('HDEL',KEYS[1],ARGV[i]) end
redis.call('HSET',KEYS[1],'manifest',ARGV[3],'revision',ARGV[2])
if ARGV[5] ~= '' and redis.call('HSETNX',KEYS[1],ARGV[5],ARGV[6]) == 1 then return 2 end
return 1`

export function redisDesk(env = process.env, request = fetch) {
  const pair = [['RESTOCKULATOR_REDIS_REST_URL','RESTOCKULATOR_REDIS_REST_TOKEN'],
    ['UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN'],['KV_REST_API_URL','KV_REST_API_TOKEN']]
    .find(([url, token]) => env[url] && env[token])
  if (!pair || !/^https:\/\//.test(env[pair[0]])) {
    throw new ChecklistError(503, 'Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in the Restockulator server environment, then redeploy to enable shared checklists.')
  }
  async function command(args) {
    const response = await request(env[pair[0]], {
      method:'POST', headers:{Authorization:'Bearer ' + env[pair[1]], 'Content-Type':'application/json'},
      body:JSON.stringify(args), redirect:'error', signal:AbortSignal.timeout(12000),
    })
    if (!response.ok) throw new Error('Redis unavailable')
    const data = await response.json()
    if (data.error || !Object.hasOwn(data, 'result')) throw new Error('Redis command failed')
    return data.result
  }
  const key = desk => 'restockulator:checklist:v1:' + desk
  async function get(desk, field) {
    const raw = await command(['HGET',key(desk),field])
    return raw === null ? null : JSON.parse(raw)
  }
  // A damaged optional link must never make the checklist itself unreadable.
  function historicalLink(raw) {
    if (!raw) return null
    let link
    try { link = JSON.parse(raw) } catch { return null }
    if (env.RESTOCKULATOR_TEAMS_TEAM_ID && link?.teamId !== env.RESTOCKULATOR_TEAMS_TEAM_ID) return null
    if (env.RESTOCKULATOR_TEAMS_CHANNEL_ID && link?.channelId !== env.RESTOCKULATOR_TEAMS_CHANNEL_ID) return null
    return link
  }
  return {
    manifest: async desk => await get(desk,'manifest') ?? emptyManifest(),
    outstanding: desk => get(desk, 'outstanding'),
    async history(desk, ids) {
      const values = await command(['HMGET',key(desk),...ids.flatMap(id => ['run:' + id,'teams:' + id,'teamsLink:' + id])])
      return ids.map((_, i) => [JSON.parse(values[3*i]),JSON.parse(values[3*i+1]),historicalLink(values[3*i+2])])
    },
    run: (desk, id) => get(desk,'run:' + id),
    teamsReceipt: (desk, id) => get(desk,'teams:' + id),
    saveTeamsReceipt: (desk, id, receipt) => command(['HSET',key(desk),'teams:' + id,JSON.stringify(receipt)]),
    async commit(desk, expected, next, changes, removed, reservation, ledger) {
      const pairs = changes.flatMap(run => ['run:' + run.id, JSON.stringify({version:next.revision,run})])
      const value = await command(['EVAL',commitScript,'1',key(desk),String(expected),String(next.revision),
        JSON.stringify(next),String(changes.length),reservation ? 'teams:' + reservation.id : '',
        reservation ? JSON.stringify(reservation.receipt) : '',ledger ? String(ledger.revision) : '',
        ledger ? JSON.stringify(ledger) : '',...pairs,...removed.map(id => 'run:' + id)])
      return value === 0 ? false : {reserved:value === 2}
    },
  }
}
