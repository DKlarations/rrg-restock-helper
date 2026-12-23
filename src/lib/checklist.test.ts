import { describe, expect, it } from 'vitest'
import {
  buildChecklistRun, canBulkFind, canUndoBulkConfirmedOut, canUndoBulkFound, formatChecklistTimestamp,
  markChecklistPullsFound, markChecklistVerifyOut, startChecklistRun, undoChecklistPullsFound,
  undoChecklistVerifyOut, undoNewestChecklistRun,
} from './checklist'
import type { ChecklistResult, ChecklistRun } from './checklistTypes'
import { emptyOutstanding, prepareHandoff, type OutstandingItem } from './outstanding.mjs'
import { applyReportSettings, buildBaseReport, DEFAULT_SETTINGS, splitReportIntoParts, type ReportSettings } from './restock'

const morning = '2026-12-03T15:00:00.000Z'
const afternoon = '2026-12-03T21:00:00.000Z'
const tomorrow = '2026-12-04T15:00:00.000Z'
const repeat = { runNumber: 2, generatedAt: afternoon, handledFileNames: ['morning.csv'] }

function makeReport(sales: string[], inventory: string[], settings: ReportSettings = DEFAULT_SETTINGS) {
  const base = buildBaseReport(
    [{ name: 'sales.csv', text: ['Products and Categories,Quantity', ...sales].join('\n') }],
    { name: 'inventory.csv', text: ['Product,Balance', ...inventory].join('\n') },
  )
  return applyReportSettings(base, settings)
}

function setResult(run: ChecklistRun, item: string, status: ChecklistResult['status'], count: number | null = null, note = '') {
  const row = run.rows.find(itemRow => itemRow.item === item)!
  run.results[row.id] = { status, count, note }
}

function outstanding(item: string, quantity: number, overrides: Partial<OutstandingItem> = {}): OutstandingItem {
  return { id:'issue-' + item, key:item.toLowerCase(), item, category:'Games', stock:4,
    stockAt:morning, firstAt:morning, lastAt:morning, days:['2026-12-03'], quantity,
    pull:quantity, verify:0, version:2, history:[], reason:'miss', ...overrides }
}

