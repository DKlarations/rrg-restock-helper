// Shared by the desk preview and the server. Only the server commits a transition.
// A lot is a quantity first reported on one paper line. Moving a lot between
// pull, verify and check never creates a second copy of it.
const date = new Intl.DateTimeFormat('en-US', { timeZone:'America/Chicago', month:'long', day:'numeric' })
const day = new Intl.DateTimeFormat('en-CA', { timeZone:'America/Chicago' })
const round = n => Math.round(n * 1e6) / 1e6
const total = (lots, kind) => round(lots.reduce((n, lot) => n + (!kind || lot.kind === kind ? lot.count : 0), 0))
const timestamp = at => Date.parse(at)
const active = (state, key) => state.items.find(item => item.key === key && item.quantity > 0)
const working = lot => lot.kind === 'pull' || lot.kind === 'verify'
const delivery = (state, id) => state.deliveries.find(job => job.id === id)
const requireThat = (condition, message) => {
  if (!condition) throw Object.assign(new Error(message), {status:400})
}
export function emptyOutstanding() {
  return {items:[], deliveries:[], bindings:[], processed:[], submissions:[]}
}

export const actionNeededDays = 4

export function priorityReason(item) {
  if (item.reason === 'shipment') return 'Restocked, inventory unresolved'
  if (item.reason === 'shortage') return 'Confirmed shortage'
  return item.days.length >= actionNeededDays ? 'Missing on ' + item.days.length + ' days' : ''
}

function recount(item) {
  item.lots.sort((a,b) => a.order - b.order)
  item.quantity = total(item.lots)
  item.pull = total(item.lots,'pull')
  item.verify = total(item.lots,'verify')
  if (item.lots.some(lot => lot.kind === 'shipment')) item.reason = 'shipment'
  else if (item.lots.some(lot => lot.kind === 'check')) item.reason = 'shortage'
  // Partial progress keeps the previous priority even when only pull lots remain.
}

function take(item, count, test = () => true) {
  const removed = []
  for (const lot of item.lots) {
    if (count <= 0) break
    if (!test(lot)) continue
    const used = Math.min(count, lot.count)
    removed.push({...lot, count:used})
    lot.count = round(lot.count - used)
    count = round(count - used)
  }
  item.lots = item.lots.filter(lot => lot.count > 0)
  return removed
}

function appendEvent(item, event) {
  item.history.push(event)
  item.version++
}

// A confirmed correction reconciles the whole remaining discrepancy. The
// difference between the actual balances can be larger or smaller than it.
export function adjustmentQuantity(item, found = 0) {
  return Math.max(0, round(item.quantity - found))
}

