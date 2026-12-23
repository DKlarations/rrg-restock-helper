import { readFile } from 'node:fs/promises'

// Operator-only. The CLI can recover receipts and release a reviewed hold. It
// never calls a webhook, posts a message or reruns an old Power Automate flow.
const [action, id, path, ...extra] = process.argv.slice(2)
async function main() {
  const env = process.env
  const origin = URL.parse(env.RESTOCKULATOR_ORIGIN)
  const secret = env.RESTOCKULATOR_TEAMS_RECOVERY_SECRET
  if (!origin || origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' ||
      origin.search || origin.hash || !secret || !env.RESTOCKULATOR_TEAMS_TEAM_ID || !env.RESTOCKULATOR_TEAMS_CHANNEL_ID) {
    throw new Error('Review the private recovery settings in docs/OUTSTANDING-TEAMS.md.')
  }
  const edit = ['register','retry','unrecoverable','standalone'].includes(action)
  if (extra.length || !edit && !['list','inspect'].includes(action) || edit !== !!path ||
      (action === 'list' ? !/^\d+$/.test(id ?? '0') : !id)) {
    throw new Error('Choose list [offset], inspect <id> or register|retry|unrecoverable|standalone <id> <evidence.json>.')
  }
  const body = {
    ...(edit ? JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,'')) : {}),
    ...(action === 'list' ? {offset:Number(id ?? 0)} : {id}),
    teamId:env.RESTOCKULATOR_TEAMS_TEAM_ID, channelId:env.RESTOCKULATOR_TEAMS_CHANNEL_ID,
  }
  const response = await fetch(origin.origin + '/api/checklists?teams=' + action, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(30_000),
    headers:{'Content-Type':'application/json', 'x-restock-teams-secret':secret}, body:JSON.stringify(body),
  })
  if (!response.ok) throw new Error('Recovery request returned HTTP ' + response.status + '. Inspect the saved delivery before retrying.')
  console.log(JSON.stringify(await response.json(),null,2))
}
main().catch(error => {
  console.error(error instanceof SyntaxError ? 'Invalid recovery evidence or response JSON.' : error.message)
  process.exitCode = 1
})
