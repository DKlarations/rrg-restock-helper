// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Scanner, Settings } from './Scanner'
import { applyEvent, createInventory, replay } from './model.mjs'
import { playCue, saveScannerPreferences, scannerPreferences } from './audio'
import type { Action, InvEvent, Product, ScannerProps } from './types'

const product: Product = {
  id: '0007',
  name: 'Azul',
  category: 'Board Games',
  price: 44.99,
  cost: 20,
  expected: 2,
  hh: false,
  codes: ['0123', 'shared'],
  sku: 'AZ-1',
  reserved: 0,
}
const products = [
  product,
  { ...product, id: '8', name: 'Azul Mini', codes: ['shared'], sku: 'AZ-2' },
  { ...product, id: '9', name: 'HH Azul', hh: true, codes: ['hh'], sku: 'AZ-3' },
]

function props(locations?: string[]) {
  const state = createInventory(products)
  const actor = { by: 'JD', device: 'tablet', at: Date.now() }
  if (locations) replay(state, { type: 'locations', locations, ...actor, id: 'places' })
  replay(state, { type: 'stage', stage: 'Counting', ...actor, id: 'start' })
  replay(state, { type: 'join', ...actor, id: 'join' })
  const submit = vi.fn(async (action: Action) => {
    const event: InvEvent = { ...actor, ...action, id: 'event-' + state.events.length }
    if (event.type === 'edit') event.previous = state.quantities[event.target]
    applyEvent(state, event, false)
    return true
  })
  return {
    state,
    products,
    submit,
    initials: actor.by,
    device: actor.device,
    location: 'Upstairs',
    online: true,
    pending: 0,
    practice: true,
    manager: false,
  } satisfies ScannerProps
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const field = () => screen.getByRole('textbox', { name: 'Scan barcode or QR code' })
function scan(code: string, key = 'Enter') {
  fireEvent.change(field(), { target: { value: code } })
  fireEvent.keyDown(field(), { key })
}

it('accepts rapid distinct scans without a sync wait, blocks accidental repeats and keeps focus', async () => {
  const p = props()
  const now = vi.spyOn(performance, 'now').mockReturnValue(400)
  render(<Scanner {...p} online={false} />)
  expect(document.activeElement).toBe(field())
  scan('0123')
  now.mockReturnValue(430)
  scan('0123')
  expect(screen.getByText(/Rapid repeat ignored/)).toBeTruthy()
  now.mockReturnValue(450)
  scan('0123', 'Tab')
  expect(screen.getByText('Expected count reached')).toBeTruthy()
  scan('AZ-1')
  expect(screen.getByText('1 over expected')).toBeTruthy()
  expect(p.state.totals['0007']).toBe(3)
  expect(field().getAttribute('disabled')).toBeNull()
  expect(document.activeElement).toBe(field())
  await waitFor(() => expect(p.submit).toHaveBeenCalledTimes(3))
})

it('updates the latest scan color and message as counts change across locations and devices', async () => {
  const p = props()
  await p.submit({ type: 'scan', product: product.id, location: 'Upstairs', quantity: 1 })
  const view = render(<Scanner {...p} />)
  function checkResult(result: string, message: string) {
    view.rerender(<Scanner {...p} />)
    const latest = screen.getByRole('status', { name: 'Latest scan' })
    expect(latest.classList.contains(result)).toBe(true)
    expect(within(latest).getByText(message)).toBeTruthy()
  }
  const remote = { by: 'AB', device: 'laptop', at: Date.now() }
  const downstairs = { product: product.id, location: 'Downstairs' }
  checkResult('added', 'Added')
  replay(p.state, { ...remote, ...downstairs, type: 'scan', id: 'other', quantity: 1 })
  checkResult('reached', 'Expected count reached')
  replay(p.state, { ...remote, type: 'edit', id: 'edit', target: 'other', previous: 1, quantity: 2 })
  checkResult('over', '1 over expected')
  replay(p.state, { ...remote, ...downstairs, type: 'correct', id: 'correction', previous: 2, quantity: 0 })
  checkResult('added', 'Added')
})

it('changes only the last addition from 1 to 36, then undoes that full addition and leaves other staff counts intact', async () => {
  const p = props()
  replay(p.state, {
    type: 'scan',
    at: 0,
    id: 'their-scan',
    device: 'tablet',
    by: 'AB',
    product: '0007',
    location: 'Downstairs',
    quantity: 4,
  })
  render(<Scanner {...p} />)
  const undo = () => screen.getByRole('button', { name: /Undo Last Scan/ }) as HTMLButtonElement
  expect(undo().disabled).toBe(true)
  scan('0123')
  await waitFor(() => expect(undo().disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: 'Change Quantity' }))
  const amount = screen.getByRole('textbox', { name: /New quantity/ })
  fireEvent.change(amount, { target: { value: '36' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save quantity' }))
  await waitFor(() => expect(undo().disabled).toBe(false))
  expect(p.state.totals['0007']).toBe(40)
  expect(p.state.counts['0007'].Upstairs).toBe(36)
  expect(undo().textContent).toContain('+36')
  fireEvent.click(undo())
  await screen.findByText(/Undid \+36/)
  expect(p.state.totals['0007']).toBe(4)
  expect(undo().disabled).toBe(true)
  expect(document.activeElement).toBe(field())
})

it('always disambiguates shared codes and learns only after choosing a match for an unknown code', async () => {
  const p = props()
  render(<Scanner {...p} />)
  scan('shared')
  expect(screen.getByText('Shared code')).toBeTruthy()
  expect(p.submit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /AZ-2/ }))
  await waitFor(() => expect(p.state.totals['8']).toBe(1))
  expect(p.state.aliases.shared).toBeUndefined()
  scan('unfamiliar')
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(p.submit).toHaveBeenCalledTimes(1)
  scan('unfamiliar')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Azul AZ-1' } })
  fireEvent.click(screen.getByRole('button', { name: /Link & add/ }))
  await waitFor(() => expect(p.state.aliases.unfamiliar).toEqual(['0007']))
  scan('0007')
  scan('unfamiliar')
  expect(await screen.findByText('1 over expected')).toBeTruthy()
  expect(p.state.totals['0007']).toBe(3)
})

it('guards Hidey Hole in both directions, including manual entry, and prevents stale edits after changing locations', async () => {
  const p = props()
  const view = render(<Scanner {...p} />)
  scan('hh')
  expect(screen.getByText(/Switch to Hidey Hole/)).toBeTruthy()
  expect(p.submit).not.toHaveBeenCalled()
  view.rerender(<Scanner {...p} location="Hidey Hole" />)
  scan('0123')
  expect(screen.getByText(/outside Hidey Hole/)).toBeTruthy()
  expect(p.submit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Azul' } })
  expect((screen.getByRole('button', { name: /AZ-1/ }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: /AZ-3/ }))
  await waitFor(() => expect(p.state.totals['9']).toBe(1))
  expect(p.state.totals['0007']).toBeUndefined()
  view.rerender(<Scanner {...p} />)
  expect((screen.getByRole('button', { name: /Undo Last Scan/ }) as HTMLButtonElement).disabled).toBe(true)
})

it.each([
  { change: 'removal', locations: ['Upstairs', 'Downstairs'] },
  { change: 'rename', locations: ['Upstairs', 'Downstairs', 'Vault'] },
])('allows offline Hidey Hole scans and manual counts after location $change', async ({ locations }) => {
  const p = props(locations)
  const last = locations[locations.length - 1]
  const view = render(<Scanner {...p} online={false} />)
  scan('hh')
  await waitFor(() => expect(p.state.totals['9']).toBe(1))
  view.rerender(<Scanner {...p} online={false} location={last} />)
  scan('0123')
  await waitFor(() => expect(p.state.totals['0007']).toBe(1))
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Azul' } })
  fireEvent.click(screen.getByRole('button', { name: /AZ-3/ }))
  await waitFor(() => expect(p.state.totals['9']).toBe(2))
  expect(p.state.counts['9']).toEqual({ Upstairs: 1, [last]: 1 })
  expect(p.state.counts['0007']).toEqual({ [last]: 1 })
  const restored = createInventory(products)
  p.state.events.forEach((event) => replay(restored, event))
  expect(restored).toEqual(p.state)
})

it('keeps the first character after toolbar use and rechecks a newly learned code before associating it', async () => {
  const p = props()
  const view = render(
    <>
      <button>Toolbar</button>
      <Scanner {...p} />
    </>,
  )
  const toolbar = screen.getByRole('button', { name: 'Toolbar' })
  toolbar.focus()
  fireEvent.keyDown(toolbar, { key: '0' })
  expect(document.activeElement).toBe(field())
  expect((field() as HTMLInputElement).value).toBe('0')
  scan('0001234')
  expect(screen.getByText('Unknown code')).toBeTruthy()
  p.state.aliases = { '0001234': ['8'] }
  view.rerender(
    <>
      <button>Toolbar</button>
      <Scanner {...p} />
    </>,
  )
  expect(screen.getByText('New match')).toBeTruthy()
  expect(screen.queryByRole('searchbox')).toBeNull()
  expect(p.submit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /AZ-2/ }))
  await waitFor(() => expect(p.state.totals['8']).toBe(1))
  expect(p.submit.mock.calls[0][0]).not.toHaveProperty('learn')
})

