import { describe, expect, it } from 'vitest'
import { applyEvent, blockers, countingLocations, createInventory, replay } from './model.mjs'
import { countRows, historyOf, productivity } from './review'
import type { Action, InvEvent, Product } from './types'

const ordinary: Product = {
  id: '10',
  name: 'Same name',
  price: 12,
  cost: 5,
  category: 'Board Games',
  expected: 8,
  sku: '',
  reserved: 2,
  hh: false,
  codes: ['012'],
}
const fixture = (locations?: string[]) => {
  const products = [
    ordinary,
    { ...ordinary, id: '11', hh: true, expected: 0 },
    { ...ordinary, id: '12', expected: -2 },
  ]
  const s = createInventory(products)
  const send = (action: Action, by = 'DK') => {
    const e: InvEvent = { ...action, id: 'e' + s.events.length, device: 'd' + by, by, at: Date.now() }
    applyEvent(s, e, by === 'DK')
    return e.id
  }
  if (locations) send({ type: 'locations', locations })
  send({ type: 'stage', stage: 'Counting' })
  send({ type: 'join' }, 'DH')
  return { s, products, send }
}
const item = { type: 'scan', product: '10', quantity: 1, location: 'Upstairs' } as const

describe('inventory count rules', () => {
  it('combines employees by ProductID while quantity change, undo and corrections remain traceable', () => {
    const { s, send, products } = fixture()
    const first = send(item, 'DH')
    send({ type: 'join' }, 'KM')
    send({ ...item, quantity: 4, location: 'Downstairs' }, 'KM')
    send({ type: 'edit', target: first, quantity: 36, previous: 1 }, 'DH')
    expect(s.totals['10']).toBe(40)
    expect(productivity(s).get('DH')?.units).toBe(36)
    expect(() => send({ type: 'edit', target: first, quantity: 3, previous: 1 }, 'DH')).toThrow()
    send({ type: 'edit', target: first, quantity: 0, previous: 36 }, 'DH')
    send({ type: 'correct', product: '10', quantity: 4, previous: 0, location: 'Upstairs' })
    expect(countRows(s)[0]).toMatchObject({ total: 8, status: 'Match', employees: ['DH', 'KM', 'DK'] })
    expect(historyOf(s, 'DH')).toHaveLength(3)
    const restored = createInventory(products)
    s.events.forEach((e) => replay(restored, e))
    expect(restored).toEqual(s)
  })
  it('isolates Hidey Hole, keeps learned aliases and rejects unsafe location changes', () => {
    const { s, send } = fixture()
    expect(() => send({ ...item, product: '11' }, 'DH')).toThrow()
    expect(() => send({ ...item, location: 'Hidey Hole' }, 'DH')).toThrow()
    const correction = { type: 'correct', previous: 0, quantity: 1 } as const
    expect(() => send({ ...correction, product: '11', location: 'Upstairs' })).toThrow(/correct location/)
    expect(() => send({ ...correction, product: '10', location: 'Hidey Hole' })).toThrow(/correct location/)
    send({ ...item, product: '11', location: 'Hidey Hole', code: 'QR-2', learn: true }, 'DH')
    expect(s.aliases['QR-2']).toEqual(['11'])
    expect(countRows(s)[1].status).toBe('Unexpected')
    send({ type: 'finish' }, 'DH')
    send({ type: 'stage', stage: 'Setup' })
    expect(() => send({ type: 'locations', locations: ['Back', 'Front'] })).toThrow()
    send({ type: 'locations', locations: ['Hidey Hole', 'Front'] })
    expect(s.totals['11']).toBe(1)
  })
  it('recognizes a dedicated location regardless of case and requires an ordinary location', () => {
    expect(() => fixture(['HIDEY HOLE'])).toThrow(/outside Hidey Hole/)
    const { s, send, products } = fixture(['Upstairs', 'Hidey hole'])
    expect(countingLocations(s.locations, products[0])).toEqual(['Upstairs'])
    expect(countingLocations(s.locations, products[1])).toEqual(['Hidey hole'])
    expect(() => send({ ...item, product: '11' }, 'DH')).toThrow(/correct location/)
    expect(() => send({ ...item, location: 'Hidey hole' }, 'DH')).toThrow(/correct location/)
    send({ ...item, product: '11', location: 'Hidey hole' }, 'DH')
    expect(s.totals['11']).toBe(1)
  })
  it.each([
    { change: 'removal', locations: ['Upstairs', 'Downstairs'] },
    { change: 'rename', locations: ['Upstairs', 'Downstairs', 'Back room'] },
  ])('replays mixed stock, edits and corrections after Hidey Hole $change', ({ locations }) => {
    const { s, send, products } = fixture(locations)
    const last = locations[locations.length - 1]
    expect(countingLocations(s.locations, products[0])).toEqual(locations)
    expect(countingLocations(s.locations, products[1])).toEqual(locations)
    expect(() => send({ ...item, product: '11', location: 'Hidey Hole' }, 'DH')).toThrow(/valid product and location/)
    send(item, 'DH')
    const scan = send({ ...item, product: '11' }, 'DH')
    send({ type: 'edit', target: scan, previous: 1, quantity: 2 }, 'DH')
    send({ ...item, product: '11', quantity: 3, location: last }, 'DH')
    send({ type: 'finish' }, 'DH')
    send({ type: 'stage', stage: 'Reconciliation' })
    send({ type: 'correct', product: '11', previous: 3, quantity: 5, location: last })
    const restored = createInventory(products)
    s.events.forEach((e) => replay(restored, e))
    expect(restored).toEqual(s)
    expect(restored.totals['10']).toBe(1)
    expect(countRows(restored)[1]).toMatchObject({
      total: 7,
      counts: { Upstairs: 2, [last]: 5 },
      status: 'Unexpected',
    })
  })
  it.each([0, 4])('protects shared Hidey Hole history after a correction to %i', (quantity) => {
    const { s, send } = fixture(['Upstairs'])
    send({ ...item, product: '11' }, 'DH')
    send({ type: 'correct', product: '11', previous: 1, quantity, location: 'Upstairs' })
    send({ type: 'finish' }, 'DH')
    send({ type: 'stage', stage: 'Setup' })
    expect(() => send({ type: 'locations', locations: ['Front'] })).toThrow(/count history/)
    expect(() => send({ type: 'locations', locations: ['Upstairs', 'Hidey Hole'] })).toThrow(/counted elsewhere/)
    expect(s.locations).toEqual(['Upstairs'])
    send({ type: 'locations', locations: ['Upstairs', 'Front'] })
    expect(s.counts['11']).toEqual({ Upstairs: quantity })
  })
  it('requires a recount record before retiring a missing device and refuses late scans', () => {
    const { s, send } = fixture()
    expect(() => send({ type: 'retire', target: 'dDH', note: '' })).toThrow()
    expect(() => send({ type: 'retire', target: 'dDH', note: 'Complete' }, 'DH')).toThrow()
    expect(blockers(s).open).toBe(1)
    send({ type: 'retire', target: 'dDH', note: 'KM checked shelf 2. Entered both products manually.' })
    expect(blockers(s).open).toBe(0)
    expect(() => send(item, 'DH')).toThrow(/retired/)
    expect(() => send({ type: 'join' }, 'DH')).toThrow(/retired/)
  })
  it('keeps areas optional and prevents accidental takeover', () => {
    const { s, send } = fixture()
    send({ type: 'join' }, 'KM')
    send({ type: 'area', name: 'Shelf 1', status: 'Claimed' }, 'KM')
    expect(() => send({ type: 'area', name: 'Shelf 1', status: 'Claimed' }, 'DH')).toThrow()
    send({ type: 'area', name: 'Shelf 1', status: 'Complete' }, 'KM')
    expect(s.areas['Shelf 1'].status).toBe('Complete')
  })
  it('treats zero/zero as matched and separates missing from negative stock, invalidating changed approvals', () => {
    const { s, send } = fixture()
    send({ type: 'finish' }, 'DH')
    send({ type: 'stage', stage: 'Reconciliation' })
    expect(blockers(s)).toEqual({ discrepancies: 2, zeroes: 1, open: 0 })
    expect(() => send({ type: 'approve', ids: ['10', '12'], zero: false })).toThrow()
    expect(s.approved.size).toBe(0)
    send({ type: 'approve', ids: ['10'], zero: true })
    send({ type: 'approve', ids: ['12'], zero: false })
    send({ type: 'correct', product: '12', previous: 0, quantity: 3, location: 'Downstairs' })
    expect(s.approved.has('12')).toBe(false)
    expect(countRows(s)[2]).toMatchObject({ status: 'Previously negative', difference: 5 })
    expect(() => send({ type: 'stage', stage: 'Final Review' })).toThrow()
    send({ type: 'approve', ids: ['12'], zero: false })
    send({ type: 'stage', stage: 'Final Review' })
    send({ type: 'stage', stage: 'Completed' })
    expect(() => send({ type: 'stage', stage: 'Final Review' })).toThrow(/locked/)
  })
})
