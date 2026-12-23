// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import OutstandingItems, { FinishReview } from './OutstandingItems'
import { emptyOutstanding, type ItemChange, type OutstandingItem } from './lib/outstanding.mjs'

const at = '2026-12-22T18:36:00Z'
function product(item: string, quantity: number, reason: OutstandingItem['reason'] = 'miss', category = 'Board Games') {
  const pull = reason === 'miss' ? quantity : 0
  return {
    item, key:item, id:item, quantity, pull, verify:0, stock:6, stockAt:at, category, days:['2026-12-22'],
    history:[{id:'miss/' + item, at, label:'Not found', note:'Checked upstairs.', reportId:'opening'}],
    reportId:'opening', firstAt:at, lastAt:at, reason, version:1,
    lots:quantity ? [{source:'test/' + item, count:quantity, order:1, kind:pull ? 'pull' : 'check'}] : [],
  }
}

const data = () => {
  const state = emptyOutstanding()
  state.items = [product('Wingspan', 5), product('Azul', 3, 'shipment'), product('Catan', 2, 'shortage', 'Puzzles')]
  state.deliveries = [{id:'opening', kind:'report', at, status:'posted', link:'https://teams.microsoft.com/l/message/example/1'}]
  return state
}

const submit = vi.fn<(changes: ItemChange[], at: string) => Promise<boolean>>()
const close = vi.fn()
const workspace = {onClose:close, onSubmit:submit, busy:false}
const review = {onConfirm:submit, onBack:close, busy:false}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button',{ name })
const click = (name: string | RegExp) => fireEvent.click(button(name))
const row = (name:string) => within(screen.getByRole('article',{name}))
const edit = (product:string, name:string) => fireEvent.click(row(product).getByRole('button',{name}))
const change = (name:string, value:string) => fireEvent.change(screen.getByLabelText(name),{target:{value}})
const confirm = async (label = 'Confirm Updates') => act(async () => { click(label) })

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches:true, addEventListener() {}, removeEventListener() {} })))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
  HTMLDialogElement.prototype.close ??= function () { this.open = false }
  submit.mockResolvedValue(true)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('Outstanding Items', () => {
  it('orders open items by priority, filters and keeps draft quantities through review and Back', async () => {
    render(<OutstandingItems {...workspace} state={data()} />)
    expect(screen.getAllByRole('article').map(entry => entry.getAttribute('aria-label'))).toEqual(['Azul', 'Catan', 'Wingspan'])
    change('Filter by category','Puzzles')
    expect(screen.getAllByRole('article')).toHaveLength(1)
    click('Clear filters')
    change('Filter by status','Check again')
    expect(screen.getAllByRole('article')).toHaveLength(1)
    edit('Wingspan','Found')
    expect(screen.getByLabelText<HTMLInputElement>('Copies for Found').value).toBe('5')
    change('Copies for Found','3')
    fireEvent.click(screen.getByLabelText('Inventory adjusted'))
    change('Grindless before for Wingspan','5')
    expect(button('Add').disabled).toBe(true)
    change('Grindless after for Wingspan','3')
    change('Teams note (optional)','Behind expansions')
    click('Add')
    click('Clear filters')
    change('Search products','aZuL')
    edit('Azul','Found')
    expect(screen.queryByLabelText('New stock received')).toBeNull()
    change('Copies for Found','1')
    click('Add')
    click('Submit Updates (2)')
    click('Back')
    expect(submit).not.toHaveBeenCalled()
    click('Submit Updates (2)')
    fireEvent.click(screen.getByText(/Preview Teams Replies/))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('1 reply')
    expect(dialog.textContent).toContain('Outstanding 5 → 0')
    expect(dialog.textContent).toContain('Behind expansions')
    expect(dialog.textContent).toContain('2 still outstanding')
    expect(dialog.textContent).not.toContain('Checked upstairs.')
    await confirm()
    expect(submit).toHaveBeenCalledExactlyOnceWith([
      {id:'Wingspan',version:1,found:3,adjusted:2,before:5,after:3,note:'Behind expansions'},
      {id:'Azul',version:1,found:1},
    ], expect.any(String))
  })

  it('keeps Found neutral and limits the day-based alert to more than three missed days',()=>{
    const state = data()
    state.items[0].days = ['2026-12-18','2026-12-19','2026-12-20']
    const fourth = product('Dixit',2)
    fourth.days = [...state.items[0].days,'2026-12-22']
    state.items.push(fourth)
    render(<OutstandingItems {...workspace} state={state}/>)
    const found = row('Wingspan').getByRole('button',{name:'Found'})
    expect(found.querySelector('svg')).toBeNull()
    expect(found.className).toBe(row('Wingspan').getByRole('button',{name:'Update'}).className)
    expect(row('Dixit').getByText('Missing on 4 days')).toBeTruthy()
    change('Filter by status','Action needed')
    expect(screen.queryByRole('article',{name:'Wingspan'})).toBeNull()
    expect(screen.getAllByRole('article').map(item=>item.getAttribute('aria-label'))).toEqual(['Azul','Catan','Dixit'])
  })

  it('uses the remainder after edits to Found and only asks for the actual adjustment balances',async()=>{
    render(<OutstandingItems {...workspace} state={data()} />)
    edit('Wingspan','Update')
    fireEvent.click(screen.getByLabelText('Inventory adjusted'))
    expect(screen.getAllByRole('spinbutton')).toHaveLength(2)
    expect(screen.queryByText(/Covers/)).toBeNull()
    change('Grindless before for Wingspan','8')
    change('Grindless after for Wingspan','7')
    fireEvent.click(screen.getByLabelText('Found'))
    change('Copies for Found','2')
    click('Add')
    click('Edit draft')
    change('Copies for Found','1')
    click('Update draft')
    click('Submit Updates (1)')
    expect(screen.getByRole('dialog').textContent).toContain('Inventory now correct')
    expect(screen.getByRole('dialog').textContent).toContain('Outstanding 5 → 0')
    await confirm()
    expect(submit.mock.calls[0][0]).toEqual([{id:'Wingspan',version:1,found:1,adjusted:4,before:8,after:7}])
  })

  it('opens Found from a daily check-only entry and preserves the draft after a failed save', async () => {
    submit.mockResolvedValueOnce(false)
    render(<OutstandingItems {...workspace} state={data()} focusItem={{id:'Azul',found:true}} />)
    expect(screen.getByLabelText<HTMLInputElement>('Copies for Found').value).toBe('3')
    click('Add')
    click('Submit Updates (1)')
    await confirm()
    expect(screen.getByRole('alert').textContent).toMatch(/could not be confirmed/)
    click('Back')
    click('Edit draft')
    expect(screen.getByLabelText<HTMLInputElement>('Copies for Found').value).toBe('3')
  })

  it('keeps ordinary notes private unless sharing is selected', async () => {
    render(<OutstandingItems {...workspace} state={data()} />)
    edit('Catan','Note')
    change('Progress note','Look again after delivery')
    expect(screen.getByLabelText<HTMLInputElement>('Share update in Teams').checked).toBe(false)
    click('Add')
    edit('Wingspan','Note')
    change('Progress note','Checked both stockrooms')
    fireEvent.click(screen.getByLabelText('Share update in Teams'))
    click('Add')
    click('Submit Updates (2)')
    fireEvent.click(screen.getByText(/Preview Teams Replies/))
    const preview = screen.getByText(/Inventory Follow-Up/).textContent
    expect(preview).toContain('Checked both stockrooms')
    expect(preview).not.toContain('Look again after delivery')
    await confirm()
    expect(submit.mock.calls[0][0]).toEqual([
      {id:'Catan',version:1,note:'Look again after delivery'},
      {id:'Wingspan',version:1,note:'Checked both stockrooms',share:true},
    ])
  })

  it('requires a reason, previews a partial reversal and posts only on confirmation', async () => {
    const state = data()
    const previous = {id:'resolution',at,label:'Found 2',restorable:2,deliveryId:'reply',reportId:'opening',
      taken:[{source:'test/Root', count:2, kind:'pull', order:1}]}
    const root = product('Root',0)
    state.items.push({...root, history:[...root.history,previous]})
    state.deliveries.push({id:'reply',kind:'reply',status:'posted',at})
    render(<OutstandingItems {...workspace} state={state} />)
    click('Resolved')
    fireEvent.click(row('Root').getByText('History'))
    expect(row('Root').getByText(/Found 2/)).toBeTruthy()
    fireEvent.click(row('Root').getAllByRole('button',{name:'Reopen'})[0])
    expect(button('Add').disabled).toBe(true)
    change('Reason for correction','Only one original copy was located')
    change('Restore to outstanding for Root','1')
    click('Add')
    click('Submit Updates (1)')
    expect(screen.getByRole('dialog').textContent).toContain('Outstanding 0 → 1')
    await confirm()
    expect(submit.mock.calls[0][0]).toEqual([{id:'Root',version:1,reverseId:'resolution',restore:1,note:'Only one original copy was located'}])
  })

  it('blocks stale drafts without losing other products', () => {
    const state = data()
    const {rerender} = render(<OutstandingItems {...workspace} state={state} />)
    for (const item of ['Azul', 'Catan']) {
      edit(item,'Found')
      click('Add')
    }
    const updated = data()
    updated.items[1].version = 2
    rerender(<OutstandingItems {...workspace} state={updated} />)
    click('Submit Updates (2)')
    expect(button('Confirm Updates').disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toContain('Azul changed')
    click('Back')
    edit('Azul','Edit draft')
    click('Update draft')
    click('Submit Updates (2)')
    expect(button('Confirm Updates').disabled).toBe(false)
    expect(screen.getByRole('dialog').textContent).toContain('Catan')
  })

  it('keeps a correction larger than the shortage and groups updates by original thread', async () => {
    const state = data()
    state.items[0].reportId = 'late'
    state.deliveries.push({id:'late', kind:'report', at, status:'posted'})
    render(<OutstandingItems {...workspace} state={state} />)
    edit('Catan','Update')
    fireEvent.click(screen.getByLabelText('Inventory adjusted'))
    change('Grindless before for Catan','8')
    change('Grindless after for Catan','0')
    click('Add')
    edit('Wingspan','Update')
    fireEvent.click(screen.getByLabelText('Inventory already correct'))
    click('Add')
    click('Submit Updates (2)')
    fireEvent.click(screen.getByText(/Preview Teams Replies/))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('2 replies')
    expect(dialog.textContent).toContain('Outstanding 2 → 0')
    expect(dialog.textContent).toContain('Grindless adjusted from 8 to 0')
    await confirm()
    expect(submit.mock.calls[0][0]).toEqual([
      {id:'Catan',version:1,adjusted:2,before:8,after:0},
      {id:'Wingspan',version:1,correct:5},
    ])
  })

  it('prints just the selected products with dated notes and leaves no printable state behind', () => {
    let printed = ''
    vi.stubGlobal('print', () => { printed = screen.getByLabelText('Outstanding Items printout').textContent ?? '' })
    render(<OutstandingItems {...workspace} state={data()} />)
    fireEvent.click(screen.getByLabelText('Select Catan for printing'))
    click('Print Outstanding Items')
    click(/Selected products/)
    expect(printed).toContain('Puzzles')
    expect(printed).toContain('Checked upstairs.')
    expect(printed).not.toContain('Azul')
    expect(screen.queryByLabelText('Outstanding Items printout')).toBeNull()
    expect(submit).not.toHaveBeenCalled()
  })
})

describe('Previously Missing Items', () => {
  it('allows a mix of shipment and found without exceeding the proposed overlap', async () => {
    render(<FinishReview {...review} state={data()} proposals={[{id:'Wingspan',version:1,found:3}]} />)
    change('Outcome for Wingspan','both')
    change('Found for Wingspan','2')
    change('Received for Wingspan','2')
    expect(button('Confirm & Finish').disabled).toBe(true)
    change('Received for Wingspan','1')
    change('Teams note for Wingspan','Third copy came in today')
    fireEvent.click(screen.getByText(/Preview Teams Replies/))
    expect(screen.getByText(/Inventory Follow-Up/).textContent).toContain('Third copy came in today')
    await confirm('Confirm & Finish')
    expect(submit.mock.calls[0][0]).toEqual([{id:'Wingspan',version:1,found:2,received:1,note:'Third copy came in today'}])
  })

  it('keeps a separate open discrepancy unchanged when only fresh stock was located', async () => {
    render(<FinishReview {...review} state={data()} proposals={[{id:'Azul',version:1,found:1,allowSkip:true}]} />)
    change('Outcome for Azul','skip')
    expect(screen.queryByLabelText('Teams note for Azul')).toBeNull()
    await confirm('Confirm & Finish')
    expect(submit.mock.calls[0][0]).toEqual([])
  })
})
