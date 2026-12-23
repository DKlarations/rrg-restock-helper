// Read-only migration rehearsal. No product data, checklist notes or IDs are
// written to disk or printed. Does not register messages or call a workflow.
import assert from 'node:assert/strict'
import {loadLedger,publicView} from '../server/outstanding-desk.mjs'
import {eligibleRow} from '../src/lib/outstanding.mjs'

const url = new URL('/api/checklists',process.argv[2])
if (url.protocol !== 'https:' && url.hostname !== '127.0.0.1') throw new Error('Use HTTPS or a local server.')
async function read(query = '') {
  const response = await fetch(url.href + query,{method:'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)})
  if (!response.ok) throw new Error('Could not obtain a consistent checklist snapshot. HTTP ' + response.status)
  return response.json()
}

const manifest = await read()
const history = new Map()
for (let i = 0; i < manifest.entries.length; i+=4) {
  await Promise.all(manifest.entries.slice(i,i+4).map(async ({id,version}) => {
    const run = await read('?' + new URLSearchParams({run:id,version}))
    assert.equal(run.id === id,true)
    history.set(id,{run,version})
  }))
}
assert.equal((await read()).revision,manifest.revision,'The desk changed during the read. Try again.')
// The public API deliberately never returns the operator's Teams receipts.
const source = {outstanding:()=>null,run:(_,id)=>history.get(id),teamsReceipt:()=>null}
const {state} = await loadLedger(source,manifest)
assert.ok(JSON.stringify(state) === JSON.stringify((await loadLedger(source,manifest)).state))
const open = state.items.filter(item => item.quantity)
assert.equal(new Set(open.map(item => item.key)).size,open.length)
assert.equal(state.deliveries.length,0)
const inputs = new Map()
let closed = 0
for (const {run} of history.values()) {
  if (!run.closed && !run.consumed) continue
  closed++
  for (const row of run.rows) {
    if (!eligibleRow(row)) continue
    const result = run.results[row.id]
    if (result?.autoUnchecked || !result) continue
    if (['miss','out','partial-out'].includes(result.status) && row.qtyToPull > 0) {
      inputs.set(row.key,(inputs.get(row.key) ?? 0)+row.qtyToPull-(result.count ?? 0))
    }
  }
}
for (const item of state.items) {
  assert.ok(inputs.has(item.key) && inputs.get(item.key) >= item.quantity - 1e-6)
  assert.ok(item.pull >= 0 && item.verify >= 0 && item.quantity+1e-6 >= item.pull+item.verify)
  assert.ok(new Set(item.days).size === item.days.length)
  assert.ok(item.lots.every(lot => lot.count > 0))
}
console.log(JSON.stringify({revision:manifest.revision,reports:history.size,closed,
  productsWithConfirmedMiss:inputs.size,...state.imported,
  unitsOpen:open.reduce((n,item)=>n+item.quantity,0),
  unitsToPull:open.reduce((n,item)=>n+item.pull,0),
  unitsToVerify:open.reduce((n,item)=>n+item.verify,0),
  publicHistoryBytes:Buffer.byteLength(JSON.stringify(publicView(state))),
  repeatable:true,notifications:0},null,2))
