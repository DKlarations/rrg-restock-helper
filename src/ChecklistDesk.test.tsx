// @vitest-environment jsdom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChecklistDesk from './ChecklistDesk'
import { DEFAULT_SETTINGS } from './lib/restock'
import type { ChecklistRow, ChecklistRun } from './lib/checklistTypes'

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
function Desk({ seed }: {seed: ChecklistRun[]}) {
  const [runs, setRuns] = useState(seed)
  const [selected, select] = useState(seed[0].id)
  function change(id: string, apply: (value: ChecklistRun) => ChecklistRun) {
    setRuns(old => old.map(value => value.id === id ? apply(value) : value))
  }
  return <ChecklistDesk runs={runs} selectedId={selected} onSelect={select} onReprint={reprint} busy={false}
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
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const count = (product: string, value: string) => fireEvent.change(screen.getByRole('spinbutton', { name: `Copies found for ${product}` }), { target: { value } })

describe('Split desk paper checklist', () => {

  it('includes each line in tab order and shows prior-sheet context beneath the plain item heading', () => {
    render(<Desk seed={[run('today', [row('Azul'), row('Scout', { section: 'follow', age: 2, unchecked: true })])]} />)
    const lines = within(screen.getByRole('navigation', { name: 'Paper list' })).getAllByRole('button')
    expect(lines.map(line => line.tabIndex)).toEqual([0, 0])
    fireEvent.focus(lines[1])
    const inspector = within(screen.getByRole('region', { name: 'Selected item entry' }))
    expect(inspector.getByRole('heading', { name: 'Scout' }).textContent).toBe('Scout')
    expect(inspector.getByText('Unchecked on the prior sheet')).toBeTruthy()
    expect(lines[1].querySelector('sub')?.textContent).toBe('2')
    expect(update).not.toHaveBeenCalled()
  })

  it('uses the arrow keys to focus the next paper line and records 1/2/3 on the selected pull or follow-up', () => {
    render(<Desk seed={[run('a',[row('Alpha'),row('Beta',{section:'follow'}),row('Gamma',{section:'follow'}),row('Delta',{section:'verify'}),row('Other part',{part:2})])]} />)
    const lines = within(screen.getByRole('navigation', {name:'Paper list'})).getAllByRole('button')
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
    const line = within(screen.getByRole('navigation', { name: 'Paper list' })).getByRole('button')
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
    click('Next item')
    click('Previous item')
    expect(field().value).toBe('3')
    expect(screen.getByRole('button',{name:'Found'}).getAttribute('aria-pressed')).toBe('true')
  })

  it('leaves typing, modified keys, other page controls, hidden panels and closed results alone', () => {
    const {container} = render(<><button type="button">Outside checklist</button><div data-soft-panel>
      <Desk seed={[run('a',[row('Alpha'),row('Beta')]),run('b',[row('Closed')],{closed:true})]} /></div></>)
    const first = within(screen.getByRole('navigation',{name:'Paper list'})).getAllByRole('button')[0]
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
    const closed = within(screen.getByRole('navigation',{name:'Paper list'})).getByRole('button')
    expect(fireEvent.keyDown(closed,{key:'3'})).toBe(true)
    expect(update).not.toHaveBeenCalled()
  })
  it('records partials, notes and stock warnings, and finishes only when every part is entered', () => {
    render(<Desk seed={[run('morning', [row('Azul'), row('Catan', {part: 2, currentStock: 0, section: 'verify'})])]} />)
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
    click('Not found')
    expect(update).toHaveBeenLastCalledWith('a','Miss',expect.objectContaining({status:'miss',count:0}))
    click('Next item')
    expect(screen.getByText('Prior shift checked upstairs.',{exact:false})).toBeTruthy()
    expect(screen.queryByText('Stop carrying this item')).toBeNull()
    expect(screen.queryByText('Stop carry-forward')).toBeNull()
    expect(screen.queryByLabelText('Reason')).toBeNull()
    click('Found')
    expect(update).toHaveBeenLastCalledWith('a','Carried',expect.objectContaining({status:'found',count:3}))
    click('Next item')
    click('Couldn’t check')
    expect(update).toHaveBeenLastCalledWith('a','Waiting',expect.objectContaining({status:'skip',count:null}))
  })

  it('shows an older stopped result and its original reason in a finished checklist', () => {
    render(<Desk seed={[run('older', [row('Carried', { section: 'follow', age: 2 })], {
      closed: true,
      results: { Carried: { status: 'retired', count: null, note: '', reason: 'Product discontinued' } },
    })]} />)
    expect(screen.getByText('Recorded · Stopped')).toBeTruthy()
    expect(screen.getByText('Reason · Product discontinued')).toBeTruthy()
    expect(screen.queryByText('Stop carrying this item')).toBeNull()
    expect(update).not.toHaveBeenCalled()
  })

  it('uses the printed run and protects its saved values when inspecting a finished Additional checklist', () => {
    render(<Desk seed={[run('a',[row('Azul')]), run('b',[row('Hive')], {kind:'additional',closed:true,results:{Hive:{status:'miss',count:0,note:'Travel display'}}})]} />)
    count('Azul','8')
    expect(screen.queryByRole('alert')).toBeNull()
    count('Azul','9')
    expect(screen.getByRole('alert')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Printed run'),{target:{value:'b'}})
    expect(screen.queryByRole('spinbutton')).toBeNull()
    expect(screen.getByText('Item note · Travel display')).toBeTruthy()
    click('Reprint')
    expect(reprint).toHaveBeenCalledWith('b')
    fireEvent.change(screen.getByLabelText('Printed run'),{target:{value:'a'}})
    expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('9')
  })
})