function applyChange(item, change, id, at) {
  const {found=0, received=0, adjusted=0, correct=0, before, after, reverseId, restore=0} = change
  const note = change.note?.trim()
  const accounted = round(found + adjusted + correct)
  requireThat(item.version === change.version, item.item + ' changed. Review the latest quantity and update your draft.')
  for (const n of [found, received, adjusted, correct, restore]) {
    requireThat(Number.isFinite(n) && n >= 0 && n <= 1e9 && n === round(n), 'Enter a valid quantity.')
  }
  requireThat(!note || note.length <= 500, 'Use a note of 500 characters or less.')
  const event = {id, at, note, reportId:item.reportId, previousReason:item.reason}
  const initial = item.quantity
  const details = []
  if (reverseId) {
    const prior = item.history.find(entry => entry.id === reverseId)
    requireThat(!accounted && !received && note && restore > 0 && restore <= (prior?.restorable ?? 0),
      'Choose a recorded quantity to restore and explain the correction.')
    let left = restore
    // Restore from the end so that the oldest confirmed finds remain matched.
    for (const lot of prior.taken.slice().reverse()) {
      if (left <= 0 || !lot.count) continue
      let amount = Math.min(lot.count, left)
      if (lot.shippedBy === prior.id) {
        const pending = take(item, amount, x => x.shippedBy === prior.id && x.source === lot.source)
        amount = total(pending)
      }
      if (amount <= 0) continue
      const restored = {...lot,count:amount}
      if (restored.shippedBy === prior.id) delete restored.shippedBy
      item.lots.push(restored)
      lot.count = round(lot.count - amount)
      left = round(left - amount)
    }
    requireThat(!left, 'These copies have already been accounted for. Refresh the item.')
    prior.restorable = round(prior.restorable - restore)
    event.reverseId = reverseId
    event.reportId = prior.reportId
    if (prior.shipment && !item.lots.some(lot => lot.shippedBy === prior.id)) {
      item.reason = prior.previousReason ?? 'miss'
    }
    event.corrects = prior.replacementDeliveryId ?? prior.deliveryId
    const reopened = round(total(item.lots)-initial)
    details.push('Correction.' + (reopened ? ' Restored ' + reopened + ' outstanding.' : '') +
      (restore > reopened ? ' Restored ' + round(restore-reopened) + ' to the pull list.' : ''))
  } else {
    requireThat(!restore && initial > 0, 'Select an open product.')
    requireThat(accounted || received || note, 'Enter quantities or add a progress note.')
    requireThat(accounted <= initial, 'An update cannot account for more than the outstanding quantity.')
    if (adjusted) {
      requireThat(Number.isFinite(before) && Number.isFinite(after) && before !== after &&
        Math.abs(before) <= 1e9 && Math.abs(after) <= 1e9, 'Enter the actual, different Grindless balances before and after adjustment.')
      requireThat(!correct && adjusted === adjustmentQuantity(item,found),
        'An inventory adjustment resolves all remaining missing copies.')
    }
    const taken = take(item,round(found + correct))
    if (found) details.push('Found ' + found + ' of ' + initial + '.')
    if (correct) details.push('Inventory already correct. Verified ' + correct + '.')
    if (received) {
      const supplied = take(item,received,working)
      requireThat(total(supplied) === received, 'A shipment can only fill remaining shelf work.')
      if (adjusted) {
        // These pulls were filled from new stock, and their original copies
        // are part of the correction. Keep one reversible quantity per copy.
        taken.push(...supplied)
      } else {
        for (const lot of supplied) {
          taken.push({...lot,shippedBy:id})
          item.lots.push({...lot,kind:'shipment',shippedBy:id})
        }
        event.shipment = true
      }
      details.push('Restocked ' + received + ' from new stock.')
    }
    if (adjusted) {
      taken.push(...take(item,round(adjusted - received)))
      details.push('Grindless adjusted from ' + before + ' to ' + after + '. Inventory now correct.')
      item.stock = after
      item.stockAt = at
    }
    if (taken.length) {
      event.taken = taken
      event.restorable = total(taken)
      event.outcome = {found, received, adjusted, correct, before, after}
    }
  }
  recount(item)
  // Once an original copy is found, its previously fulfilled shelf request
  // cannot also be restored by reversing the shipment.
  for (const prior of item.history) {
    if (!prior.shipment) continue
    prior.restorable = round(total(item.lots.filter(lot => lot.shippedBy === prior.id)) +
      total(prior.taken.filter(lot => lot.shippedBy !== prior.id)))
  }
  const isNote = !details.length
  event.label = isNote ? 'Progress note' : details.join(' ')
  const title = reverseId ? 'Correction' : isNote ? 'Update' : item.quantity === 0 ? 'Resolved' :
    received ? 'New stock received' : 'Partially resolved'
  const mark = !item.quantity ? '🟢' : received ? '🟠' : '🟡'
  const remaining = item.quantity ? item.quantity + ' still outstanding.' : 'All copies accounted for.'
  const text = [mark + ' ' + item.item + ' | ' + title, ...details, note, remaining].filter(Boolean).join('\n')
  appendEvent(item,event)
  return {event, text:!isNote || change.share ? text : ''}
}

