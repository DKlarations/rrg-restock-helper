// A session's metadata, catalog, and numbered events live in a single hash.
// Check the previous generation + revision before appending or resetting it.
// Promotion swaps a complete, expiring upload into place in one transaction.
const commitScript = `
if (redis.call('HGET',KEYS[1],'meta') or '') ~= ARGV[1] then return 0 end
if #KEYS == 2 then
  if redis.call('HGET',KEYS[2],'meta') ~= ARGV[4] then return 0 end
  redis.call('RENAME',KEYS[2],KEYS[1])
  redis.call('PERSIST',KEYS[1])
elseif ARGV[3] == 'clear' then
  redis.call('DEL',KEYS[1])
end
for i = 6,#ARGV,2 do redis.call('HSET',KEYS[1],ARGV[i],ARGV[i+1]) end
redis.call('HSET',KEYS[1],'meta',ARGV[2])
if ARGV[5] ~= '0' then redis.call('PEXPIREAT',KEYS[1],ARGV[5]) end
return 1`

const attemptScript = `
local count = tonumber(redis.call('GET',KEYS[1]) or '0')
if count >= tonumber(ARGV[2]) then return 0 end
if ARGV[1] == '1' then redis.call('SET',KEYS[1],count+1,'EX',60) end
return 1`

const presenceScript = `
redis.call('HSET',KEYS[1],ARGV[1],ARGV[2])
redis.call('EXPIRE',KEYS[1],86400)
return redis.call('HVALS',KEYS[1])`

export function redisInventory(env = process.env, request = fetch) {
  const prefix = ['RESTOCKULATOR_REDIS_REST', 'UPSTASH_REDIS_REST', 'KV_REST_API'].find(
    (name) => env[name + '_URL'] && env[name + '_TOKEN'],
  )
  const url = env[prefix + '_URL']
  if (!prefix || !/^https:\/\//.test(url)) throw new Error('Inventory storage is not configured')
  const key = (name) => 'restockulator:{inventory-v1}:' + name
  async function run(args) {
    const response = await request(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(12_000),
      headers: { Authorization: 'Bearer ' + env[prefix + '_TOKEN'], 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    })
    if (!response.ok) throw new Error('Redis is unavailable')
    const data = await response.json()
    if (data.error || !Object.hasOwn(data, 'result')) throw new Error('Redis command failed')
    return data.result
  }
  return {
    read: (name, fields) => run(['HMGET', key(name), ...fields]),
    value: (name) => run(['GET', key(name)]),
    set: (name, value, seconds) => run(['SET', key(name), value, 'EX', seconds]),
    attempt: async (name, failed, limit) =>
      (await run(['EVAL', attemptScript, 1, key(name), failed ? 1 : 0, limit])) === 1,
    presence: (name, device, value) => run(['EVAL', presenceScript, 1, key(name), device, value]),
    commit: async (name, before, after, { entries = [], clear = false, source, sourceMeta, expires = 0 } = {}) => {
      const keys = source ? [key(name), key(source)] : [key(name)]
      const result = await run([
        'EVAL',
        commitScript,
        keys.length,
        ...keys,
        before ?? '',
        after,
        clear ? 'clear' : '',
        sourceMeta ?? '',
        String(expires),
        ...entries.flat(),
      ])
      return result === 1
    },
  }
}
