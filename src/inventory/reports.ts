import Papa from 'papaparse'
import type { CountRow, InventoryState } from './types'

type Movement = { expected: number; counted: number; added: number; removed: number; gross: number; net: number }

function movement(): Movement {
  return { expected: 0, counted: 0, added: 0, removed: 0, gross: 0, net: 0 }
}

function accumulate(value: Movement, expected: number, total: number, unit: number) {
  value.expected += expected * unit
  value.counted += total * unit
  const delta = (total - expected) * unit
  value.added += Math.max(0, delta)
  value.removed += Math.max(0, -delta)
  value.gross += Math.abs(delta)
  value.net += delta
}

export function summarize(rows: CountRow[]) {
  const summary = {
    ...movement(),
    retail: movement(),
    cost: movement(),
    positive: 0,
    seen: 0,
    matches: 0,
    missing: 0,
    negative: 0,
    unexpected: 0,
    open: 0,
    zeroCost: 0,
    zeroPrice: 0,
    shortages: 0,
    excess: 0,
  }
  for (const { product: p, total, approved } of rows) {
    accumulate(summary, p.expected, total, 1)
    accumulate(summary.retail, p.expected, total, p.price)
    accumulate(summary.cost, p.expected, total, p.cost)
    if (p.expected > 0) summary.positive++
    if (total > 0) summary.seen++
    if (p.expected === total) summary.matches++
    else {
      if (!approved) summary.open++
      if (p.expected < 0) summary.negative++
      else if (p.expected === 0) summary.unexpected++
      else if (total === 0) summary.missing++
      else if (total < p.expected) summary.shortages++
      else summary.excess++
    }
    if (!p.cost) summary.zeroCost++
    if (!p.price) summary.zeroPrice++
  }
  // Preserve fractional unit prices through multiplication. Round only report totals.
  for (const values of [summary.retail, summary.cost]) {
    for (const key of Object.keys(values) as (keyof Movement)[]) {
      values[key] = Math.round(values[key] * 100) / 100
    }
  }
  return summary
}

export type Summary = ReturnType<typeof summarize>
export type ReportKind = 'csv' | 'xlsx' | 'pdf'

export const changes = [
  ['expected', 'Starting stock'],
  ['counted', 'Physical count'],
  ['added', 'Increases'],
  ['removed', 'Decreases'],
  ['gross', 'Gross change'],
  ['net', 'Net change'],
] as const

export const centralTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago',
  dateStyle: 'medium',
  timeStyle: 'medium',
})

export function snapshotCsv(rows: CountRow[], state: InventoryState, practice: boolean) {
  if (state.stage !== 'Completed') throw new Error('Complete and lock the inventory before exporting stock.')
  if (!rows.length || rows.length !== state.products.size)
    throw new Error('The stock export must include every ProductID.')
  // Never turn a filtered view, stale counts or repeated IDs into a partial Grindless update.
  const ids = new Set<string>()
  const data = rows.map(({ product, total }) => {
    const p = state.products.get(product.id)
    if (!p || !/^\d+$/.test(p.id) || ids.has(p.id)) throw new Error('A ProductID is invalid, repeated or missing.')
    ids.add(p.id)
    if (
      !Number.isSafeInteger(total) ||
      total < 0 ||
      total !== (state.totals[p.id] ?? 0) ||
      (p.expected !== total && !state.approved.has(p.id))
    ) {
      throw new Error('Check the locked count for ProductID ' + p.id + '.')
    }
    const category = p.category.split(' >> ').join(' ->')
    return [practice ? 'PRACTICE-' + p.id : p.id, category, p.name, total]
  })
  const fields = practice
    ? ['PRACTICE ONLY - DO NOT UPLOAD', 'Sample category', 'Sample product', 'Sample count']
    : ['ProductID', 'Category', 'Product Name', 'Stock']
  return Papa.unparse({ fields, data }, { newline: '\r\n', escapeFormulae: true })
}

export async function downloadReport(kind: ReportKind, rows: CountRow[], state: InventoryState, practice: boolean) {
  const now = new Date()
  const date = now.toISOString().replace(/[:.]/g, '-')
  const label = kind === 'csv' && !practice ? 'Grindless' : state.stage.replaceAll(' ', '-')
  const name = (practice ? 'PRACTICE-' : '') + 'Inventory-' + label + '-' + date + '.' + kind
  let blob: Blob
  if (kind === 'csv') {
    blob = new Blob([snapshotCsv(rows, state, practice)], { type: 'text/csv;charset=utf-8' })
  } else if (kind === 'xlsx') {
    // Live updates can arrive while the spreadsheet library is loading.
    const snapshot = {
      ...state,
      events: state.events.slice(),
      quantities: { ...state.quantities },
      scans: { ...state.scans },
    }
    const { inventoryWorkbook } = await import('./inventoryWorkbook')
    const workbook = inventoryWorkbook(rows, snapshot, practice, now)
    const buffer = await workbook.xlsx.writeBuffer()
    blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  } else {
    const { inventoryPdf } = await import('./inventoryPdf')
    blob = inventoryPdf(rows, state, practice, now).output('blob')
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