function groupChanges(state, changes, at, batchId) {
  requireThat(Number.isFinite(timestamp(at)), 'Invalid update date.')
  const groups = new Map()
  const events = new Map()
  const seen = new Set()
  for (const change of changes) {
    const item = state.items.find(entry => entry.id === change.id)
    requireThat(item && !seen.has(item.key), 'Choose one update per product.')
    seen.add(item.key)
    let {event,text} = applyChange(item, change, batchId + ':' + seen.size, at)
    events.set(event.id,event)
    if (event.reverseId && item.quantity > 0) {
      const duplicate = state.items.find(other => other !== item && other.key === item.key && other.quantity > 0)
      if (duplicate) {
        // A newer issue is already open. Preserve both histories, one live balance.
        item.lots.push(...duplicate.lots)
        item.days = [...new Set([...item.days,...duplicate.days])]
        item.lastAt = duplicate.lastAt
        item.stock = duplicate.stock
        item.stockAt = duplicate.stockAt
        item.days.sort()
        item.reportId = duplicate.reportId ?? item.reportId
        item.history.splice(-1,0,...duplicate.history)
        item.history.sort((a,b) => timestamp(a.at)-timestamp(b.at))
        for (const row of state.bindings) if (row.id === duplicate.id) row.id = item.id
        state.items.splice(state.items.indexOf(duplicate),1)
        recount(item)
        text = text.replace(/[^\n]+$/, item.quantity + ' still outstanding.')
      }
    }
    if (!text) continue
    // Imported finds were never announced by this app.
    if (event.reverseId && !event.corrects) continue
    const original = delivery(state,event.corrects)
    if (original && original.status !== 'posted') {
      requireThat(original.status !== 'review', 'Verify the uncertain Teams delivery before correcting this update.')
      // A pending batch may also include unrelated products. Keep their frozen text.
      const prior = item.history.find(entry => entry.id === change.reverseId)
      const keep = original.lines?.filter(line => line.id !== (prior.replacementEventId ?? prior.id)) ?? []
      prior.cancelled = true
      original.lines = keep
      original.eventIds = keep.map(line => line.id)
      if (keep.length) original.text = formatLines(original.at,keep)
      else original.cancelled = true
      // Replacing one line invalidates a reservation but must leave the
      // unrelated lines eligible for a new reservation.
      delete original.retryAt
      delete original.attemptToken
      delete original.fingerprint
      original.attempts = 0
      const remaining = total(prior.taken)
      if (!remaining) continue
      const {found,adjusted,correct,received,before,after} = prior.outcome
      const supplied = total(prior.taken.filter(lot => lot.shippedBy === prior.id))
      let left = round(remaining - supplied)
      const located = Math.min(left,found)
      left = round(left - located)
      const fixed = Math.min(left,adjusted)
      const verified = Math.min(round(left - fixed),correct)
      const restocked = supplied || (adjusted && !prior.shipment && Math.min(received ?? 0,fixed))
      const status = supplied ? 'New stock received' : item.quantity ? 'Partially resolved' : 'Resolved'
      text = [(supplied ? '🟠' : item.quantity ? '🟡' : '🟢') + ' ' + item.item + ' | ' + status,
        located && 'Found ' + located + '.',
        fixed && 'Grindless adjusted from ' + before + ' to ' + after + ' (' + fixed + ' accounted for).',
        verified && 'Inventory already correct. Verified ' + verified + '.',
        restocked && 'Restocked ' + restocked + ' from new stock.',
        event.note, item.quantity ? item.quantity + ' still outstanding.' : 'All copies accounted for.',
      ].filter(Boolean).join('\n')
      prior.replacementEventId = event.id
      event.replaces = prior.id
      events.set(prior.id,prior)
    }
    if (original?.kind === 'standalone' && original.status === 'posted') event.reportId = original.id
    const report = delivery(state,event.reportId)
    const key = report && !report.unrecoverable ? report.id : ''
    if (!groups.has(key)) groups.set(key,[])
    const lines = groups.get(key)
    const suffix = !key ? '\nOriginally reported ' + date.format(new Date(report?.at ?? item.lastAt)) + '.' : ''
    lines.push({id:event.id, text:text + suffix})
  }
  return [...groups].map(([reportId,lines], index) => {
    const id = batchId + '/reply/' + (index + 1)
    for (const line of lines) {
      const event = events.get(line.id)
      event.deliveryId = id
      if (event.replaces) events.get(event.replaces).replacementDeliveryId = id
    }
    return {id, at, kind:reportId ? 'reply' : 'standalone', reportId:reportId || undefined,
      status:'pending', lines, eventIds:lines.map(line => line.id), text:formatLines(at,lines)}
  })
}

