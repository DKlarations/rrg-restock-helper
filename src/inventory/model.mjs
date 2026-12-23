// This reducer also runs on the server. The append-only log is authoritative.
// Only accepted events may go through replay without validation.
export const stages = ['Setup', 'Counting', 'Reconciliation', 'Final Review', 'Completed']
const dict = () => Object.create(null)
export function createInventory(products) {
  return {
    products: new Map(products.map((p) => [p.id, p])),
    stage: stages[0],
    locations: ['Upstairs', 'Downstairs', 'Hidey Hole'],
    counts: dict(),
    totals: dict(),
    aliases: dict(),
    quantities: dict(),
    scans: dict(),
    approved: new Set(),
    devices: dict(),
    areas: dict(),
    events: [],
  }
}
const check = (condition, message) => {
  if (!condition) throw new Error(message)
}
const quantity = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 999999
const label = (s, max = 64) =>
  typeof s === 'string' &&
  s.length > 0 &&
  s.length <= max &&
  s === s.trim() &&
  !/\p{Cc}/u.test(s) &&
  !Object.hasOwn(Object.prototype, s)
export const missing = (p, n) => p.expected > 0 && n === 0
export const hideyHoleLocation = (locations) => locations.find((name) => name.toLowerCase() === 'hidey hole')
export function countingLocations(locations, product) {
  const separate = hideyHoleLocation(locations)
  if (!separate) return locations
  return product.hh ? [separate] : locations.filter((name) => name !== separate)
}
export function blockers(s) {
  const open = Object.values(s.devices).filter((d) => d.status === 'active').length
  let discrepancies = 0,
    zeroes = 0
  for (const p of s.products.values()) {
    const count = s.totals[p.id] ?? 0
    if (count !== p.expected && !s.approved.has(p.id)) {
      discrepancies++
      if (missing(p, count)) zeroes++
    }
  }
  return { open, discrepancies, zeroes }
}
export function validateEvent(s, e, manager) {
  const active = s.devices[e.device]?.status === 'active'
  check(s.devices[e.device]?.status !== 'retired', 'This device was retired. Contact a manager.')
  check(s.stage !== 'Completed', 'The inventory is locked.')
  const counting = s.stage === 'Counting'
  const reviewing = s.stage === 'Reconciliation'
  const p = s.products.get(e.product)
  const loc = e.location
  const requireLocation = () => {
    check(p && s.locations.includes(loc), 'Choose a valid product and location.')
    check(countingLocations(s.locations, p).includes(loc), 'Switch to the correct location for this product.')
  }
  if (!['scan', 'edit', 'area', 'join', 'finish'].includes(e.type)) check(manager, 'Management access required.')
  switch (e.type) {
    case 'stage': {
      const move = stages.indexOf(e.stage) - stages.indexOf(s.stage)
      check(stages.includes(e.stage) && Math.abs(move) === 1, 'Choose an adjacent stage.')
      if (e.stage === 'Counting') check(s.products.size > 0, 'Resolve and save the import before counting.')
      if (counting) check(!blockers(s).open, 'All devices must finish syncing or be retired first.')
      if (move === 1 && (e.stage === 'Final Review' || e.stage === 'Completed')) {
        const b = blockers(s)
        check(
          !b.open && !b.discrepancies && s.products.size,
          'Resolve every discrepancy and finish syncing all devices.',
        )
      }
      break
    }
    case 'locations': {
      check(
        s.stage === 'Setup' &&
          Array.isArray(e.locations) &&
          e.locations.length > 0 &&
          e.locations.length <= 30 &&
          e.locations.every((l) => label(l, 40)) &&
          new Set(e.locations.map((l) => l.toLowerCase())).size === e.locations.length,
        'Use 1 to 30 distinct location names during setup.',
      )
      const separate = hideyHoleLocation(e.locations)
      check(!separate || e.locations.length > 1, 'Keep a location for products outside Hidey Hole.')
      check(
        !s.events.some((x) => 'location' in x && !e.locations.includes(x.location)),
        'Keep locations with count history.',
      )
      // Reintroducing a dedicated location must not hide earlier counts from corrections.
      check(
        !separate || !s.events.some((x) => 'location' in x && s.products.get(x.product).hh !== (x.location === separate)),
        'Hidey Hole products have already been counted elsewhere. Keep the current locations for this count.',
      )
      break
    }
    case 'join':
      check(counting && !active, 'Start counting on an available device.')
      break
    case 'finish':
      check(counting && active && s.devices[e.device].by === e.by, 'This device has already finished.')
      break
    case 'retire':
      check(
        counting && s.devices[e.target]?.status === 'active' && label(e.note, 500),
        'Identify the missing device and record what was recounted.',
      )
      break
    case 'area': {
      check(
        counting && active && label(e.name) && ['Available', 'Claimed', 'Complete'].includes(e.status),
        'Check the area and status.',
      )
      const area = s.areas[e.name]
      check(
        manager || !area || area.status === 'Available' || area.by === e.by,
        'That area belongs to another employee.',
      )
      break
    }
    case 'scan':
      requireLocation()
      check(counting && active && s.devices[e.device].by === e.by, 'Start counting on this device first.')
      check(quantity(e.quantity) && e.quantity > 0, 'Enter a quantity from 1 to 999,999.')
      check((e.code === undefined && !e.learn) || label(e.code, 1024), 'Check the barcode.')
      check(!s.scans[e.id], 'This scan is already recorded.')
      break
    case 'edit': {
      const scan = s.scans[e.target]
      check(counting && scan && (manager || (active && scan.by === e.by)), 'Only your own scans may be changed.')
      check(s.quantities[e.target] === e.previous, 'The quantity changed. Review the current count.')
      check(
        quantity(e.quantity) && s.counts[scan.product][scan.location] + e.quantity - e.previous >= 0,
        'Invalid quantity for this correction.',
      )
      break
    }
    case 'correct':
      requireLocation()
      check(counting || reviewing, 'Reopen reconciliation before correcting quantities.')
      check(
        quantity(e.quantity) && (s.counts[e.product]?.[loc] ?? 0) === e.previous,
        'Review the current count and enter a valid quantity.',
      )
      break
    case 'approve':
      check(
        reviewing && typeof e.zero === 'boolean' && Array.isArray(e.ids) && e.ids.length > 0 && e.ids.length <= 1000,
        'Approve up to 1,000 products per batch during reconciliation.',
      )
      for (const id of e.ids) {
        const item = s.products.get(id),
          total = s.totals[id] ?? 0
        check(
          item && total !== item.expected && missing(item, total) === e.zero,
          'Review the current selection. Missing products require separate zero confirmation.',
        )
      }
      break
    default:
      throw new Error('Unrecognized inventory action.')
  }
}

