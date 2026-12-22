import type { CountRow, InventoryState, InvEvent, Scan } from './types'

export const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format
export const localTime = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  timeZone: 'America/Chicago',
}).format
const day = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone: 'America/Chicago' }).format

export function countRows(state: InventoryState): CountRow[] {
  const people = new Map<string, Set<string>>()
  for (const event of state.events) {
    const id = event.type === 'edit' ? state.scans[event.target].product : 'product' in event ? event.product : null
    if (!id) continue
    if (!people.has(id)) people.set(id, new Set())
    people.get(id)!.add(event.by)
  }
  return [...state.products.values()].map((product) => {
    const id = product.id,
      total = state.totals[id] ?? 0,
      difference = total - product.expected
    const status = !difference
      ? 'Match'
      : product.expected < 0
        ? 'Previously negative'
        : product.expected === 0
          ? 'Unexpected'
          : total === 0
            ? 'Missing'
            : difference < 0
              ? 'Shortage'
              : 'Excess'
    return {
      product,
      total,
      difference,
      status,
      counts: { ...state.counts[id] },
      approved: state.approved.has(id),
      employees: [...(people.get(id) ?? [])],
    }
  })
}
export function historyOf(state: InventoryState, by?: string, product?: string) {
  return state.events
    .flatMap<{ event: InvEvent; scan?: Scan; id: string; quantity: number; location: string; description: string }>(
      (event) => {
        if (by && event.by !== by) return []
        const scan = event.type === 'edit' ? state.scans[event.target] : event.type === 'scan' ? event : undefined
        if (!scan && event.type !== 'correct') return []
        const source = event.type === 'correct' ? event : scan!
        if (product && source.product !== product) return []
        const quantity = 'quantity' in event ? event.quantity : 0
        const description =
          event.type === 'scan'
            ? 'Scan'
            : event.type === 'correct'
              ? 'Location correction'
              : quantity
                ? 'Edit'
                : 'Undo'
        return [{ event, scan, id: source.product, location: source.location, quantity, description }]
      },
    )
    .reverse()
}
type StaffStats = { units: number; unique: Map<string, number>; today: number; last: number; location: string }
// An interleaved sync starts a new log, so its running statistics rebuild too.
// Appending a scan should not reformat an entire store's timestamps.
const totalsByLog = new WeakMap<InvEvent[], { stats: Map<string, StaffStats>; cursor: number; date: string }>()
export function productivity(state: InventoryState) {
  const date = day(Date.now())
  let data = totalsByLog.get(state.events)
  if (!data || date !== data.date) {
    data = { stats: new Map(), cursor: 0, date }
    totalsByLog.set(state.events, data)
  }
  for (; data.cursor < state.events.length; data.cursor++) {
    const event = state.events[data.cursor]
    if (event.type !== 'scan' && event.type !== 'edit') continue
    const source = event.type === 'scan' ? event : state.scans[event.target]
    const entry = data.stats.get(source.by) ?? {
      units: 0,
      unique: new Map<string, number>(),
      today: 0,
      last: 0,
      location: '',
    }
    const delta = event.quantity - (event.type === 'edit' ? (event.previous ?? 0) : 0)
    entry.units += delta
    const net = (entry.unique.get(source.product) ?? 0) + delta
    if (net > 0) entry.unique.set(source.product, net)
    else entry.unique.delete(source.product)
    if (day(source.at) === date) entry.today += delta
    if (event.type === 'scan') {
      entry.last = source.at
      entry.location = source.location
    }
    data.stats.set(source.by, entry)
  }
  return data.stats
}