function formatLines(at, lines) {
  return ['Inventory Follow-Up · ' + date.format(new Date(at)), ...lines.map(line => line.text)].join('\n\n')
}

export function previewItemChanges(state, changes, at) {
  const copy = structuredClone(state)
  groupChanges(copy,changes,at,'preview')
  return new Map(copy.items.map(({id,quantity,pull,verify}) => [id,{quantity,pull,verify}]))
}

export function previewUpdates(state, changes, at) {
  // Copy only selected products and their histories. Preview never modifies the desk.
  const keys = new Set(state.items.filter(item => changes.some(c => c.id === item.id)).map(item => item.key))
  const copy = structuredClone({...state, items:state.items.filter(item => keys.has(item.key))})
  return groupChanges(copy,changes,at,'preview').map(({reportId,kind,text}) =>
    ({reportId,standalone:kind === 'standalone',text}))
}

export function commitUpdates(state, submission) {
  const {id, at, changes, previews} = submission
  const jobs = groupChanges(state,changes,at,id)
  requireThat(jobs.length === previews.length && jobs.every((job,i) => job.text === previews[i].text &&
    job.reportId === previews[i].reportId && previews[i].standalone === (job.kind === 'standalone')),
  'The destination or message changed. Review the Teams preview again.')
  state.deliveries.push(...jobs)
  state.submissions.push(id)
}

const excludedItems = new Set(['level up discount','teacher/librarian discount','employee'])
const normalize = value => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ')
export function eligibleRow(row) {
  return !/^\s*\[hh\]/i.test(row.item) && !excludedItems.has(normalize(row.item)) &&
    !excludedItems.has(normalize(row.key)) && ![...row.categories,row.categoryLabel].some(raw =>
      normalize(raw).includes('hidey hole') || /^(events?|club memberships)$/.test(normalize(raw)))
}

function makeItem(state, run, row) {
  const item = {
    id:run.id + '/item/' + state.items.length, item:row.item, key:row.key, category:row.categoryLabel,
    categories:row.categories, stock:row.currentStock, stockAt:run.printedAt,
    firstAt:run.printedAt, lastAt:run.printedAt, days:[], reason:'miss', history:[], lots:[],
    quantity:0, pull:0, verify:0, version:0,
  }
  state.items.push(item)
  return item
}

// Capture the exact source lots represented on this print. A later unrelated
// miss for the same name must never make a previously handled row active again.
export function bindRun(state, run) {
  const existing = new Map(state.items.filter(item => item.quantity).map(item => [item.key,item]))
  const previous = state.bindings.filter(binding => binding.runId === run.id)
  for (const row of run.rows) {
    const item = existing.get(row.key)
    if (!item || !eligibleRow(row)) continue
    if (timestamp(run.printedAt) >= timestamp(item.stockAt)) {
      if (item.stock !== row.currentStock) item.version++
      item.stock = row.currentStock
      item.stockAt = run.printedAt
    }
    if (previous.some(link => link.rowId === row.id)) continue
    const kind = row.section === 'verify' ? 'verify' : 'pull'
    const printed = row.outstanding?.id === item.id ? row.outstanding.quantity :
      (row.age && run.kind === 'regular' ? row.qtyToPull : 0)
    let left = Math.min(printed,row.qtyToPull)
    if (left <= 0) continue
    const sources = []
    for (const lot of item.lots) {
      if (lot.kind !== kind || !left) continue
      const count = Math.min(left,lot.count)
      sources.push({source:lot.source,count})
      left = round(left-count)
    }
    if (sources.length) state.bindings.push({id:item.id, runId:run.id, rowId:row.id, kind,
      quantity:total(sources), version:item.version, sources})
  }
  for (const check of run.inventoryChecks ?? []) {
    const item = state.items.find(entry => entry.id === check.id)
    if (item && timestamp(run.printedAt) >= timestamp(item.stockAt)) {
      if (item.stock !== check.stock) item.version++
      item.stock = check.stock
      item.stockAt = run.printedAt
    }
  }
}