it('tests scanner input without changing counts and saves six independent sound settings plus the device timing window', () => {
  const p = props()
  render(<Settings {...p} />)
  const test = screen.getByRole('textbox', { name: 'Test scanner code' })
  fireEvent.change(test, { target: { value: ' 0123 ' } })
  fireEvent.keyDown(test, { key: 'Tab' })
  const status = within(screen.getByRole('status'))
  expect(status.getByText('Tab')).toBeTruthy()
  expect(status.getByText('Azul')).toBeTruthy()
  expect(status.getByText('" 0123 "', { normalizer: (text) => text })).toBeTruthy()
  expect(p.submit).not.toHaveBeenCalled()
  expect(screen.getAllByRole('slider')).toHaveLength(7)
  expect(screen.getAllByRole('button', { name: /Preview/ })).toHaveLength(6)
  fireEvent.change(screen.getByRole('slider', { name: /Master volume/ }), { target: { value: '45' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'Item added' }))
  fireEvent.change(screen.getByRole('slider', { name: 'Item added volume' }), { target: { value: '20' } })
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '0' } })
  const prefs = scannerPreferences()
  expect(prefs.masterVolume).toBe(45)
  expect(prefs.sounds.added).toEqual({ enabled: false, volume: 20 })
  expect(prefs.duplicateMs).toBe(0)
  expect(prefs.sounds.reached.enabled).toBe(true)
})

it('restores safe defaults for invalid preferences and tolerates audio being blocked', () => {
  const prefs = scannerPreferences()
  prefs.duplicateMs = -1
  prefs.sounds.offline.volume = 999
  saveScannerPreferences(prefs)
  expect(scannerPreferences().duplicateMs).toBe(50)
  expect(scannerPreferences().sounds.offline.volume).toBe(90)
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        throw Error('Blocked')
      }
    },
  )
  expect(() => playCue(prefs, 'over')).not.toThrow()
})
