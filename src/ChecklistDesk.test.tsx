// @vitest-environment jsdom
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChecklistDesk from './ChecklistDesk'
import { DEFAULT_SETTINGS } from './lib/restock'
import type { ChecklistRow, ChecklistRun } from './lib/checklistTypes'
import type { OutstandingItem } from './lib/outstanding.mjs'

function row(id: string, changes: Partial<ChecklistRow> = {}): ChecklistRow {
  return { id, key: id, item: id, categories: ['Board Games'], categoryLabel: 'Board Games',
    qtyToPull: 3, qtySold: 3, currentStock: 8, firstSeen: 0, isMiscOrSingle: false,
    age: 0, detail: '', note: '', section: 'regular', unchecked: false, part: 1, ...changes }
}
function run(id: string, rows: ChecklistRow[], changes: Partial<ChecklistRun> = {}): ChecklistRun {
  return { id, kind: 'regular', printedAt: '2026-12-03T15:00:00Z', rows,
    parts: Math.max(...rows.map(item => item.part)), handoffNotes: [], results: {}, note: '', closed: false, consumed: false,
    settings: DEFAULT_SETTINGS, inventoryFileName: 'Inventory.csv', salesFileNames: ['Sales.csv'],
    repeatContext: null, repeatErrors: [], ...changes }
}
const update = vi.fn()
const reprint = vi.fn()
const undoNewest = vi.fn<(target: ChecklistRun) => Promise<boolean>>()
const clearReports = vi.fn<(confirmed: ChecklistRun[]) => Promise<boolean>>()
const bulk = vi.fn()
const undo = vi.fn()
const bulkVerifyOut = vi.fn()
const undoVerifyOut = vi.fn()
const onOutstanding = vi.fn()
function Desk({ seed, sharedRuns, rawRuns, outstanding }: {
  seed: ChecklistRun[]; sharedRuns?: ChecklistRun[]; rawRuns?: ChecklistRun[]; outstanding?: OutstandingItem[]
}) {
  const [runs, setRuns] = useState(seed)
  const [selected, select] = useState(seed[0]?.id ?? '')
  function change(id: string, apply: (value: ChecklistRun) => ChecklistRun) {
    setRuns(old => old.map(value => value.id === id ? apply(value) : value))
  }
  return <ChecklistDesk runs={sharedRuns ?? runs} selectedId={selected} onSelect={select} onReprint={reprint} busy={false}
    rawRuns={rawRuns} outstanding={outstanding} onOutstanding={onOutstanding}
    onUndoNewest={async target => {
      const deleted = await undoNewest(target)
      if (deleted) setRuns(old => old.filter(item => item.id !== target.id))
      return deleted
    }}
    onClearReports={async confirmed => {
      const deleted = await clearReports(confirmed)
      if (deleted) setRuns([])
      return deleted
    }}
    onMarkRemainingFound={bulk} onUndoBulkFound={undo}
    onMarkRemainingVerifyOut={bulkVerifyOut} onUndoBulkVerifyOut={undoVerifyOut}
    onUpdateResult={(id, item, result) => {
      update(id, item, result)
      change(id, old => ({ ...old, results: { ...old.results, [item]: result } }))
    }}
    onNote={(id, note) => change(id, old => ({ ...old, note }))}
    onFinish={id => change(id, old => ({ ...old, closed: true }))} />
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
  HTMLDialogElement.prototype.close ??= function () { this.open = false }
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const count = (product: string, value: string) => fireEvent.change(screen.getByRole('spinbutton', { name: `Copies found for ${product}` }), { target: { value } })

const list = () => within(screen.getByRole('navigation', { name: 'Paper list' }))
const lines = () => list().getAllByRole('button', { name: /^Line \d+,/ })
function showAll() {
  const toggle = screen.queryByRole<HTMLInputElement>('checkbox', { name: 'Show all lines' })
  if (toggle && !toggle.checked) fireEvent.click(toggle)
}
function openItem(item: string) {
  const inspector = screen.queryByRole('region', { name: 'Selected item entry' })
  if (!inspector || !within(inspector).queryByRole('heading', {name:item})) {
    fireEvent.click(list().getByRole('button', {name:label => /^Line \d+,/.test(label) && label.includes(', ' + item + ',')}))
  }
}
const search = (value: string) => fireEvent.change(screen.getByRole('searchbox'), {target:{value}})

describe('Search and mark paper checklist', () => {
  it('allows reprinting a check-only packet with no work to finish', () => {
    const packet = run('checks', [], {parts:1,closed:true,inventoryChecks:[
      {id:'azul',item:'Azul',category:'Games',quantity:2,reason:'shipment',stock:4,part:1},
    ]})
    render(<Desk seed={[packet]} />)
    expect(screen.getByRole('region',{name:'Inventory Check Needed'})).toBeTruthy()
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.queryByRole('button',{name:'Finish checklist'})).toBeNull()
    expect(screen.queryByRole('button',{name:/Mark remaining/})).toBeNull()
    click('Reprint')
    expect(reprint).toHaveBeenCalledWith('checks')
  })

  it('opens optional product actions without assigning results or affecting progress, bulk actions and Finish', () => {
    const check = {id:'orig',item:'Azul',category:'Games',quantity:2,reason:'shipment',stock:6,part:1}
    const item: OutstandingItem = {...check,key:'azul',stockAt:'',firstAt:'',lastAt:'',days:[],history:[],
      version:2,pull:0,verify:0,reason:'shipment'}
    const seed = [run('packet', [row('Catan'),row('Root',{section:'verify',qtyToPull:0,part:2})], {inventoryChecks:[check]})]
    const {rerender} = render(<Desk seed={seed} outstanding={[item]} />)
    expect(screen.getByText('0 of 2 entered')).toBeTruthy()
    expect(screen.getByRole('button',{name:'Mark remaining found (1)'})).toBeTruthy()
    expect(screen.getByRole('button',{name:'Mark remaining Confirmed out (1)'})).toBeTruthy()
    search('azul')
    fireEvent.keyDown(screen.getByRole('searchbox'),{key:'Enter'})
    click('Found Azul')
    click('Other actions for Azul')
    expect(onOutstanding.mock.calls).toEqual([['orig',true],['orig',false]])
    expect(update).not.toHaveBeenCalled()
    expect(screen.queryByText('No matching lines in this part.')).toBeNull()
    rerender(<Desk seed={seed} outstanding={[{...item,quantity:1}]} />)
    expect(screen.getByText('1 outstanding · Listed stock 6')).toBeTruthy()
    search('')
    click('Mark Catan not found')
    fireEvent.change(screen.getByRole('combobox',{name:'Printed part'}),{target:{value:'2'}})
    expect(screen.queryByRole('region',{name:'Inventory Check Needed'})).toBeNull()
    openItem('Root')
    click('Confirmed out')
    click('Finish checklist')
    expect(screen.getByText('Checklist finished')).toBeTruthy()
    fireEvent.change(screen.getByRole('combobox',{name:'Printed part'}),{target:{value:'1'}})
    expect(screen.getByRole('button',{name:'Found Azul'})).toBeTruthy()
    rerender(<Desk seed={seed} outstanding={[]} />)
    expect(screen.queryByRole('button',{name:'Found Azul'})).toBeNull()
    expect(screen.getByText('Already accounted for')).toBeTruthy()
  })

  it('highlights another desk’s completed work and only allows a result for the remaining units', () => {
    const packet = run('packet', [
      row('Catan',{qtyToPull:1,handled:2,detail:'1 new + 2 carried forward'}),
      row('Azul',{qtyToPull:0,handled:3}),
    ], {results:{Azul:{status:'retired',count:0,note:'',handled:3,reason:'Handled in Outstanding Items'}}})
    render(<Desk seed={[packet]} />)
    expect(screen.getByText('1 of 2 entered')).toBeTruthy()
    expect(list().getByText('2 handled since printing · 1 left to pull')).toBeTruthy()
    expect(list().getByText('3 handled since printing · No work left')).toBeTruthy()
    expect(screen.getByRole('button',{name:'Mark remaining found (1)'})).toBeTruthy()
    openItem('Azul')
    expect(screen.queryByRole('spinbutton')).toBeNull()
    expect(screen.queryByRole('button',{name:'Mark Azul not found'})).toBeNull()
    openItem('Catan')
    expect(screen.getByText('On paper · 1 new + 2 carried forward')).toBeTruthy()
    click('Found')
    expect(update.mock.calls).toEqual([['packet','Catan',{status:'found',count:1,note:''}]])
  })

  it('keeps a completed partial handoff visible from its stored result without editing the original paper', () => {
    const packet = run('packet', [row('Catan')], {closed:true,results:{Catan:{status:'found',count:1,note:'',handled:2}}})
    render(<Desk seed={[packet]} />)
    expect(list().getByText('2 handled since printing · Found')).toBeTruthy()
    openItem('Catan')
    expect(screen.getByRole('region',{name:'Selected item entry'}).textContent).toContain('Qty to pull 1')
    expect(packet.rows[0].qtyToPull).toBe(3)
    expect(packet.rows[0].handled).toBeUndefined()
  })

  it('shows how to start a checklist only while the queue is empty', () => {
    const { rerender } = render(<Desk seed={[]} />)
    const desk = screen.getByRole('region', {name:'Checklist Confirmation'})
    const startHint = 'Choose Print Restock List to start a checklist.'
    expect(desk.textContent).toContain(startHint)
    rerender(<Desk seed={[]} sharedRuns={[run('first', [row('Hive')])]} />)
    expect(desk.textContent).not.toContain(startHint)
    expect(within(desk).getByRole('searchbox')).toBeTruthy()
  })

  it('offers two report actions and lets staff cancel at either step', () => {
    const morning = run('morning', [row('Azul')])
    const evening = run('evening', [row('Hive')], { kind: 'additional' })
    render(<Desk seed={[morning, evening]} />)
    const icon = screen.getByRole<HTMLButtonElement>('button', { name: 'Manage reports' })
    expect(icon.textContent).toBe('')
    expect(icon.nextElementSibling).toBe(screen.getByRole('button', { name: 'Reprint' }))
    for (const choice of [undefined, 'Undo newest report', 'Clear all reports']) {
      fireEvent.click(icon)
      const dialog = screen.getByRole('dialog', { name: 'Manage reports' })
      const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
      expect(document.activeElement).toBe(cancel)
      if (choice) {
        fireEvent.click(within(dialog).getByRole('button', { name: choice }))
        expect(screen.getByRole('dialog', { name: choice + '?' })).toBe(dialog)
        expect(document.activeElement).toBe(cancel)
        fireEvent(dialog, new Event('cancel', { cancelable: true }))
      } else fireEvent.click(cancel)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).toBe(icon)
    }
    expect(undoNewest).not.toHaveBeenCalled()
    expect(clearReports).not.toHaveBeenCalled()
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Printed run' }).value).toBe(morning.id)
  })

  it('undoes the newest report once even when viewing an earlier report and focuses the remaining picker', async () => {
    const morning = run('morning', [row('Azul')], { closed: true, consumed: true })
    const evening = run('evening', [row('Hive')], { kind: 'additional' })
    let finish!: (deleted: boolean) => void
    undoNewest.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    render(<Desk seed={[morning, evening]} />)
    click('Manage reports')
    click('Undo newest report')
    const dialog = screen.getByRole<HTMLDialogElement>('dialog', { name: 'Undo newest report?' })
    expect(dialog.textContent).toContain('Additional report printed Dec 3, 2026')
    expect(dialog.textContent).toContain('Earlier reports will keep their pending items.')
    const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Undo newest report' })
    fireEvent.click(confirm)
    expect(confirm.disabled).toBe(true)
    fireEvent.click(confirm)
    fireEvent(dialog, new Event('cancel', { cancelable: true }))
    expect(dialog.open).toBe(true)
    expect(undoNewest.mock.calls).toEqual([[evening]])
    expect(clearReports).not.toHaveBeenCalled()
    await act(async () => finish(true))
    expect(screen.queryByRole('dialog')).toBeNull()
    const picker = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Printed run' })
    expect([...picker.options].map(option => option.value)).toEqual([morning.id])
    expect(document.activeElement).toBe(picker)
  })

  it.each(['Undo newest report', 'Clear all reports'])('freezes the reviewed history for %s and exposes newer history after a failed save', async choice => {
    const reports = [run('first', [row('Azul')]), run('second', [row('Hive')])]
    const projected = [reports[0],run('second', [row('Hive',{handled:2,qtyToPull:1})])]
    const newer = [...reports, run('third', [row('Scout')])]
    undoNewest.mockResolvedValue(false)
    clearReports.mockResolvedValue(false)
    const { rerender } = render(<Desk seed={projected} rawRuns={reports} />)
    const icon = screen.getByRole('button', { name: 'Manage reports' })
    fireEvent.click(icon)
    click(choice)
    rerender(<Desk seed={projected} rawRuns={newer} sharedRuns={newer} />)
    const dialog = screen.getByRole('dialog', { name: choice + '?' })
    if (choice === 'Clear all reports') {
      expect(dialog.textContent).toContain('2 saved reports')
      expect(dialog.textContent).toContain('all checklist results, notes and pending items')
    } else {
      expect(dialog.textContent).toContain('Regular report printed Dec 3, 2026')
      expect(dialog.textContent).toContain('will return to the queue for the next regular restock')
    }
    expect(dialog.textContent).toContain('Outstanding Items keeps')
    expect(dialog.textContent).toContain('recorded inventory activity and Teams history')
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: choice }))
    })
    expect(undoNewest.mock.calls).toEqual(choice === 'Undo newest report' ? [[reports[1]]] : [])
    expect(clearReports.mock.calls).toEqual(choice === 'Clear all reports' ? [[reports]] : [])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(icon)
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Printed run' }).options).toHaveLength(3)
  })

  it('pages 25 lines at a time and searches the full part by printed number or game name', () => {
    const items = Array.from({length:312}, (_, i) => row('Game ' + (i + 1), {section:i >= 306 ? 'verify' : 'regular'}))
    render(<Desk seed={[run('long',items)]} />)
    expect(lines()).toHaveLength(25)
    expect(lines()[0].getAttribute('aria-label')).toContain('Line 01, Game 1,')
    click('Next page')
    expect(lines()).toHaveLength(25)
    expect(lines()[0].getAttribute('aria-label')).toContain('Line 26, Game 26,')
    search('205')
    expect(lines()).toHaveLength(1)
    expect(lines()[0].getAttribute('aria-label')).toContain('205, Game 205,')
    click('Notes for Game 205')
    fireEvent.change(screen.getByRole('textbox',{name:'Notes'}),{target:{value:'Look in receiving'}})
    expect(update).toHaveBeenLastCalledWith('long','Game 205',expect.objectContaining({note:'Look in receiving',status:''}))
    click('Mark Game 205 not found')
    expect(update).toHaveBeenLastCalledWith('long','Game 205',expect.objectContaining({note:'Look in receiving',status:'miss'}))
    search('GAME 307')
    expect(lines()).toHaveLength(1)
    expect(list().queryByRole('button',{name:'Mark Game 307 not found'})).toBeNull()
    click('Notes for Game 307')
    fireEvent.change(screen.getByRole('textbox',{name:'Notes'}),{target:{value:'Check tomorrow'}})
    expect(update).toHaveBeenLastCalledWith('long','Game 307',expect.objectContaining({note:'Check tomorrow',status:''}))
    click(/Mark remaining found.*305/i)
    expect(bulk).toHaveBeenCalledWith('long',1)
  })

  it('offers Confirmed out for unchecked Verify Stock across all parts, independently of search and finish', () => {
    const saved = run('split', [
      row('Pull'), row('Mat',{section:'verify'}), row('Dice',{section:'verify',part:2}),
      row('Sleeves',{section:'verify',part:2}),
    ], { results:{Sleeves:{status:'recheck',count:null,note:''}, Pull:{status:'found',count:3,note:''}} })
    const { rerender } = render(<Desk seed={[saved]} />)
    search('unrelated')
    click('Mark remaining Confirmed out (2)')
    expect(bulkVerifyOut).toHaveBeenCalledWith('split')
    expect(bulk).not.toHaveBeenCalled()
    const complete: ChecklistRun = {...saved, lastBulkConfirmedOut:'batch', results:{...saved.results,
      Mat:{status:'out',count:0,note:'',bulkConfirmedOutId:'batch'},
      Dice:{status:'out',count:0,note:'',bulkConfirmedOutId:'batch'},
    }}
    rerender(<Desk seed={[saved]} sharedRuns={[complete]} />)
    expect(screen.getByRole<HTMLButtonElement>('button',{name:'Mark remaining Confirmed out (0)'}).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button',{name:'Finish checklist'}).disabled).toBe(false)
    click('Undo bulk Confirmed out')
    expect(undoVerifyOut).toHaveBeenCalledWith('split')
    rerender(<Desk seed={[saved]} sharedRuns={[{...complete,closed:true}]} />)
    expect(screen.queryByRole('button',{name:/bulk Confirmed out|Mark remaining Confirmed out/i})).toBeNull()
  })

  it('lets staff mark a unique search match with Enter and remove the miss without losing its note', () => {
    render(<Desk seed={[run('desk',[row('Catan'),row('Catan Duel'),row('Scout')], {
      results: {Scout:{status:'',count:null,note:'Check the counter'}},
    })]} />)
    const field = screen.getByRole<HTMLInputElement>('searchbox')
    search('Catan')
    fireEvent.keyDown(field,{key:'Enter'})
    expect(update).not.toHaveBeenCalled()
    search('#03')
    fireEvent.keyDown(field,{key:'Enter'})
    expect(field.value).toBe('')
    expect(update).toHaveBeenLastCalledWith('desk','Scout',expect.objectContaining({status:'miss',note:'Check the counter'}))
    const missed = within(screen.getByRole('region',{name:'Marked not found'}))
    fireEvent.click(missed.getByRole('button',{name:'Remove Scout from not found'}))
    expect(update).toHaveBeenLastCalledWith('desk','Scout',expect.objectContaining({status:'',count:null,note:'Check the counter'}))
  })

  it('moves between printed lines with Tab and Shift+Tab across a page boundary', () => {
    render(<Desk seed={[run('tab',Array.from({length:26},(_,i) => row('Item ' + (i + 1))))]} />)
    const lastOnFirstPage = lines()[24]
    fireEvent.keyDown(lastOnFirstPage,{key:'Tab'})
    const firstOnNextPage = lines()[0]
    expect(firstOnNextPage.getAttribute('aria-label')).toMatch(/^Line 26,/)
    expect(document.activeElement).toBe(firstOnNextPage)
    fireEvent.keyDown(firstOnNextPage,{key:'Tab',shiftKey:true})
    expect(document.activeElement).toBe(lines()[24])
    expect(update).not.toHaveBeenCalled()
  })

  it('includes each line in tab order and shows prior-sheet context beneath the plain item heading', () => {
    render(<Desk seed={[run('today', [row('Azul'), row('Scout', { section: 'follow', age: 2, unchecked: true })])]} />)
    const buttons = lines()
    expect(buttons.map(line => line.tabIndex)).toEqual([0, 0])
    fireEvent.click(buttons[1])
    const inspector = within(screen.getByRole('region', { name: 'Selected item entry' }))
    expect(inspector.getByRole('heading', { name: 'Scout' }).textContent).toBe('Scout')
    expect(inspector.getByText('Unchecked on the prior sheet')).toBeTruthy()
    expect(buttons[1].querySelector('sub')?.textContent).toBe('2')
    expect(update).not.toHaveBeenCalled()
  })

  it('uses the arrow keys to focus the next paper line and records 1/2/3 on the selected pull or follow-up', () => {
    render(<Desk seed={[run('a',[row('Alpha'),row('Beta',{section:'follow'}),row('Gamma',{section:'follow'}),row('Delta',{section:'verify'}),row('Other part',{part:2})])]} />)
    showAll()
    openItem('Alpha')
    const lines = list().getAllByRole('button',{name:/^Line \d+,/})
    const send = (key: string) => fireEvent.keyDown(document.activeElement!, {key})
    lines[0].focus()
    expect(update).not.toHaveBeenCalled()
    expect(screen.getByRole('button',{name:'Found'}).getAttribute('aria-keyshortcuts')).toBe('1')
    send('1')
    expect(update).toHaveBeenLastCalledWith('a','Alpha', expect.objectContaining({status:'found',count:3}))
    send('ArrowDown')
    expect(document.activeElement).toBe(lines[1])
    send('2')
    expect(update).toHaveBeenLastCalledWith('a','Beta', expect.objectContaining({status:'miss',count:0}))
    expect(lines[1].getAttribute('aria-label')).toContain('Not found')
    expect(lines[1].textContent).not.toContain('Not found')
    send('ArrowDown')
    send('3')
    expect(update).toHaveBeenLastCalledWith('a','Gamma', expect.objectContaining({status:'skip',count:null}))
    send('ArrowUp')
    expect(document.activeElement).toBe(lines[1])
    send('ArrowDown')
    send('ArrowDown')
    send('ArrowDown')
    expect(document.activeElement).toBe(lines[3])
    expect(screen.getByRole('spinbutton',{name:'Copies found for Delta'})).toBeTruthy()
  })

  it('maps Verify Stock shortcuts to the visible outcomes and requires an actual count for found stock', () => {
    render(<Desk seed={[run('a', [row('Delta', { section: 'verify', currentStock: 0 })], {
      results: { Delta: { status: '', count: null, note: 'Check receiving' } },
    })]} />)
    showAll()
    openItem('Delta')
    const line = lines()[0]
    const field = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Copies found for Delta' })
    const finish = screen.getByRole<HTMLButtonElement>('button', { name: 'Finish checklist' })
    const press = (key: string) => fireEvent.keyDown(line, { key })
    for (const [key, name] of [['1', 'Confirmed out'], ['2', 'Found stock'], ['3', 'Still needs checking']]) {
      expect(screen.getByRole('button', { name }).getAttribute('aria-keyshortcuts')).toBe(key)
    }
    press('1')
    expect(update).toHaveBeenLastCalledWith('a', 'Delta', { status: 'out', count: 0, note: 'Check receiving' })
    expect(line.getAttribute('aria-label')).toContain('Confirmed out')
    expect(line.textContent).not.toContain('Confirmed out')
    press('2')
    expect(finish.disabled).toBe(true)
    expect(field.value).toBe('')
    expect(screen.getByText('Enter how many copies you found.')).toBeTruthy()
    expect(update).toHaveBeenLastCalledWith('a', 'Delta', { status: '', count: null, note: 'Check receiving' })

    const writes = update.mock.calls.length
    for (const key of ['1', '2', '3']) expect(fireEvent.keyDown(field, { key })).toBe(true)
    expect(update).toHaveBeenCalledTimes(writes)
    count('Delta', '4')
    press('2')
    expect(update).toHaveBeenLastCalledWith('a', 'Delta', { status: 'verify-found', count: 4, note: 'Check receiving' })
    expect(finish.disabled).toBe(false)
    expect(screen.getByRole('alert').textContent).toContain('Update stock levels in Grindless.')
    press('3')
    expect(update).toHaveBeenLastCalledWith('a', 'Delta', { status: 'recheck', count: null, note: 'Check receiving' })
    expect(field.value).toBe('')
  })

  it('keeps typed partials and actual overcounts while treating a cleared confirmed Found as the full pull', () => {
    render(<Desk seed={[run('a',[row('Alpha'),row('Beta')])]} />)
    showAll()
    openItem('Alpha')
    const field = () => screen.getByRole<HTMLInputElement>('spinbutton',{name:'Copies found for Alpha'})
    expect(field().value).toBe('')
    expect(update).not.toHaveBeenCalled()
    click('Found')
    expect(field().value).toBe('3')
    count('Alpha','9')
    click('Found')
    expect(field().value).toBe('9')
    count('Alpha','')
    expect(field().value).toBe('')
    expect(update).toHaveBeenLastCalledWith('a','Alpha',expect.objectContaining({status:'found',count:3}))
    count('Alpha','1')
    click('Found')
    expect(field().value).toBe('1')
    expect(update).toHaveBeenLastCalledWith('a','Alpha',expect.objectContaining({status:'',count:1}))
    click('Still need to verify')
    fireEvent.keyDown(screen.getByRole('button',{name:'Found'}), {key:'1'})
    expect(update).toHaveBeenLastCalledWith('a','Alpha',expect.objectContaining({status:'partial-check',count:1}))
    count('Alpha','8')
    count('Alpha','')
    openItem('Beta')
    openItem('Alpha')
    expect(field().value).toBe('3')
    expect(screen.getByRole('button',{name:'Found'}).getAttribute('aria-pressed')).toBe('true')
  })

  it('leaves typing, modified keys, other page controls, hidden panels and closed results alone', () => {
    const {container} = render(<><button type="button">Outside checklist</button><div data-soft-panel>
      <Desk seed={[run('a',[row('Alpha'),row('Beta')]),run('b',[row('Closed')],{closed:true})]} /></div></>)
    openItem('Alpha')
    const first = lines()[0]
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable','true')
    first.parentElement!.append(editable)
    for(const control of [editable, screen.getByRole('textbox',{name:'Notes'}),
      screen.getByRole('spinbutton'),screen.getByLabelText('Printed run'),screen.getByRole('button',{name:'Outside checklist'})]) {
      expect(fireEvent.keyDown(control,{key:'ArrowDown'})).toBe(true)
      expect(fireEvent.keyDown(control,{key:'1'})).toBe(true)
    }
    for(const modifier of ['ctrlKey','metaKey','altKey','shiftKey']) {
      expect(fireEvent.keyDown(first,{key:'1',[modifier]:true})).toBe(true)
      expect(fireEvent.keyDown(first,{key:'ArrowDown',[modifier]:true})).toBe(true)
    }
    expect(fireEvent.keyDown(first,{key:'1',repeat:true})).toBe(true)
    const panel = container.querySelector<HTMLElement>('[data-soft-panel]')!
    panel.hidden=true
    expect(fireEvent.keyDown(first,{key:'2'})).toBe(true)
    panel.hidden=false
    expect(screen.getByRole('spinbutton',{name:'Copies found for Alpha'})).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Printed run'),{target:{value:'b'}})
    const closed = lines()[0]
    expect(fireEvent.keyDown(closed,{key:'3'})).toBe(true)
    expect(update).not.toHaveBeenCalled()
  })
  it('records partials, notes and stock warnings, and finishes only when every part is entered', () => {
    render(<Desk seed={[run('morning', [row('Azul'), row('Catan', {part: 2, currentStock: 0, section: 'verify'})])]} />)
    openItem('Azul')
    count('Azul', '1')
    expect(update).toHaveBeenLastCalledWith('morning','Azul', expect.objectContaining({status:'', count:1}))
    click('Still need to verify')
    expect(update).toHaveBeenLastCalledWith('morning','Azul', expect.objectContaining({status:'partial-check', count:1}))
    expect((screen.getByRole('button', {name:'Finish checklist'}) as HTMLButtonElement).disabled).toBe(true)
    const notes = screen.getByRole('textbox', {name:'Notes'})
    expect(notes.getAttribute('placeholder')).toBe('Notes')
    expect(notes.closest('details')).toBeNull()
    fireEvent.change(notes, {target:{value:'Front desk'}})
    fireEvent.click(screen.getByText('Handoff note (optional)'))
    fireEvent.change(screen.getByRole('textbox', {name:'Handoff note'}), {target:{value:'Check receiving'}})
    fireEvent.change(screen.getByLabelText('Printed part'), {target:{value:'2'}})
    openItem('Catan')
    click('Found stock')
    expect(screen.getByText('Enter how many copies you found.')).toBeTruthy()
    count('Catan','1')
    expect(screen.getByRole('alert').textContent).toContain('Update stock levels in Grindless.')
    expect(update).toHaveBeenLastCalledWith('morning','Catan',expect.objectContaining({status:'verify-found',count:1}))
    click('Finish checklist')
    expect(screen.getByText('Checklist finished')).toBeTruthy()
    expect(screen.queryByRole('spinbutton')).toBeNull()
    expect(screen.getByText('Handoff note · Check receiving')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Printed part'), {target:{value:'1'}})
    openItem('Azul')
    expect(screen.getByText('Item note · Front desk')).toBeTruthy()
    expect(screen.getByText('Recorded · Verify remainder')).toBeTruthy()
  })

  it('keeps misses and skips distinct, orders previously unchecked follow-ups last, and offers only current carry controls', () => {
    render(<Desk seed={[run('a',[row('Miss'), row('Waiting',{section:'follow',unchecked:true,age:1}),
      row('Carried',{section:'follow',age:1,detail:'1 carried from yesterday',note:'Prior shift checked upstairs.'})])]} />)
    const paper = screen.getByRole('navigation',{name:'Paper list'})
    expect(within(paper).getAllByRole('button').map(button => button.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Carried')]))
    expect(paper.textContent!.indexOf('Carried')).toBeLessThan(paper.textContent!.indexOf('Previously unchecked'))
    expect(paper.textContent!.indexOf('Waiting')).toBeGreaterThan(paper.textContent!.indexOf('Previously unchecked'))
    click('Mark Miss not found')
    expect(update).toHaveBeenLastCalledWith('a','Miss',expect.objectContaining({status:'miss',count:0}))
    openItem('Carried')
    expect(screen.getByText('Prior shift checked upstairs.',{exact:false})).toBeTruthy()
    expect(screen.queryByText('Stop carrying this item')).toBeNull()
    expect(screen.queryByText('Stop carry-forward')).toBeNull()
    expect(screen.queryByLabelText('Reason')).toBeNull()
    click('Found')
    expect(update).toHaveBeenLastCalledWith('a','Carried',expect.objectContaining({status:'found',count:3}))
    openItem('Waiting')
    click('Couldn’t check')
    expect(update).toHaveBeenLastCalledWith('a','Waiting',expect.objectContaining({status:'skip',count:null}))
  })

  it('shows an older stopped result and its original reason in a finished checklist', () => {
    render(<Desk seed={[run('older', [row('Carried', { section: 'follow', age: 2 })], {
      closed: true,
      results: { Carried: { status: 'retired', count: null, note: '', reason: 'Product discontinued' } },
    })]} />)
    openItem('Carried')
    expect(screen.getByText('Recorded · Stopped')).toBeTruthy()
    expect(screen.getByText('Reason · Product discontinued')).toBeTruthy()
    expect(screen.queryByText('Stop carrying this item')).toBeNull()
    expect(update).not.toHaveBeenCalled()
  })

  it('uses the printed run and protects its saved values when inspecting a finished Additional checklist', () => {
    render(<Desk seed={[run('a',[row('Azul')]), run('b',[row('Hive')], {kind:'additional',closed:true,results:{Hive:{status:'miss',count:0,note:'Travel display'}}})]} />)
    openItem('Azul')
    count('Azul','8')
    expect(screen.queryByRole('alert')).toBeNull()
    count('Azul','9')
    expect(screen.getByRole('alert')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Printed run'),{target:{value:'b'}})
    openItem('Hive')
    expect(screen.queryByRole('spinbutton')).toBeNull()
    expect(screen.getByText('Item note · Travel display')).toBeTruthy()
    click('Reprint')
    expect(reprint).toHaveBeenCalledWith('b')
    fireEvent.change(screen.getByLabelText('Printed run'),{target:{value:'a'}})
    showAll()
    openItem('Azul')
    expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('9')
  })
})