// Never overwrite the saved paper snapshot. Stale answers are reopened for the
// smaller remaining task rather than counting an old bulk answer a second time.
export function reconcileRun(state, run) {
  if (!state || !run) return run
  const links = new Map(state.bindings?.filter(x => x.runId === run.id).map(link => [link.rowId,link]))
  if (!links.size) return run
  const results = {...run.results}
  const rows = run.rows.map(row => {
    const link = links.get(row.id)
    if (!link || row.handled) return row
    const {id,quantity,version} = link
    const outstanding = {id,quantity,version}
    if (run.closed || run.consumed) return {...row,outstanding}
    const item = state.items.find(entry => entry.id === id)
    const live = item?.lots.filter(lot => lot.kind === link.kind) ?? []
    const left = link.sources.reduce((sum, lot) => sum + Math.min(lot.count,
      total(live.filter(part => part.source === lot.source))),0)
    const handled = round(quantity-left)
    const qtyToPull = round(row.qtyToPull-handled)
    const answer = results[row.id]
    if (!qtyToPull && handled) {
      results[row.id] = {status:'retired', count:0, note:answer?.note ?? '', reason:'Handled in Outstanding Items',handled}
    } else if (answer && (answer.handled ?? 0) !== handled) {
      results[row.id] = {status:'',count:null,note:answer.note}
    }
    return {...row,outstanding,qtyToPull,...(handled ? {handled} : {})}
  })
  return {...run,rows,results}
}

const foundCount = result => result && !result.autoUnchecked &&
  ['found','partial-check','partial-out','verify-found'].includes(result.status) ? Math.max(0,result.count ?? 0) : 0

export function finishProposals(state, run) {
  const recovery = new Map()
  for (const row of run.rows) {
    const count = foundCount(run.results[row.id])
    if (!count || !eligibleRow(row)) continue
    const item = active(state,row.key)
    if (!item || timestamp(run.printedAt) < timestamp(item.firstAt)) continue
    const proposal = recovery.get(item.id) ?? {id:item.id, version:item.version, found:0, allowSkip:true}
    if (row.outstanding?.quantity) proposal.allowSkip = false
    proposal.found = Math.min(item.quantity,round(proposal.found + count))
    recovery.set(item.id,proposal)
  }
  return [...recovery.values()]
}

export function validateReview(proposals, changes) {
  requireThat(changes.every(c => proposals.some(p => p.id === c.id)) && proposals.every(p => {
    const change = changes.find(c => c.id === p.id)
    if (p.allowSkip && !change) return true
    return change && p.version === change.version && !change.reverseId && !change.adjusted && !change.correct &&
      (change.found > 0 || change.received > 0) &&
      round((change.found ?? 0) + (change.received ?? 0)) <= p.found
  }), 'Review the previously missing items again before finishing this checklist.')
}

function sourceLine(run, row) {
  const rank = entry => entry.section === 'regular' ? 0 :
    (entry.section === 'verify' ? 3 : 1) + Number(entry.unchecked)
  const peers = run.rows.filter(r => (r.part ?? 1) === (row.part ?? 1)).sort((a,b) => rank(a)-rank(b))
  return {runId:run.id, part:row.part ?? 1, line:peers.findIndex(entry => entry.id === row.id)+1}
}

function moveLinked(state, item, run, row, count, kind) {
  if (!count) return
  const link = state.bindings.find(entry => entry.runId === run.id && entry.rowId === row.id)
  if (!link) return
  for (const {source,count:limit} of link.sources) {
    const parts = take(item,Math.min(limit,count),lot => lot.kind === link.kind && lot.source === source)
    item.lots.push(...parts.map(lot => ({...lot,kind})))
    count = round(count-total(parts))
    if (!count) break
  }
}

// Preserve the source of new misses recorded during an unfinished handoff.
// When Undo restores this sheet, those copies are carried work. Fulfilling
// them elsewhere must retire them here, and another miss cannot add them again.
function bindHandoff(state,item,run,row,source,count) {
  let link = state.bindings.find(entry => entry.runId === run.id && entry.rowId === row.id)
  if (!link) {
    link = {runId:run.id,rowId:row.id,id:item.id,version:item.version,
      kind:row.section === 'verify' ? 'verify' : 'pull',quantity:0,sources:[]}
    state.bindings.push(link)
  }
  link.id = item.id
  link.quantity = round(link.quantity + count)
  link.sources.push({source,count})
}

