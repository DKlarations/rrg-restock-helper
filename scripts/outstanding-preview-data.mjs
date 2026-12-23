// Synthetic history for a disposable, local-only preview desk. No integrations.
import { validRun } from '../server/checklist-data.mjs'
import { desk } from '../server/outstanding-desk.mjs'
import { restockTeamsPayload } from '../server/restock-teams-card.mjs'
import {
  bindRun, commitUpdates, emptyOutstanding, previewUpdates, recordRun,
} from '../src/lib/outstanding.mjs'

const at = (day, hour = 15) => `2026-12-${day}T${hour}:00:00.000Z`
const settings = {
  includeMiscAndSingles:false, showCategoryHeadings:true, printVerifyStock:true, splitReport:false,
  splitCount:2, printFontSize:9, rowDensity:'compact', ignoreText:'',
}

export function seedPreview(store) {
  if (store.manifest(desk).revision !== 0 || store.outstanding(desk)) {
    throw new Error('The preview requires an empty local desk.')
  }
  const state = emptyOutstanding()
  const runs = []

  // Build each day's packet from that morning's remaining work. The newest
  // packet stays open so staff can walk through a real finish and review.
  function packet(day, sales) {
    const previous = runs.at(-1)
    if (previous) previous.consumed = true
    const run = {
      id:'preview-day-' + day, kind:'regular', printedAt:at(day), parts:1,
      settings, inventoryFileName:'Preview inventory.csv', salesFileNames:['Preview sales.csv'],
      rows:[], handoffNotes:[], results:{}, note:'', closed:day < 22, consumed:false,
      repeatContext:null, repeatErrors:[], inventoryChecks:[],
      handoffUndo:previous ? [{id:previous.id,closed:true,priorResults:{}}] : [],
    }
    function pull(item, qtySold, currentStock, categoryLabel, prior) {
      const key = item.toLowerCase()
      const section = qtySold ? 'regular' : 'follow'
      const row = {
        id:section + ':' + key, key, item, section, categories:[categoryLabel], categoryLabel,
        qtySold, qtyToPull:qtySold + (prior?.pull ?? 0), currentStock, firstSeen:run.rows.length,
        age:prior?.days.length ?? 0, unchecked:false, detail:'', note:'', isMiscOrSingle:false, part:1,
      }
      if (prior) row.outstanding = {id:prior.id, quantity:prior.pull, version:prior.version}
      run.rows.push(row)
      if (run.closed) run.results[row.id] = item === 'Root'
        ? {status:'partial-out', count:1, note:'One copy in the case. No others on the floor.'}
        : {status:'miss', count:0, note:''}
    }
    for (const [item,sold,stock,category = 'Board Games'] of sales) pull(item,sold,stock,category)
    for (const entry of state.items) {
      if (!entry.quantity) continue
      if (entry.pull) pull(entry.item,0,entry.stock,entry.category,entry)
      else run.inventoryChecks.push({
        id:entry.id, item:entry.item, category:entry.category, stock:entry.item === 'Azul' ? 8 : entry.stock,
        quantity:entry.quantity, reason:entry.reason, part:1,
      })
    }
    if (!validRun(run)) throw new Error('Invalid preview checklist.')
    runs.push(run)
    bindRun(state,run)
    if (!run.closed) return
    const finished = at(day,16)
    recordRun(state,run,{reportId:run.id, at:finished})
    const days = new Map(state.items.map(entry => [entry.key,entry.days.length]))
    state.deliveries.push({
      id:run.id, kind:'report', at:finished, payload:restockTeamsPayload(run,finished,days),
    })
  }

  function update(day, entries) {
    const changes = entries.map(([name, change]) => {
      const {id, version} = state.items.find(entry => entry.item === name)
      return {id, version, ...change}
    })
    const time = at(day,19)
    commitUpdates(state,{id:'preview-batch-' + day, at:time, changes, previews:previewUpdates(state,changes,time)})
  }

  // Show both sides of the alert threshold on a fresh sample desk.
  packet(18,[['Wingspan',3,5]])
  packet(19,[['Everdell',1,3]])
  packet(20,[['Azul',2,2],['Cascadia',1,2]])
  update(20,[
    ['Azul',{received:2, note:'Filled the shelf from the new shipment. The original two are still missing.'}],
    ['Cascadia',{found:1, note:'Behind the expansion boxes upstairs.'}],
  ])
  packet(21,[['Catan',1,4],['Root',3,4],['Scythe',2,2],['Dragon Shield Matte Black Sleeves',2,12,'Card Supplies']])
  update(21,[
    ['Wingspan',{found:1, note:'One copy on the demo shelf.'}],
    ['Root',{note:'Checked upstairs and in backstock. Check receiving next.'}],
    ['Scythe',{adjusted:2, before:2, after:0, note:'Verified the floor and backstock.'}],
  ])
  packet(22,[['Ticket to Ride',1,7],['Dixit',2,5]])

  // Posted receipts are local examples. Nothing in the seed is queued to send.
  for (const delivery of state.deliveries) {
    Object.assign(delivery,{
      status:'posted', teamId:'preview-team', channelId:'preview-channel',
      messageId:'preview-message-' + delivery.id, postedAt:delivery.at,
    })
  }
  const manifest = {revision:1, entries:runs.map(run => ({id:run.id, version:1}))}
  if (!store.commit(desk,0,manifest,runs,[],null,{revision:1,state})) {
    throw new Error('The preview desk changed before sample data was saved.')
  }
}
