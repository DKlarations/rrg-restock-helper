import { resolveCatalog, upgradeCatalog } from './catalog'
import type { CatalogDraft, InventoryCandidate, OrphanDecision, Resolution } from './catalog'

type Source = NonNullable<Resolution['source']>
type QuantityBatch = { source: Source; rows: number[] }
export type Draft = {
  data: CatalogDraft
  sources: string[]
  pairs: Record<number, Resolution>
  singles: Record<string, OrphanDecision>
  undo?: QuantityBatch | { ids: string[]; previous?: QuantityBatch }
}

// Run once for a new import or an older saved comparison. A cleared suggestion
// in an upgraded draft must stay cleared when the manager returns.
export function prepareDraft(draft: Draft): Draft {
  const pairs = { ...draft.pairs }
  const data = upgradeCatalog(draft.data, Object.values(pairs), Object.values(draft.singles))
  for (const item of data.inventory) {
    if (item.suggestedId && !pairs[item.row]) pairs[item.row] = { row: item.row, id: item.suggestedId }
  }
  return { ...draft, data, pairs }
}

export function differentDates(names: string[]) {
  const [inventory, reorder] = names.map(
    (name) => name.match(/(?:InventoryReport|ReorderList)[ _-]?(\d{4}-\d{4})(?!\d)/i)?.[1],
  )
  return !!inventory && !!reorder && inventory !== reorder
}

export function inspectCatalog(data: CatalogDraft) {
  const byId = new Map(data.reorder.map((p) => [p.id, p]))
  const usedNames = new Set([...data.products, ...data.inventory].map((item) => item.name))
  const unique = new Set<string>()
  for (const p of data.reorder) {
    if (unique.has(p.name)) usedNames.add(p.name)
    unique.add(p.name)
  }
  const onlyReorder = new Set(data.reorder.filter((p) => !usedNames.has(p.name)).map((p) => p.id))
  const size = data.products.length + Math.max(data.inventory.length, data.reorder.length)
  const differences = size - data.products.length + (data.matchSummary?.moved ?? 0)
  // A warning only. A partial export can look like thousands of missing items.
  return { byId, onlyReorder, manyDifferences: differences >= 20 && differences >= size * 0.1 }
}

export function reviewDraft(draft: Draft, catalog = inspectCatalog(draft.data)) {
  const { data, pairs, singles } = draft
  const { byId, onlyReorder } = catalog
  const taken = new Set(Object.values(pairs).map((p) => p.id))
  const open = data.reorder.filter((p) => !taken.has(p.id))
  const quantities: InventoryCandidate[] = []
  const manual: InventoryCandidate[] = []
  let changed = 0
  let balance = 0
  let stock = 0
  for (const item of data.inventory) {
    const pair = pairs[item.row]
    if (pair?.id === null) continue
    const p = pair && byId.get(pair.id)
    if (!p) manual.push(item)
    else if (p.expected !== item.expected && !pair.source) {
      // A manually chosen link never inherits a bulk quantity decision.
      if (item.suggestedId === p.id) {
        quantities.push(item)
        if (item.category !== p.category) changed++
        balance += item.expected
        stock += p.expected
      } else manual.push(item)
    }
  }
  const pendingIds = open.filter((p) => !singles[p.id])
  const include = manual.length || quantities.length ? [] : pendingIds.filter((p) => onlyReorder.has(p.id))
  const excludedRows = Object.values(pairs).filter((p) => p.id === null).length
  const excludedIds = open.filter((p) => singles[p.id]?.action === 'exclude').length
  return {
    byId,
    taken,
    open,
    quantities,
    manual,
    pendingIds,
    include,
    excludedRows,
    excludedIds,
    changed,
    balance,
    stock,
    remaining: quantities.length + manual.length + pendingIds.length,
    included: data.products.length + data.reorder.length - excludedIds,
  }
}

export type Review = ReturnType<typeof reviewDraft>

export function applyBulk(draft: Draft, action: Source | 'include'): Draft {
  const { quantities, include } = reviewDraft(draft)
  if (action === 'include') {
    if (!include.length) return draft
    const singles = { ...draft.singles }
    for (const { id } of include) singles[id] = { id, action }
    const previous = draft.undo && 'rows' in draft.undo ? draft.undo : undefined
    return { ...draft, singles, undo: { ids: include.map((p) => p.id), previous } }
  }
  if (!quantities.length) return draft
  const pairs = { ...draft.pairs }
  for (const { row } of quantities) pairs[row] = { ...pairs[row], source: action }
  return { ...draft, pairs, undo: { source: action, rows: quantities.map((item) => item.row) } }
}

export function undoBulk(draft: Draft): Draft {
  const { undo } = draft
  if (!undo) return draft
  if ('ids' in undo) {
    const singles = { ...draft.singles }
    for (const id of undo.ids) delete singles[id]
    return { ...draft, singles, undo: undo.previous }
  }
  const pairs = { ...draft.pairs }
  for (const row of undo.rows) pairs[row] = { row, id: pairs[row].id }
  return { ...draft, pairs, undo: undefined }
}

export function reviewedProducts(draft: Draft) {
  return resolveCatalog(draft.data, Object.values(draft.pairs), Object.values(draft.singles))
}