// Process each closure once.
// For import only, the saved found counts are authoritative. A live handoff
// cannot silently confirm an unreviewed bulk find.
export function recordRun(state, run, {reportId,at=run.printedAt,importing=false,submission,handoff=false} = {}) {
  if (state.processed.includes(run.id)) return
  state.processed.push(run.id)
  const proposals = finishProposals(state,run)
  if (submission) {
    validateReview(proposals,submission.changes)
    commitUpdates(state,submission)
  } else if (importing) {
    for (const change of proposals) {
      const item = state.items.find(entry => entry.id === change.id)
      applyChange(item,change,'history/' + run.id + '/' + item.id,at)
    }
  }
  for (const change of submission?.changes ?? (importing ? proposals : [])) {
    const item = state.items.find(entry => entry.id === change.id)
    const sources = run.rows.filter(entry => entry.key === item.key && eligibleRow(entry) && foundCount(run.results[entry.id]))
    const event = item.history.at(-1)
    if (sources.length) Object.assign(event,sourceLine(run,sources[0]))
    // The public resolution note was frozen in the approved reply above.
    // Preserve separate paper notes and additional line references only here.
    for (const [index,row] of sources.entries()) {
      const note = run.results[row.id].note?.trim()
      if (!index && importing) event.note = note
      if (!index && (importing || !note || event.note === note)) continue
      appendEvent(item,{id:event.id + '/paper/' + index,at:event.at,label:'Checklist result · Found ' +
        foundCount(run.results[row.id]),note,...sourceLine(run,row)})
    }
  }
  for (const row of run.rows) {
    const result = run.results[row.id]
    if (!result || !eligibleRow(row)) continue
    const status = result.status
    const miss = status === 'miss' && row.section !== 'verify'
    const shortage = status === 'out' || status === 'partial-out'
    const amount = status === 'partial-out' ? round(row.qtyToPull-foundCount(result)) : row.qtyToPull
    const prior = Math.max(0,round((row.outstanding?.quantity ?? 0)-(row.handled ?? 0)-foundCount(result)))
    let item = active(state,row.key)
    if (item && !result.autoUnchecked && status === 'partial-check' && prior) {
      moveLinked(state,item,run,row,prior,'verify')
      recount(item)
    }
    if (!(miss || shortage) || result.autoUnchecked || !(amount > 0)) {
      if (item && (row.outstanding || result.note) && !foundCount(result) && status !== 'retired') {
        const label = status === 'recheck' || status === 'partial-check' ? 'Still needs checking' : 'Unchecked'
        appendEvent(item,{id:run.id + '/' + row.id + '/' + item.version,at,label,note:result.note,...sourceLine(run,row)})
      }
      continue
    }
    const fresh = Math.max(0, round(amount - prior))
    if (!item && fresh === 0) continue
    item ??= makeItem(state,run,row)
    if (shortage) moveLinked(state,item,run,row,prior,'check')
    if (fresh) {
      const source = run.id + '/' + row.id
      if (handoff) bindHandoff(state,item,run,row,source,fresh)
      item.lots.push({source, order:timestamp(run.printedAt),count:fresh,
        kind:shortage ? 'check' : 'pull'})
    }
    recount(item)
    if (miss) {
      const key = day.format(new Date(run.printedAt))
      if (!item.days.includes(key)) item.days.push(key)
    }
    if (timestamp(run.printedAt) < timestamp(item.firstAt)) item.firstAt = run.printedAt
    if (timestamp(run.printedAt) >= timestamp(item.lastAt)) item.lastAt = run.printedAt
    if (reportId) item.reportId = reportId
    const label = miss ? 'Not found' : status === 'out' ? 'Confirmed out' : 'Remainder confirmed out'
    appendEvent(item,{id:run.id + '/' + row.id + '/' + item.version,...sourceLine(run,row), at, label:label + ' · ' + amount,
      note:result.note,reportId,deliveryId:reportId})
  }
}

export function prepareHandoff(state,history) {
  const projected = structuredClone(state)
  const runs = history.map(raw => {
    const run = reconcileRun(state,raw)
    if (!run.closed && !run.consumed) recordRun(projected,run,{handoff:true})
    return run
  })
  return {state:projected,history:runs}
}
