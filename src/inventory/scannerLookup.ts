import { codeIndex, literal } from './catalog'
import { countingLocations } from './model.mjs'
import type { InventoryState, Product, Scan } from './types'

export function scannerIndex(products: Product[], aliases: InventoryState['aliases']) {
  const index = codeIndex(products)
  const byId = new Map(products.map((p) => [p.id, p]))
  for (const [raw, ids] of Object.entries(aliases)) {
    const code = literal(raw)
    const matches = [...(index.get(code) ?? [])]
    for (const id of ids) {
      const product = byId.get(id)
      if (product && !matches.some((p) => p.id === id)) matches.push(product)
    }
    if (matches.length) index.set(code, matches)
  }
  return index
}

export function recentScans(state: InventoryState, initials: string, device: string) {
  const scans: Scan[] = []
  for (let i = state.events.length - 1; i >= 0 && scans.length < 5; i--) {
    const event = state.events[i]
    if (event.type === 'scan' && event.device === device && event.by === initials && state.quantities[event.id] > 0) {
      scans.push(event)
    }
  }
  return scans
}

export function locationWarning(product: Product, location: string, locations: string[]) {
  if (!locations.includes(location)) return 'Choose a location before counting.'
  const valid = countingLocations(locations, product)
  if (valid.includes(location)) return ''
  return product.hh
    ? 'Switch to ' + valid[0] + ' to count this item.'
    : 'Choose a location outside ' + location + ' to count this item.'
}

export function countCue(total: number, expected: number) {
  return total > expected ? 'over' : total === expected ? 'reached' : 'added'
}