describe('daily work linked to Outstanding Items', () => {
  it('keeps handoff misses once across regular and Additional, without omitting skipped work or notes', () => {
    const inventory = ['Games >> Azul,8']
    const prior = buildChecklistRun(makeReport(['Azul,2'], inventory), DEFAULT_SETTINGS, null, [], 'prior', morning)
    setResult(prior, 'Azul', 'miss', 0, 'Check the back.')
    const extra = buildChecklistRun(makeReport(['Azul,1'], inventory), DEFAULT_SETTINGS, repeat, [prior], 'extra', afternoon)
    setResult(extra, 'Azul', 'miss', 0)
    const skipped = buildChecklistRun(makeReport(['Azul,2'], inventory), DEFAULT_SETTINGS, repeat, [prior, extra], 'skipped', afternoon)
    setResult(skipped, 'Azul', 'skip')
    const {state, history} = prepareHandoff(emptyOutstanding(), [prior, extra, skipped])
    const next = buildChecklistRun(makeReport(['Azul,1'], inventory), DEFAULT_SETTINGS, null, history, 'next', tomorrow, state.items)
    expect(next.rows).toMatchObject([{ item:'Azul', qtySold:1, qtyToPull:6, section:'regular', unchecked:true,
      note:'Check the back.', outstanding:{id:state.items[0].id, quantity:3, version:state.items[0].version} }])
    expect(next.inventoryChecks).toBeUndefined()
    expect(next.rows[0].detail).toContain('1 new + 5 carried forward')
    const resolved = buildChecklistRun(makeReport([], inventory), DEFAULT_SETTINGS, null, history, 'replacement', tomorrow, [])
    expect(resolved.rows).toMatchObject([{item:'Azul',qtyToPull:2,unchecked:true}])
    expect(resolved.rows[0].outstanding).toBeUndefined()
  })

  it('keeps fresh demand and the exact remaining link after another computer accounts for old copies', () => {
    const inventory = ['Games >> Azul,8']
    const run = buildChecklistRun(makeReport(['Azul,2'], inventory), DEFAULT_SETTINGS, null, [], 'prior', morning, [outstanding('Azul', 3)])
    expect(run.rows[0].qtyToPull).toBe(5)
    setResult(run, 'Azul', 'skip')
    const next = (items: OutstandingItem[]) =>
      buildChecklistRun(makeReport([], inventory), DEFAULT_SETTINGS, null, [run], 'next', tomorrow, items)
    expect(next([outstanding('Azul', 1)]).rows).toMatchObject([{qtyToPull:3,outstanding:{quantity:1}}])
    expect(next([]).rows).toMatchObject([{qtyToPull:2,section:'follow'}])
    expect(next([]).rows[0].outstanding).toBeUndefined()
    setResult(run, 'Azul', 'partial-check', 2)
    expect(next([outstanding('Azul', 1, {pull:0,verify:1})]).rows)
      .toMatchObject([{section:'verify',qtyToPull:3,outstanding:{quantity:1}}])
    // Two copies handled elsewhere left a task for three on the desk. Two of those were found.
    run.results[run.rows[0].id].handled = 2
    expect(next([]).rows).toMatchObject([{section:'verify',qtyToPull:1}])
    run.rows[0].handled = 2
    run.rows[0].qtyToPull = 3
    expect(next([]).rows).toMatchObject([{section:'verify',qtyToPull:1}])
    expect(next([]).rows[0]).not.toHaveProperty('handled')
  })

  it('prints each separate inventory balance once after a clear, preserving split work and refreshed stock', () => {
    const settings = {...DEFAULT_SETTINGS, splitReport:true, splitCount:2, ignoreText:'Root'}
    const report = makeReport(['Azul,1','Root,2','Dice,1'], ['Games >> Azul,4','Games >> Root,0','Misc >> Dice,5',
      'Games >> Catan,8','Hidey Hole >> Secret,3','Games >> [HH] Hidden,1','Club Memberships >> Discount,2'], settings)
    const open = [
      outstanding('Azul', 4, {pull:2,verify:1,reason:'shipment'}),
      outstanding('Root', 2, {pull:0,reason:'shortage'}),
      outstanding('Catan', 1), outstanding('Secret', 1), outstanding('Hidden', 1, {pull:0}),
      outstanding('Employee', 2), outstanding('Discount', 2, {pull:0}), outstanding('Resolved', 0),
    ]
    const run = buildChecklistRun(report, settings, null, [], 'new', tomorrow, open)
    expect(run.rows).toHaveLength(3)
    expect(run.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({item:'Azul',section:'regular',qtyToPull:3,qtySold:1}),
      expect.objectContaining({item:'Azul',section:'verify',qtyToPull:1,qtySold:0}),
      expect.objectContaining({item:'Catan',section:'follow',qtyToPull:1,qtySold:0,currentStock:8}),
    ]))
    expect(run.inventoryChecks).toMatchObject([
      {item:'Azul',quantity:1,reason:'shipment',stock:4},
      {item:'Root',quantity:2,reason:'shortage',stock:0},
    ])
    expect(run.inventoryChecks!.every(check => check.part >= 1 && check.part <= run.parts)).toBe(true)
    const extra = buildChecklistRun(report, settings, repeat, [run], 'extra', afternoon, open)
    expect(extra.inventoryChecks).toBeUndefined()
    expect(extra.rows).toMatchObject([{item:'Azul',qtyToPull:1}])
    const only = buildChecklistRun(makeReport([], []), settings, null, [], 'only', tomorrow, [open[1]])
    expect(only.rows).toHaveLength(0)
    expect(only.inventoryChecks).toMatchObject([{item:'Root',category:'Games',quantity:2,part:1,stock:null}])
  })

  it('records only the balance still on the desk for bulk actions and preserves ordinary zero-request verifications', () => {
    const run = buildChecklistRun(makeReport(['Azul,1','Catan,1','Hive,1'], ['Games >> Azul,4','Games >> Catan,4','Games >> Hive,0']),
      DEFAULT_SETTINGS, null, [], 'new', tomorrow)
    const row = (item: string) => run.rows.find(r => r.item === item)!
    row('Azul').handled = 2
    row('Catan').handled = 1
    row('Catan').qtyToPull = 0
    run.rows.push({...row('Hive'),id:'verify:adjusted',qtyToPull:1,handled:2})
    run.rows.push({...row('Hive'),id:'verify:done',qtyToPull:0,handled:2})
    const ids = new Set(run.rows.map(r => r.id))
    const pulls = markChecklistPullsFound(run,1,ids,'pulls')
    expect(pulls.results).toEqual({[row('Azul').id]:{status:'found',note:'',count:1,handled:2,bulkFoundId:'pulls'}})
    const verified = markChecklistVerifyOut(pulls,ids,'verify')
    expect(verified.results['verify:adjusted']).toMatchObject({status:'out',count:0,handled:2})
    expect(verified.results['verify:done']).toBeUndefined()
    expect(verified.results[row('Hive').id].status).toBe('out')
    expect(undoChecklistPullsFound(undoChecklistVerifyOut(verified,'verify'),1,'pulls').results).toEqual({})
  })
})

