// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Activity, Employees } from './Activity'
import { applyEvent, createInventory } from './model.mjs'
import type { Action } from './types'

afterEach(cleanup)

const first = 'aaaa1111-1111-1111-1111-111111111111'
const second = 'bbbb2222-2222-2222-2222-222222222222'
const other = 'cccc3333-3333-3333-3333-333333333333'
const scan = { type: 'scan', product: '10', location: 'Upstairs', quantity: 1 } as const

function fixture() {
  const state = createInventory(
    ['Azul', 'Cascadia', 'Scout'].map((name, index) => ({
      id: String(10 + index),
      name,
      category: 'Games',
      price: 20,
      cost: 10,
      expected: 5,
      hh: false,
      codes: [],
      sku: '',
      reserved: 0,
    })),
  )
  state.stage = 'Counting'
  const auth = { initials: 'DK', device: 'manager', session: 'practice' as const, manager: true, token: '' }
  function record(action: Action, device = first, by = 'AB') {
    const id = 'event-' + state.events.length
    applyEvent(state, { ...action, id, device, by, at: Date.now() }, by === auth.initials)
    return id
  }
  const submit = vi.fn(async (action: Action) => {
    record(action, auth.device, auth.initials)
    return true
  })
  const client = { state, auth, busy: false, devices: [], submit }
  record({ type: 'join' })
  return { client, record, submit }
}

it('shows only initials until a second device joins and keeps the selected retirement target', async () => {
  const { client, record, submit } = fixture()
  const view = render(<Employees client={client} onFilter={vi.fn()} />)
  expect(screen.getByRole('button', { name: 'AB' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Retire… AB' }))
  expect(screen.getByRole('heading', { name: 'Retire AB?' })).toBeTruthy()
  expect(view.container.textContent).not.toContain(first.slice(0, 8))

  record({ type: 'join' }, second)
  view.rerender(<Employees client={client} onFilter={vi.fn()} />)
  expect(screen.getByRole('heading', { name: 'Retire AB · Device 1?' })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('What you recounted and found'), { target: { value: 'Recounted shelf 1' } })
  fireEvent.click(screen.getByRole('checkbox', { name: /I reviewed the activity/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Retire device' }))
  await waitFor(() => expect(screen.queryByRole('heading', { name: /Retire AB/ })).toBeNull())
  expect(submit).toHaveBeenCalledWith({ type: 'retire', target: first, note: 'Recounted shelf 1' })
  expect(screen.queryByRole('button', { name: 'Retire… AB · Device 1' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Retire… AB · Device 2' })).toBeTruthy()
})

it('numbers devices per employee, keeps totals and activity combined, and limits retirement review to the chosen device', () => {
  const { client, record } = fixture()
  record(scan)
  record({ type: 'join' }, other, 'XYZ')
  record({ ...scan, product: '12' }, other, 'XYZ')
  record({ type: 'join' }, second)
  record({ ...scan, product: '11', quantity: 4 }, second)
  const filter = vi.fn()
  const { container } = render(<Employees client={client} onFilter={filter} />)
  expect(screen.getByRole('button', { name: 'XYZ' })).toBeTruthy()
  for (const n of [1, 2]) {
    const row = screen.getByRole('row', { name: new RegExp('^AB · Device ' + n + ' ') })
    const cells = within(row).getAllByRole('cell')
    expect(cells[2].textContent).toBe('5')
    expect(cells[3].textContent).toBe('2')
  }
  fireEvent.click(screen.getByRole('button', { name: 'AB · Device 2' }))
  expect(screen.getByRole('heading', { name: 'AB · Activity (2)' })).toBeTruthy()
  expect(screen.getByText('Azul')).toBeTruthy()
  expect(screen.getByText('Cascadia')).toBeTruthy()
  expect(screen.queryByText('Scout')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'View AB discrepancies' }))
  expect(filter).toHaveBeenCalledWith('AB')
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))

  fireEvent.click(screen.getByRole('button', { name: 'Retire… AB · Device 2' }))
  expect(screen.getByRole('heading', { name: 'Retire AB · Device 2?' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'AB · Activity (1)' })).toBeTruthy()
  expect(screen.getByText('Cascadia')).toBeTruthy()
  expect(screen.queryByText('Azul')).toBeNull()
  for (const id of [first, second, other]) expect(container.textContent).not.toContain(id.slice(0, 8))
})

it('states the quantity undone and distinguishes ordinary edits and location corrections to zero', () => {
  const { client, record } = fixture()
  const one = record(scan)
  record({ type: 'edit', target: one, previous: 1, quantity: 0 })
  const three = record(scan)
  record({ type: 'edit', target: three, previous: 1, quantity: 3 })
  record({ type: 'edit', target: three, previous: 3, quantity: 0 })
  const correction = { type: 'correct', product: '10', location: 'Upstairs' } as const
  record({ ...correction, previous: 0, quantity: 5 }, 'manager', 'DK')
  record({ ...correction, previous: 5, quantity: 0 }, 'manager', 'DK')
  render(<Activity client={client} />)
  expect(screen.getByText('Undid 1 unit')).toBeTruthy()
  expect(screen.getByText('Undid 3 units')).toBeTruthy()
  expect(screen.getAllByText(/Undid|Scan undone/)).toHaveLength(2)
  expect(screen.getByText('AB · Edit')).toBeTruthy()
  expect(screen.getByText('1 → 3')).toBeTruthy()
  expect(screen.getAllByText('DK · Location correction')).toHaveLength(2)
  expect(screen.getByText('5 → 0')).toBeTruthy()
})
