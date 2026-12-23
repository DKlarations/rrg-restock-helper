import {describe,expect,it} from 'vitest'
import {
  bindRun, commitUpdates, emptyOutstanding, finishProposals, prepareHandoff, previewUpdates,
  priorityReason, reconcileRun, recordRun, validateReview,
} from './outstanding.mjs'
import {loadLedger, publicView} from '../../server/outstanding-desk.mjs'

const date = n => '2026-12-' + String(n).padStart(2,'0') + 'T19:30:00.000Z'
const today = date(20)
const row = {id:'pull',item:'Wingspan',key:'wingspan',categoryLabel:'Board Games',categories:['Board Games'],
  qtyToPull:3,currentStock:3,part:1,section:'regular',age:0}
function run(n,status='miss',count=0,patch={},id='day-'+n) {
  return {id,printedAt:date(n),kind:'regular',rows:[{...row,...patch}],
    results:{pull:{status,count,note:''}},closed:false,consumed:false}
}
function finish(state,raw,extras={}) {
  bindRun(state,raw)
  const view = reconcileRun(state,raw)
  recordRun(state,view,{reportId:raw.id,...extras})
  if (state.items.some(item => item.reportId === raw.id)) state.deliveries.push({id:raw.id,at:raw.printedAt,kind:'report',status:'posted'})
}
function opened(size=3) {
  const state = emptyOutstanding()
  finish(state,run(1,'miss',0,{qtyToPull:size}))
  return state
}
function change(item, values) {return {id:item.id,version:item.version,...values}}
function draft(state,changes) {
  return {id:'batch'+state.submissions.length,at:today,changes,previews:previewUpdates(state,changes,today)}
}
function submit(state,values) {
  const submission = draft(state,[change(state.items[0], values)])
  commitUpdates(state,submission)
  return submission
}
describe('persistent outstanding quantities',()=>{
  it('carries exact demand through four reports, does not increment for same-day attempts or skipped days',()=>{
    const state = opened()
    finish(state,run(1,'miss',0,{age:1},'again'))
    finish(state,run(2,'skip',null,{age:2}))
    for (const n of [3,4,5]) finish(state,run(n,'miss',0,{age:n}))
    const item = state.items[0]
    expect(item.days).toHaveLength(4)
    expect(item).toMatchObject({quantity:3,pull:3,reportId:'day-5'})
    const {previews} = submit(state,{found:2,note:'Behind expansions.'})
    expect(previews[0]).toMatchObject({reportId:'day-5',standalone:false})
    expect(previews[0].text).toContain('1 still outstanding')
    expect(item).toMatchObject({quantity:1,pull:1})
    expect(priorityReason(item)).toContain('4 days')
    expect(item.lots[0].source).toBe('day-1/pull')
    submit(state,{found:1})
    finish(state,run(22))
    expect(state.items.map(entry => entry.quantity)).toEqual([0,3])
    expect(state.items[1].days).toHaveLength(1)
  })

  it('preserves the original missing quantity after restocking, including a partial correction',()=>{
    const state = opened()
    const item = state.items[0]
    submit(state,{received:3})
    expect(item).toMatchObject({pull:0,verify:0,quantity:3,reason:'shipment'})
    const shipment = item.history.at(-1)
    submit(state,{found:2})
    expect(item).toMatchObject({pull:0,quantity:1})
    expect(shipment.restorable).toBe(1)
    expect(()=>submit(state,{reverseId:shipment.id,restore:2,note:'Wrong'})).toThrow()
    submit(state,{adjusted:1,before:9,after:8})
    expect(item).toMatchObject({pull:0,quantity:0,stock:8})
    expect(shipment.restorable).toBe(0)
  })

  it('separates outstanding copies from the magnitude of the manual correction',()=>{
    const state = opened(2)
    expect(()=>submit(state,{adjusted:1,before:3,after:2})).toThrow(/all remaining/)
    expect(()=>submit(state,{adjusted:2,before:2,after:2})).toThrow(/different/)
    expect(()=>submit(state,{adjusted:2})).toThrow(/balances/)
    const {previews} = submit(state,{adjusted:2,before:8,after:0})
    expect(previews[0].text).toContain('8 to 0')
    expect(state.items[0]).toMatchObject({quantity:0,pull:0,stock:0})
    const other = opened(5)
    submit(other,{found:3,adjusted:2,before:5,after:3})
    expect(other.items[0]).toMatchObject({quantity:0,pull:0,stock:3})
  })

  it('confirms a corrected balance even when the actual stock change is smaller than the discrepancy',()=>{
    const state = opened(5)
    const {previews} = submit(state,{found:2,adjusted:3,before:8,after:7})
    expect(state.items[0]).toMatchObject({pull:0,quantity:0,stock:7})
    expect(state.items[0].history.at(-1).outcome).toMatchObject({found:2,adjusted:3,before:8,after:7})
    expect(previews[0].text).toContain('Grindless adjusted from 8 to 7. Inventory now correct.')
    expect(previews[0].text).toContain('All copies accounted for.')
  })

  it('counts each copy once when a shipment and a manual correction are recorded together',()=>{
    const state = opened(4)
    submit(state,{received:2,adjusted:3,found:1,before:9,after:6})
    const item = state.items[0]
    expect(item).toMatchObject({quantity:0,pull:0,stock:6})
    const update = item.history.at(-1)
    expect(update.restorable).toBe(4)
    const correction = submit(state,{reverseId:update.id,restore:1,note:'Check one more copy.'})
    expect(item).toMatchObject({quantity:1,pull:1})
    expect(correction.previews[0].text).toContain('Restocked 2 from new stock.')
    expect(correction.previews[0].text).not.toContain('Inventory now correct')
  })

  it('keeps three distinct misses under Check again and escalates on the fourth',()=>{
    const state = opened()
    finish(state,run(2,'miss',0,{age:1}))
    finish(state,run(3,'miss',0,{age:2}))
    finish(state,run(3,'miss',0,{age:3},'same-day'))
    expect(priorityReason(state.items[0])).toBe('')
    finish(state,run(4,'miss',0,{age:4}))
    expect(priorityReason(state.items[0])).toBe('Missing on 4 days')
  })

  it('merges new demand once and directs any recovery to the preceding report',()=>{
    const state = opened(2)
    const second = run(2,'partial-out',1,{age:1,qtyToPull:3})
    const proposals = finishProposals(state,second)
    expect(proposals[0].found).toBe(1)
    finish(state,second,{submission:draft(state,proposals)})
    expect(state.items[0]).toMatchObject({quantity:2,pull:0,reportId:'day-2',reason:'shortage'})
    expect(state.items[0].lots.map(lot=>lot.count)).toEqual([1,1])
    expect(state.deliveries.find(job => job.kind === 'reply').reportId).toBe('day-1')
    expect(submit(state,{correct:2}).previews[0].reportId).toBe('day-2')
  })

  it('partially fulfilled work moves only the unresolved remainder into verification',()=>{
    const state = opened()
    const second = run(2,'partial-check',1,{age:1})
    finish(state,second,{submission:draft(state,finishProposals(state,second))})
    expect(state.items[0]).toMatchObject({quantity:2,verify:2,pull:0})
    finish(state,run(3,'out',0,{section:'verify',age:2,qtyToPull:2}))
    expect(state.items[0]).toMatchObject({quantity:2,verify:0,pull:0,reason:'shortage'})
    finish(state,run(4,'out',0,{section:'verify',qtyToPull:0}))
    expect(state.items[0].quantity).toBe(2)
    const check = run(5,'verify-found',12,{section:'verify',qtyToPull:0})
    const proposed = finishProposals(state,check)
    expect(proposed[0].found).toBe(2)
    expect(()=>validateReview(proposed,[])).not.toThrow()
    finish(state,check,{submission:draft(state,proposed)})
    expect(state.items[0].quantity).toBe(0)
  })

  it('keeps the printed sheet intact and reopens only new demand after another desk adjusts stock',()=>{
    const state = opened(2)
    const paper = run(2,'found',3,{age:1})
    bindRun(state,paper)
    const original = structuredClone(paper)
    submit(state,{correct:2})
    const live = reconcileRun(state,paper)
    expect(paper).toEqual(original)
    expect(live.rows[0]).toMatchObject({qtyToPull:1,handled:2})
    expect(live.results.pull.status).toBe('')
    live.results.pull = {status:'miss',count:0,handled:2,note:''}
    recordRun(state,live)
    expect(state.items.map(item=>item.quantity)).toEqual([0,1])
    expect(reconcileRun(state,paper).rows[0].qtyToPull).toBe(1)
  })

  it('does not close an unreviewed bulk find during handoff or lose an explicit miss',()=>{
    const state = opened()
    const first = run(2,'found',3,{age:1})
    bindRun(state,first)
    const next = prepareHandoff(publicView(state),[first,run(3,'miss',0,{key:'root',item:'Root'})])
    expect(next.state.items.map(item=>item.quantity)).toEqual([3,3])
    expect(state.items).toHaveLength(1)
    expect(next.state.deliveries).toHaveLength(1)
  })

  it('rejects stale proposals, keeps working notes private and previews opted-in notes only',()=>{
    const state = opened()
    const item = state.items[0]
    const stale = draft(state,[change(item,{found:1})])
    const first = submit(state,{note:'Private receiving note'})
    expect(first.previews).toEqual([])
    expect(()=>commitUpdates(state,stale)).toThrow(/changed/)
    const shared = submit(state,{note:'Checking tomorrow',share:true})
    expect(shared.previews[0].text).toContain('Checking tomorrow')
    expect(shared.previews[0].text).not.toContain('Private')
    expect(item.quantity).toBe(3)
    expect(()=>submit(state,{found:4})).toThrow()
  })

  it('groups by latest report and never drops an unrelated line when a pending update is corrected',()=>{
    const state = emptyOutstanding()
    const initial = run(1)
    initial.rows.push({...row,id:'b',key:'root',item:'Root'})
    initial.results.b = initial.results.pull
    finish(state,initial)
    finish(state,run(2,'miss',0,{key:'azul',item:'Azul'}))
    const batch = draft(state,state.items.map(item => change(item,{found:1})))
    expect(batch.previews).toHaveLength(2)
    commitUpdates(state,batch)
    const first = state.deliveries.find(job => job.reportId === 'day-1')
    expect(first.text).toContain('Wingspan')
    const reverseId = state.items[0].history.at(-1).id
    submit(state,{restore:1,reverseId,note:'Counted twice'})
    expect(first.text).not.toContain('Wingspan')
    expect(first.text).toContain('Root')
    expect(state.items[0].quantity).toBe(3)
  })

  it('replaces a pending overcount with the verified portion and can reverse that portion too',()=>{
    const state = opened()
    submit(state,{found:3})
    const first = state.deliveries.at(-1)
    const reverseId = state.items[0].history.at(-1).id
    const change = submit(state,{reverseId,restore:1,note:'One copy was a demo.'})
    expect(first.cancelled).toBe(true)
    expect(change.previews[0].text).toContain('Found 2.')
    expect(change.previews[0].text).toContain('1 still outstanding.')
    const second = state.deliveries.at(-1)
    expect(submit(state,{reverseId,restore:2,note:'Wrong game.'}).previews).toEqual([])
    expect(second.cancelled).toBe(true)
    expect(state.items[0].quantity).toBe(3)
  })

  it('restores the original priority and remaining pull after a shipment is reversed',()=>{
    const state = opened()
    submit(state,{received:3})
    const item = state.items[0]
    const reverseId = item.history.at(-1).id
    submit(state,{reverseId,restore:3,note:'The delivery was put on hold.'})
    expect(priorityReason(item)).toBe('')
    expect(item).toMatchObject({quantity:3,pull:3})
  })

  it('keeps an unconfirmed count draft on the same shelf task during a handoff',()=>{
    const state = opened()
    const paper = run(2,'',1,{age:1})
    bindRun(state,paper)
    const projected = prepareHandoff(state,[paper]).state
    paper.results.pull = {status:'partial-check',count:1,note:'',autoUnchecked:true}
    recordRun(state,reconcileRun(state,paper),{handoff:true})
    expect(state.items[0].lots).toEqual(projected.items[0].lots)
    expect(state.items[0]).toMatchObject({quantity:3,pull:3,verify:0})
  })

  it('retires an earlier packet when an Additional run already recovered its linked copies',()=>{
    const state = opened()
    const morning = run(2,'miss',0,{age:1})
    bindRun(state,morning)
    const later = {...run(2,'found',3,{},'noon'),kind:'additional'}
    finish(state,later,{submission:draft(state,finishProposals(state,later))})
    const view = reconcileRun(state,morning)
    expect(view.results.pull.status).toBe('retired')
    expect(finishProposals(state,view)).toEqual([])
    recordRun(state,view,{reportId:morning.id})
    expect(state.items[0].quantity).toBe(0)
    expect(state.deliveries.filter(job => job.kind === 'reply')).toHaveLength(1)
  })

  it('requires a reason and corrects the same posted thread once',()=>{
    const state = opened()
    submit(state,{found:3})
    const reverseId = state.items[0].history.at(-1).id
    state.deliveries.at(-1).status = 'posted'
    expect(()=>submit(state,{restore:1,reverseId})).toThrow()
    const correction = submit(state,{restore:1,reverseId,note:'Originally counted twice'})
    expect(correction.previews[0].text).toContain('Correction')
    expect(correction.previews[0].reportId).toBe('day-1')
    expect(state.items[0]).toMatchObject({pull:1,quantity:1})
  })

  it('reconstructs saved bulk and skip answers without any retrospective send',async()=>{
    const packet1 = run(1)
    const packet2 = run(2,'skip',null,{age:1})
    const packet3 = run(3,'found',3,{age:2})
    packet3.results.pull.bulkFoundId = 'old-batch'
    const history = [packet1,packet2,packet3].map(run=>({...run,closed:true}))
    const store = {outstanding:()=>null,run:(_,id)=>({version:1,run:history.find(run=>run.id===id)}),teamsReceipt:()=>null}
    const read = n => loadLedger(store,{entries:history.slice(0,n).map(({id})=>({id,version:1}))})
    expect((await read(2)).state.items[0].quantity).toBe(3)
    const imported = (await read(3)).state
    expect(imported.items[0].quantity).toBe(0)
    expect(imported.deliveries).toEqual([])
    expect((await read(3)).state).toEqual(imported)
  })

  it('keeps every part and private note after a multi-line recovery without sharing them',()=>{
    const state = opened()
    const later = run(2,'found',1,{qtyToPull:1})
    later.results.pull.note = 'Private shelf note'
    later.rows.push({...row,id:'second',part:2,section:'verify',qtyToPull:2})
    later.results.second = {status:'verify-found',count:2,note:'Private stock note'}
    const changes = finishProposals(state,later)
    changes[0].note = 'Upstairs'
    finish(state,later,{submission:draft(state,changes)})
    const history = state.items[0].history
    expect(history.filter(event=>event.runId === later.id).map(event=>event.note)).toEqual([
      'Upstairs','Private shelf note','Private stock note',
    ])
    expect(history.at(-1)).toMatchObject({line:1,part:2})
    expect(state.deliveries.at(-1).text).toContain('Upstairs')
    expect(state.deliveries.at(-1).text).not.toContain('Private')
  })

  it('keeps all permanently excluded products out of reconstructed work',()=>{
    const state = emptyOutstanding()
    for (const [index,patch] of [{item:' [HH] Azul'},{categories:['Upstairs >> Hidey Hole']},
      {item:'Employee'},{item:'Teacher/Librarian Discount'},{item:'Level Up Discount'},{categories:['Club Memberships']}].entries()) {
      finish(state,run(index+1,'miss',0,patch))
    }
    expect(state.items).toEqual([])
  })
})
