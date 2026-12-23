import {isDeepStrictEqual} from 'node:util'
import {
  bindRun, commitUpdates, eligibleRow, emptyOutstanding, finishProposals,
  reconcileRun, recordRun,
} from '../src/lib/outstanding.mjs'
import {legacyRestockTeamsPayload} from './restock-teams-card.mjs'
import {inventoryMissDays} from './restock-inventory-review.mjs'
import {prepareRestockTeams, teamsNotice} from './restock-teams-delivery.mjs'
import {restoreHistoricalLinks, teamsEnabled} from './outstanding-teams.mjs'

export const desk = 'public-shared-v1'
function fail(status, message) { throw Object.assign(new Error(message), {status}) }
const conflict = () => fail(409,'Another computer changed the shared desk. Reload before saving.')

export function publicView(state) {
  const {items,bindings,submissions,imported} = state
  // Never send the worker's receipt credentials, connector requests or operator
  // evidence to the shared desk. Only expose the status needed for the timeline.
  const deliveries = state.deliveries.map(({id,at,kind,status,reportId,error,link,cancelled,unrecoverable}) =>
    ({id,at,kind,status,reportId,error,link,cancelled,unrecoverable}))
  return {items,bindings,deliveries,processed:state.processed,submissions:submissions.slice(-100),imported}
}

function legacyReport(id, at, payload, receipt) {
  const failed = ['invalid-card','not-configured','too-large','invalid-url'].includes(receipt.status)
  return {id, at, kind:'report', legacy:true, payload,
    status:failed ? 'failed' : 'review',
    error:failed ? teamsNotice(receipt) : 'Check the original Teams report before registering its message ID.'}
}

// A first read is a dry reconstruction. Commit the snapshot in the next
// successful transaction, including a Clear or Undo as the first action.
export async function loadLedger(store, manifest) {
  const persisted = await store.outstanding(desk)
  if (persisted) return persisted
  const state = emptyOutstanding()
  const runs = new Map()
  const receipts = new Map()
  const links = new Map()
  for (let i = 0; i < manifest.entries.length; i += 6) {
    const chunk = manifest.entries.slice(i,i+6)
    const values = store.history ? await store.history(desk,chunk.map(entry => entry.id)) :
      await Promise.all(chunk.map(({id}) => Promise.all([store.run(desk,id),store.teamsReceipt(desk,id)])))
    for (const [index, {id,version}] of chunk.entries()) {
      const [record,receipt,link] = values[index]
      if (record?.version !== version) conflict()
      runs.set(id,record.run)
      if (receipt) receipts.set(id,receipt)
      if (link && link.id === id && record.run.id === id && receipt?.status === 'accepted' && receipt.finishedAt) {
        links.set(id,link)
      }
    }
  }
  let skipped = 0
  // A receipt dates the original finish claim. The connector's recordedAt is
  // later. Handoffs and all-found packets may have only their print time.
  const history = [...runs].map(([id,run]) => ({
    id, availableAt:Math.max(Date.parse(run.printedAt),Date.parse(receipts.get(id)?.finishedAt ?? run.printedAt)),
  }))
  for (const run of runs.values()) {
    if (!Number.isFinite(Date.parse(run.printedAt))) { skipped++; continue }
    bindRun(state,run)
    if (!run.closed && !run.consumed) continue
    const saved = receipts.get(run.id)
    const at = saved?.finishedAt ?? run.printedAt
    const view = reconcileRun(state,run)
    if (saved) {
      // Preserve print order, including Additional runs completed out of order.
      // Later finds still resolve the ledger, but cannot change a posted card.
      const cutoff = Date.parse(at)
      const ids = history.filter(entry => entry.id === run.id || entry.availableAt <= cutoff).map(entry => entry.id)
      const days = await inventoryMissDays(run,ids,id => runs.get(id))
      let payload
      try { payload = legacyRestockTeamsPayload({...run,rows:run.rows.filter(eligibleRow)},at,days) }
      catch { skipped++ }
      state.deliveries.push(legacyReport(run.id,at,payload,saved))
    }
    recordRun(state,view,{reportId:saved ? run.id : undefined,at,importing:true,handoff:run.consumed && !saved})
  }
  restoreHistoricalLinks(state.deliveries,links)
  const open = state.items.filter(item => item.quantity).length
  state.imported = {open,resolved:state.items.length-open,skipped}
  return {revision:0,state}
}