describe('stored Soft restock checklists', () => {
  it('bulk marks only empty pulls in one part, preserves note-only entries, and keeps verify and partially entered counts intact', () => {
    const names = ['Legacy','Follow','Not found','Skipped','Partial','Zero draft','Count draft','Verify','Other part']
    const run = buildChecklistRun(makeReport(names.map(name => name + ',3'), names.map(name => 'Games >> ' + name + ',8')),
      DEFAULT_SETTINGS, null, [], 'morning', morning)
    const row = (name: string) => run.rows.find(item => item.item === name)!
    Reflect.deleteProperty(row('Legacy'), 'part')
    row('Follow').section = 'follow'
    row('Verify').section = 'verify'
    row('Other part').part = run.parts = 2
    setResult(run, 'Follow', '', null, 'Checked the front display.')
    setResult(run, 'Not found', 'miss', 0)
    setResult(run, 'Skipped', 'skip')
    setResult(run, 'Partial', 'partial-check', 1)
    setResult(run, 'Zero draft', '', 0)
    setResult(run, 'Count draft', '', 1)
    const ids = new Set(run.rows.map(item => item.id))
    const marked = markChecklistPullsFound(run, 1, ids, 'first')
    const markedAgain = markChecklistPullsFound(marked, 1, ids, 'first')
    expect(markedAgain).toBe(marked)
    expect(marked.results).toEqual({
      ...run.results,
      [row('Legacy').id]: {status:'found',count:3,note:'',bulkFoundId:'first'},
      [row('Follow').id]: {status:'found',count:3,note:'Checked the front display.',bulkFoundId:'first'},
    })
    expect(canBulkFind(row('Other part'), marked.results[row('Other part').id])).toBe(true)
    expect(canUndoBulkFound(marked, 1)).toBe(true)
    expect(canUndoBulkFound(marked, 2)).toBe(false)
    const both = markChecklistPullsFound(marked, 2, ids, 'second')
    const undone = undoChecklistPullsFound(both, 1, 'first')
    expect(undone.results).toEqual({...run.results,[row('Other part').id]:{status:'found',count:3,note:'',bulkFoundId:'second'}})
    expect(canUndoBulkFound(undone, 2)).toBe(true)
    expect(undoChecklistPullsFound(undone, 1, 'first')).toBe(undone)
    const next = buildChecklistRun(makeReport([], []), DEFAULT_SETTINGS, null, [undone], 'next', tomorrow)
    expect(next.rows.find(item => item.item === 'Follow')).toMatchObject({section:'follow',unchecked:true,note:'Checked the front display.'})
    expect(next.rows.some(item => item.item === 'Other part')).toBe(false)
  })

  it('bulk confirms only captured unchecked Verify Stock rows across parts and undoes only untouched marks', () => {
    const verify = ['Legacy', 'Upstairs', 'Rechecked', 'Count draft', 'Zero draft', 'Found stock', 'Already out', 'Newly available']
    const names = [...verify, 'Regular', 'Follow']
    const report = makeReport(names.map(name => name + ',1'), names.map(name => 'Games >> ' + name + ',' + (verify.includes(name) ? 0 : 8)))
    const run = buildChecklistRun(report, DEFAULT_SETTINGS, null, [], 'verify-run', morning)
    const row = (name: string) => run.rows.find(item => item.item === name)!
    Reflect.deleteProperty(row('Legacy'), 'part')
    row('Upstairs').part = run.parts = 2
    row('Follow').section = 'follow'
    setResult(run, 'Upstairs', '', null, 'Looked in storage.')
    setResult(run, 'Rechecked', 'recheck')
    setResult(run, 'Count draft', '', 2)
    setResult(run, 'Zero draft', '', 0)
    setResult(run, 'Found stock', 'verify-found', 4)
    setResult(run, 'Already out', 'out', 0)
    const ids = new Set(run.rows.filter(item => item.item !== 'Newly available').map(item => item.id))
    const withFound = markChecklistPullsFound(run, 1, ids, 'pull-batch')
    const marked = markChecklistVerifyOut(withFound, ids, 'verify-batch')
    expect(marked.results).toEqual({
      ...withFound.results,
      [row('Legacy').id]: {status:'out',count:0,note:'',bulkConfirmedOutId:'verify-batch'},
      [row('Upstairs').id]: {status:'out',count:0,note:'Looked in storage.',bulkConfirmedOutId:'verify-batch'},
    })
    expect(marked.closed).toBe(false)
    expect(canUndoBulkFound(marked, 1)).toBe(true)
    expect(canUndoBulkConfirmedOut(marked)).toBe(true)
    expect(markChecklistVerifyOut(marked, ids, 'verify-batch')).toBe(marked)
    expect(markChecklistVerifyOut(marked, ids, 'no-eligible-rows')).toBe(marked)
    const secondBatch = markChecklistVerifyOut(marked, new Set([row('Newly available').id]), 'newer')
    expect(undoChecklistVerifyOut(secondBatch, 'verify-batch')).toBe(secondBatch)
    // A staff member confirms the same outcome by hand and takes ownership of this row.
    setResult(marked, 'Legacy', 'out', 0)
    const restored = undoChecklistVerifyOut(marked, 'verify-batch')
    expect(restored.results).toEqual({...withFound.results, [row('Legacy').id]: {status:'out',count:0,note:''}})
    expect(canUndoBulkFound(restored, 1)).toBe(true)
    expect(canUndoBulkConfirmedOut(restored)).toBe(false)
    for (const locked of [{...marked, closed:true}, {...marked, consumed:true}]) {
      expect(canUndoBulkConfirmedOut(locked)).toBe(false)
      expect(markChecklistVerifyOut(locked, new Set([row('Newly available').id]), 'locked')).toBe(locked)
      expect(undoChecklistVerifyOut(locked, 'verify-batch')).toBe(locked)
    }
  })

  it('combines missed regular and Additional pulls with fresh demand once and retains one handoff per source', () => {
    const inventory = ['Board Games >> Catan,12', 'CCG >> Sleeves,5']
    const report = makeReport(['Catan,3'], inventory)
    const first = buildChecklistRun(report, DEFAULT_SETTINGS, { ...repeat, handledFileNames: [] }, [], 'morning', morning)
    expect(first.kind).toBe('regular')
    first.note = 'Look in receiving.'
    setResult(first, 'Catan', 'miss', 0, 'Check the returns.')
    const extra = buildChecklistRun(makeReport(['Catan,2', 'Sleeves,3'], inventory), DEFAULT_SETTINGS, repeat, [first], 'extra', afternoon)
    expect(extra.rows.map(row => [row.section, row.age, row.qtyToPull])).toEqual([['regular',0,2],['regular',0,3]])
    expect(extra.handoffNotes).toEqual([])
    expect(extra.repeatContext).toEqual(repeat)
    const history = startChecklistRun([first], extra)
    expect(history[0]).toBe(first)
    setResult(extra, 'Catan', 'skip')
    setResult(extra, 'Sleeves', 'found', 3)
    extra.note = first.note
    const current = makeReport(['Catan,1'], ['Board Games >> Catan,2'])
    const next = buildChecklistRun(current, DEFAULT_SETTINGS, null, history, 'tomorrow', tomorrow)
    expect(next.rows).toHaveLength(1)
    expect(next.rows[0]).toMatchObject({item:'Catan', section:'regular', qtySold:1, qtyToPull:6, currentStock:2,
      age:1, unchecked:true, note:'Check the returns.'})
    expect(next.rows[0].detail).toContain('1 new + 5 carried forward')
    expect(next.rows[0].detail).toContain('2 previously unchecked')
    expect(next.handoffNotes).toHaveLength(2)
    expect(next.handoffNotes[0]).not.toBe(next.handoffNotes[1])
    expect(next.handoffNotes[0]).toContain('9:00 AM')
    expect(next.handoffNotes[1]).toContain('3:00 PM')
    expect(formatChecklistTimestamp('2026-07-01T14:00:00Z')).toContain('9:00 AM')
    expect(formatChecklistTimestamp('')).toBe('Time unavailable')
    expect(next.handoffNotes.every(note => note.includes('Look in receiving.'))).toBe(true)
    const started = startChecklistRun(history, next)
    expect(started.slice(0, 2).every(run => run.closed && run.consumed)).toBe(true)
    expect(startChecklistRun(started, next)).toBe(started)
    expect(first.closed).toBe(false)
    setResult(started.at(-1)!, 'Catan', 'miss', 0)
    const again = buildChecklistRun(makeReport([], inventory), DEFAULT_SETTINGS, null, started, 'later', tomorrow)
    expect(again.rows).toMatchObject([{section:'follow', age:2, qtySold:0, qtyToPull:6, note:'Check the returns.'}])
    expect(again.handoffNotes).toEqual([])
  })

  it('retains partial counts and notes when staff explicitly carry an unfinished packet, and merges independent Verify work', () => {
    const products = ['Draft', 'Short', 'Ended', 'Out', 'Found', 'Retired', 'Unknown', 'Needs audit']
    const previous = makeReport(products.map(name => name + ',4'), products.map(name => 'CCG >> ' + name + ',' + (['Unknown','Needs audit'].includes(name) ? 0 : 6)))
    const run = buildChecklistRun(previous, DEFAULT_SETTINGS, null, [], 'paper', morning)
    setResult(run, 'Draft', '', 1, 'Three still missing.')
    setResult(run, 'Short', 'partial-check', 2)
    setResult(run, 'Ended', 'partial-out', 1)
    setResult(run, 'Out', 'out', 0)
    setResult(run, 'Found', 'found', 5)
    setResult(run, 'Retired', 'retired')
    setResult(run, 'Needs audit', 'recheck')
    const fresh = makeReport(['Short,1', 'Found,1', 'Unknown,2'], ['CCG >> Short,0','CCG >> Found,0','CCG >> Unknown,-1'])
    const next = buildChecklistRun(fresh, DEFAULT_SETTINGS, null, [run], 'next', tomorrow)
    expect(next.rows.every(row => row.section === 'verify')).toBe(true)
    expect(next.rows.filter(row => row.item === 'Short')).toHaveLength(1)
    expect(next.rows.find(row => row.item === 'Short')).toMatchObject({qtyToPull:2, qtySold:1, age:1, unchecked:false})
    expect(next.rows.find(row => row.item === 'Found')).toMatchObject({age:0, currentStock:0})
    expect(next.rows.find(row => row.item === 'Unknown')).toMatchObject({age:1, unchecked:true, currentStock:-1})
    expect(next.rows.find(row => row.item === 'Draft')).toMatchObject({qtySold:0, qtyToPull:3, unchecked:true, currentStock:null, note:'Three still missing.'})
    expect(next.rows.filter(row => !row.unchecked).length).toBe(next.rows.findIndex(row => row.unchecked))
    expect(next.rows.some(row => ['Ended','Out','Retired'].includes(row.item))).toBe(false)
    const sealed = startChecklistRun([run], next)[0]
    const draftId = run.rows.find(row => row.item === 'Draft')!.id
    expect(sealed.results[draftId]).toMatchObject({status:'partial-check', count:1, autoUnchecked:true, note:'Three still missing.'})
    expect(run.results[draftId].status).toBe('')
    const remaining = buildChecklistRun(makeReport([], []), DEFAULT_SETTINGS, null, [next], 'later', tomorrow)
    expect(remaining.rows.find(row => row.item === 'Draft')).toMatchObject({qtyToPull:3, age:2, unchecked:true})
  })

  it('undoes consecutive prints in queue order and restores the exact handoff state after storage round trips', () => {
    const report = makeReport(['Azul,4','Catan,2','Splendor,1'],['Games >> Azul,8','Games >> Catan,8','Games >> Splendor,8'])
    const first = buildChecklistRun(report, DEFAULT_SETTINGS, null, [], 'first', afternoon)
    setResult(first, 'Azul', '', 1, 'Check upstairs.')
    setResult(first, 'Splendor', 'skip', null, 'Staff skipped this line.')
    first.note = 'Keep this handoff.'
    const extra = buildChecklistRun(report, DEFAULT_SETTINGS, repeat, [first], 'extra', morning)
    for (const row of extra.rows) setResult(extra, row.item, 'found', row.qtyToPull)
    // Fully answered and open is distinct from pressing Finish.
    const finished = {...extra, id:'finished', closed:true}
    const prior = [first, extra, finished]
    const next = buildChecklistRun(report, DEFAULT_SETTINGS, null, prior, 'next', morning)
    const started = startChecklistRun(prior, next)
    const latestAdditional = {...extra, id:'newest-additional'}
    expect(undoNewestChecklistRun(startChecklistRun(started, latestAdditional))).toEqual(started)
    const restored = undoNewestChecklistRun(JSON.parse(JSON.stringify(started)))
    expect(restored).toEqual(prior)
    const reprinted = buildChecklistRun(report, DEFAULT_SETTINGS, null, restored, 'replacement', morning)
    expect(reprinted.rows).toEqual(next.rows)
    expect(reprinted.handoffNotes).toEqual(next.handoffNotes)
    expect(undoNewestChecklistRun(restored)).toEqual([first, extra])
  })

  it('recovers legacy carries only from the preceding regular and Additional reports', () => {
    const report = makeReport(['Azul,4','Catan,2','Splendor,1'],['Games >> Azul,8','Games >> Catan,8','Games >> Splendor,8'])
    const first = buildChecklistRun(report, DEFAULT_SETTINGS, null, [], 'earliest', morning)
    const second = {...first, id:'second', note:'Keep this note'}
    setResult(second, 'Azul', '', 1, 'Draft')
    setResult(second, 'Catan', 'skip', null, 'Actual skip')
    const finished = {...first, id:'finished', kind:'additional' as const, results:{}, closed:true}
    for (const row of finished.rows) setResult(finished, row.item, 'miss', 0)
    const older = {...first, consumed:true, closed:true}
    const prior = [older, second, finished]
    const next = buildChecklistRun(report, DEFAULT_SETTINGS, null, prior, 'last', tomorrow)
    const legacy = startChecklistRun(prior, next)
    delete legacy.at(-1)!.handoffUndo
    expect(undoNewestChecklistRun(legacy)).toEqual(prior)
  })

  it('refreshes inventory, excludes permanent non-stock lines, and preserves existing obligations through temporary filters', () => {
    const names = ['Visible','Zero','Missing','Hidey','Relocated','Ignored','Excluded','Marked']
    const first = buildChecklistRun(makeReport(names.map(name => name + ',2'), names.map(name => 'Dice >> ' + name + ',2')),
      DEFAULT_SETTINGS, null, [], 'one', morning)
    for (const name of names) setResult(first, name, 'miss', 0)
    const settings = { ...DEFAULT_SETTINGS, ignoreText: 'Ignore*' }
    const updated = makeReport(['Ignored,6', 'Excluded,3'], ['Dice >> Visible,2','Dice >> Visible,3','Hidey Hole >> Visible,100',
      'CCG >> Zero,0','Hidey Hole >> Hidey,10','Events >> Relocated,5','Dice >> Ignored,8',
      'Dice >> Singles >> Excluded,7','CCG >> [HH] Marked,20'], settings)
    const next = buildChecklistRun(updated, settings, null, [first], 'two', tomorrow)
    expect(next.rows.map(row => [row.item,row.currentStock,row.qtyToPull])).toEqual([
      ['Visible',5,2],['Zero',0,2],['Missing',null,2],['Ignored',8,2],['Excluded',7,2],
    ])
    expect(next.rows.every(row => row.section === 'follow' && row.qtySold === 0)).toBe(true)
    expect(next.rows[1].categoryLabel).toBe('CCG')
    expect(next.rows[2].detail).toContain('Missing from the current inventory export')
    expect(next).not.toHaveProperty('checklistInventory')
  })

  it('prints current sales only on the fresh line when a previous Verify obligation is independent of a new pull', () => {
    const run = buildChecklistRun(makeReport(['Sleeves,3'], ['CCG >> Sleeves,0']), DEFAULT_SETTINGS, null, [], 'one', morning)
    setResult(run, 'Sleeves', 'recheck')
    const next = buildChecklistRun(makeReport(['Sleeves,2'], ['CCG >> Sleeves,5']), DEFAULT_SETTINGS, null, [run], 'two', tomorrow)
    expect(next.rows.map(row => [row.section,row.qtySold,row.qtyToPull,row.currentStock])).toEqual([
      ['regular',2,2,5],['verify',0,0,5],
    ])
  })

  it('keeps the normal weighted split assignments and gives every carried line exactly one packet', () => {
    const settings = { ...DEFAULT_SETTINGS, splitReport:true, splitCount:2, printVerifyStock:false }
    const names = ['Board Games >> A','Board Games >> B','Dice >> C','Dice >> D','Dice >> E','Dice >> F']
    const report = makeReport(names.map(name => name.split(' >> ')[1] + ',2'), names.map((name,i) => name + ',' + (i % 3 === 2 ? 0 : 4)), settings)
    const first = buildChecklistRun(report, settings, null, [], 'one', morning)
    const parts = splitReportIntoParts(report.groups, report.verifyGroups, 2)
    for (const [i, part] of parts.entries()) {
      const expected = [...part.groups,...part.verifyGroups].flatMap(group => group.items.map(row => row.item))
      expect(first.rows.filter(row => row.part === i+1).map(row => row.item)).toEqual(expected)
    }
    expect(first.settings.printVerifyStock).toBe(true)
    for (const row of first.rows) setResult(first,row.item,row.section === 'verify' ? 'verify-found' : 'miss',2)
    const later = buildChecklistRun(makeReport(['Z,1'], ['Food games >> Z,3'], settings), settings, null, [first], 'two', tomorrow)
    expect(later.parts).toBe(2)
    expect(later.rows.filter(row => row.section === 'follow')).toHaveLength(4)
    expect(new Set(later.rows.map(row => row.id)).size).toBe(5)
    expect(new Set(later.rows.map(row => row.part))).toEqual(new Set([1,2]))
    expect(buildChecklistRun(makeReport([], []),settings,null,[],'empty',tomorrow).rows).toEqual([])
  })
})