export function applyEvent(s, e, manager) {
  validateEvent(s, e, manager)
  replay(s, e)
}
export function replay(s, e) {
  function add(id, loc, delta) {
    const counts = (s.counts[id] ??= dict())
    counts[loc] = (counts[loc] ?? 0) + delta
    s.totals[id] = (s.totals[id] ?? 0) + delta
    s.approved.delete(id)
  }
  const device = s.devices[e.device]
  if (device) device.at = e.at
  switch (e.type) {
    case 'stage':
      s.stage = e.stage
      break
    case 'locations':
      s.locations = e.locations
      break
    case 'join':
      s.devices[e.device] = { by: e.by, at: e.at, status: 'active' }
      break
    case 'finish':
      device.status = 'finished'
      break
    case 'retire':
      s.devices[e.target].status = 'retired'
      break
    case 'area':
      s.areas[e.name] = { by: e.by, status: e.status }
      break
    case 'scan':
      s.scans[e.id] = e
      s.quantities[e.id] = e.quantity
      add(e.product, e.location, e.quantity)
      if (e.learn) {
        const ids = s.aliases[e.code] ?? []
        if (!ids.includes(e.product)) s.aliases = Object.assign(dict(), s.aliases, { [e.code]: [...ids, e.product] })
      }
      break
    case 'edit': {
      const scan = s.scans[e.target]
      add(scan.product, scan.location, e.quantity - s.quantities[e.target])
      s.quantities[e.target] = e.quantity
      break
    }
    case 'correct':
      add(e.product, e.location, e.quantity - e.previous)
      break
    case 'approve':
      for (const id of e.ids) s.approved.add(id)
      break
  }
  s.events.push(e)
}