export function workerContext(store, env) {
  async function read() {
    const manifest = await store.manifest(desk)
    const ledger = await loadLedger(store,manifest)
    return {manifest,ledger}
  }
  return {
    env,
    read: async () => (await read()).ledger.state.deliveries,
    async update(mutate) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const {manifest,ledger} = await read()
        const result = mutate(ledger.state.deliveries)
        ledger.revision++
        if (await store.commit(desk,manifest.revision,manifest,[],[],null,ledger)) return result
      }
      conflict()
    },
  }
}

function validateFinish(original,run,state,submission) {
  if (!original || original.closed || original.consumed || !run.closed || run.consumed ||
    original.printedAt !== run.printedAt || original.kind !== run.kind || !isDeepStrictEqual(original.rows,run.rows)) {
    fail(400,'Finish requires the open checklist with its original printed lines.')
  }
  const view = reconcileRun(state,{...run,closed:false})
  if (!view.rows.length || view.rows.some(row => !view.results[row.id]?.status || view.results[row.id].autoUnchecked)) {
    fail(400,'Every checklist line needs a recorded result before finishing.')
  }
  if (finishProposals(state,view).length && !submission) {
    fail(400,'Review previously missing items before finishing.')
  }
  return view
}

function reportFor(state,run,env,at,enabled) {
  const products = new Map(state.items.filter(item => item.quantity).map(item => [item.key,item]))
  const days = new Map()
  for (const row of run.rows) {
    const item = products.get(row.key)
    if (item) days.set(row.key,item.days.length)
  }
  const report = {...run,rows:run.rows.filter(eligibleRow)}
  const delivery = prepareRestockTeams(report,new Date(at),env.RESTOCKULATOR_TEAMS_WEBHOOK_URL,days)
  if (!delivery) return
  if (!state.deliveries.some(job => job.id === run.id)) {
    const {payload} = delivery
    if (enabled && payload) {
      state.deliveries.push({id:run.id, at, kind:'report', payload, status:'pending'})
    } else {
      state.deliveries.push(legacyReport(run.id,at,payload,delivery.receipt))
    }
  }
  return delivery
}

export async function updateLedger(store, ledger, prior, body, env) {
  const {state} = ledger
  const {finishRunId, submission} = body
  const enabled = teamsEnabled(env)
  const previousJobs = state.deliveries.length
  let delivery
  if (submission && state.submissions.includes(submission.id)) conflict()
  if (finishRunId && (!prior.has(finishRunId) || !body.changes.some(run => run.id === finishRunId))) {
    fail(400,'Finish requires an existing open checklist.')
  }
  if (submission && !finishRunId) {
    if (!submission.changes.length || body.changes.length || !isDeepStrictEqual(body.ids,[...prior.keys()])) fail(400,'Save checklist edits before submitting updates.')
    commitUpdates(state,submission)
  }
  // Process closures in print order. A handoff can introduce all earlier
  // misses and a new regular packet in the same revision.
  const changes = new Map(body.changes.map(run => [run.id,run]))
  for (const id of body.ids) {
    const run = changes.get(id)
    if (!run) continue
    if (!Number.isFinite(Date.parse(run.printedAt))) fail(400,'Invalid checklist print date.')
    if (!prior.has(id)) bindRun(state,run)
    // Undo can restore a consumed, previously unfinished packet. The handoff
    // bound its misses to the paper so another finish reuses those exact copies.
    if (prior.has(id) && !run.closed && !run.consumed && state.processed.includes(id)) {
      const saved = await store.run(desk,id)
      if (saved?.version !== prior.get(id)) conflict()
      if (saved.run.consumed) state.processed = state.processed.filter(processed => processed !== id)
    }
    if (finishRunId === id) {
      const original = await store.run(desk,id)
      if (original?.version !== prior.get(id)) conflict()
      const view = validateFinish(original.run,run,state,submission)
      const at = new Date().toISOString()
      recordRun(state,view,{at,submission,reportId:id})
      delivery = reportFor(state,view,env,at,enabled)
    } else if ((run.closed || run.consumed) && !state.processed.includes(id)) {
      const view = reconcileRun(state,{...run,closed:false,consumed:false})
      recordRun(state,view,{importing:!prior.has(id),handoff:run.consumed})
    }
  }
  for (const job of state.deliveries.slice(previousJobs)) {
    if (job.status !== 'pending') continue
    if (enabled) {
      job.teamId = env.RESTOCKULATOR_TEAMS_TEAM_ID
      job.channelId = env.RESTOCKULATOR_TEAMS_CHANNEL_ID
    } else if (job.kind !== 'report') {
      job.status = 'failed'
      job.error = 'Teams follow-ups are not configured. This update was saved.'
    }
  }
  ledger.revision++
  return delivery
}
