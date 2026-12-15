import type { RepeatReportContext } from '../RepeatRestockPanel'
import type { ChecklistResult, ChecklistRow, ChecklistRun } from './checklistTypes'
import {
  checklistStockResolver, formatQuantity, normalizeName, splitReportIntoParts,
  type DisplayReport, type ReportGroup, type ReportSettings, type RestockItem,
} from './restock'

type Carry = {
  item: RestockItem
  units: number
  age: number
  unchecked: boolean
  uncheckedUnits: number
  notes: Set<string>
  details: Set<string>
}

const storeTime = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Chicago',
})

export function formatChecklistTimestamp(timestamp: string): string {
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime()) ? 'Time unavailable' : storeTime.format(date)
}

export function canBulkFind(row: ChecklistRow, result?: ChecklistResult): boolean {
  return row.section !== 'verify' && !result?.status && result?.count == null
}

export function canBulkConfirmOut(row: ChecklistRow, result?: ChecklistResult): boolean {
  return row.section === 'verify' && !result?.status && result?.count == null && !result?.autoUnchecked
}

function markedByBatch(run: ChecklistRun, row: ChecklistRow, part: number, batch: string): boolean {
  const result = run.results[row.id]
  return (row.part ?? 1) === part && row.section !== 'verify' &&
    result?.status === 'found' && result.bulkFoundId === batch && result.count === row.qtyToPull
}

export function canUndoBulkFound(run: ChecklistRun, part: number): boolean {
  const batch = run.lastBulkFound?.[part]
  return !run.closed && !run.consumed && !!batch && run.rows.some(row => markedByBatch(run, row, part, batch))
}

export function markChecklistPullsFound(run: ChecklistRun, part: number, ids: ReadonlySet<string>, batch: string): ChecklistRun {
  if (run.closed || run.consumed || run.lastBulkFound?.[part] === batch) return run
  const eligible = run.rows.filter(row => (row.part ?? 1) === part && ids.has(row.id) && canBulkFind(row, run.results[row.id]))
  if (!eligible.length) return run
  const results = { ...run.results }
  for (const row of eligible) {
    const original = results[row.id]
    results[row.id] = { ...original, note: original?.note ?? '', status: 'found', count: row.qtyToPull, bulkFoundId: batch }
  }
  return { ...run, results, lastBulkFound: { ...run.lastBulkFound, [part]: batch } }
}

function restoreBulkRows(run: ChecklistRun, matches: (row: ChecklistRow) => boolean, marker: 'bulkFoundId' | 'bulkConfirmedOutId') {
  const results = { ...run.results }
  for (const row of run.rows) {
    if (!matches(row)) continue
    const restored = { ...results[row.id], status: '' as const, count: null }
    delete restored[marker]
    if (restored.note || restored.reason || restored.autoUnchecked) results[row.id] = restored
    else delete results[row.id]
  }
  return results
}

export function undoChecklistPullsFound(run: ChecklistRun, part: number, batch: string): ChecklistRun {
  if (run.closed || run.consumed || run.lastBulkFound?.[part] !== batch) return run
  const results = restoreBulkRows(run, row => markedByBatch(run, row, part, batch), 'bulkFoundId')
  const lastBulkFound = { ...run.lastBulkFound }
  delete lastBulkFound[part]
  return { ...run, results, lastBulkFound }
}

export function markChecklistVerifyOut(run: ChecklistRun, ids: ReadonlySet<string>, batch: string): ChecklistRun {
  if (run.closed || run.consumed || run.lastBulkConfirmedOut === batch) return run
  const eligible = run.rows.filter(row => ids.has(row.id) && canBulkConfirmOut(row, run.results[row.id]))
  if (!eligible.length) return run
  const results = { ...run.results }
  for (const row of eligible) {
    const original = results[row.id]
    results[row.id] = { ...original, status: 'out', count: 0, note: original?.note ?? '', bulkConfirmedOutId: batch }
  }
  return { ...run, results, lastBulkConfirmedOut: batch }
}

function confirmedOutByBatch(run: ChecklistRun, row: ChecklistRow, batch: string): boolean {
  const result = run.results[row.id]
  return row.section === 'verify' && result?.status === 'out' && result.count === 0 && result.bulkConfirmedOutId === batch
}

export function canUndoBulkConfirmedOut(run: ChecklistRun): boolean {
  const batch = run.lastBulkConfirmedOut
  return !run.closed && !run.consumed && !!batch && run.rows.some(row => confirmedOutByBatch(run, row, batch))
}

export function undoChecklistVerifyOut(run: ChecklistRun, batch: string): ChecklistRun {
  if (run.closed || run.consumed || run.lastBulkConfirmedOut !== batch) return run
  const results = restoreBulkRows(run, row => confirmedOutByBatch(run, row, batch), 'bulkConfirmedOutId')
  const restored = { ...run, results }
  delete restored.lastBulkConfirmedOut
  return restored
}

// Finishing an unfinished packet must preserve a partial count and its note.
function carriedResult(row: ChecklistRow, entry?: ChecklistResult): ChecklistResult {
  if (entry?.status) return entry
  const count = entry?.count ?? null
  const partial = row.section !== 'verify' && count !== null && count > 0 && count < row.qtyToPull
  return { ...entry, count, note: entry?.note ?? '', status: partial ? 'partial-check' : 'skip', autoUnchecked: true }
}

function addCarry(map: Map<string, Carry>, item: RestockItem, row: ChecklistRow, result: ChecklistResult) {
  const group = map.get(row.key) ?? {
    item, units: 0, age: 0, unchecked: false, uncheckedUnits: 0,
    notes: new Set<string>(), details: new Set<string>(),
  }
  const partial = result.status === 'partial-check'
  const remaining = partial ? Math.max(0, row.qtyToPull - (result.count ?? 0)) : row.qtyToPull
  const unchecked = result.status === 'skip' || !!result.autoUnchecked
  group.units += remaining
  group.age = Math.max(group.age, row.age + 1)
  group.unchecked ||= unchecked
  if (unchecked) group.uncheckedUnits += remaining
  if (partial) group.details.add(`Found ${formatQuantity(result.count)} of ${formatQuantity(row.qtyToPull)}. Verify ${formatQuantity(remaining)} remaining.`)
  for (const note of [row.note, result.note]) {
    // Stored notes are separated by newlines so a second carry does not duplicate older notes.
    for (const line of note.split('\n')) if (line.trim()) group.notes.add(line.trim())
  }
  map.set(row.key, group)
}

function groupRows(rows: ChecklistRow[]): ReportGroup[] {
  const groups = new Map<string, ReportGroup>()
  for (const row of rows) {
    const key = normalizeName(row.categoryLabel)
    const group = groups.get(key)
    if (group) group.items.push(row)
    else groups.set(key, { key, label: row.categoryLabel, items: [row] })
  }
  return [...groups.values()]
}

function snapshotRow(item: RestockItem, section: ChecklistRow['section'], carry?: Carry): ChecklistRow {
  const priorUnits = carry?.units ?? 0
  const qtyToPull = section === 'regular' ? item.qtyToPull + priorUnits : carry ? priorUnits : item.qtyToPull
  const details: string[] = []
  if (carry) {
    if (section === 'regular') details.push(`${formatQuantity(item.qtyToPull)} new + ${formatQuantity(priorUnits)} carried forward`)
    if (section === 'verify' && priorUnits > 0) details.push(`${formatQuantity(priorUnits)} to check again`)
    if (carry.uncheckedUnits > 0) details.push(`${formatQuantity(carry.uncheckedUnits)} previously unchecked`)
    if (item.currentStock === null) details.push('Missing from the current inventory export.')
    details.push(...carry.details)
  }
  return {
    ...item, id: `${section}:${item.key}`, section, qtyToPull,
    age: carry?.age ?? 0, unchecked: carry?.unchecked ?? false,
    detail: details.join(' · '), note: carry ? [...carry.notes].join('\n') : '', part: 1,
  }
}

function packetRows(restock: ChecklistRow[], verify: ChecklistRow[], settings: ReportSettings) {
  const ordered = (pulls: ChecklistRow[], checks: ChecklistRow[]) => [
    ...pulls.filter(row => row.section === 'regular'),
    ...pulls.filter(row => row.section === 'follow' && !row.unchecked),
    ...pulls.filter(row => row.section === 'follow' && row.unchecked),
    ...checks.filter(row => !row.unchecked),
    ...checks.filter(row => row.unchecked),
  ]
  if (!settings.splitReport) return { rows: ordered(restock, verify), parts: 1 }
  const assignments = splitReportIntoParts(groupRows(restock), groupRows(verify), settings.splitCount)
  // The splitter returns the same item references in their packet/category order.
  const byItem = new Map<RestockItem, ChecklistRow>([...restock, ...verify].map(row => [row, row]))
  const flatten = (groups: ReportGroup[]) => groups.flatMap(group => group.items.map(item => byItem.get(item)!))
  const rows = assignments.flatMap((part, index) =>
    ordered(flatten(part.groups), flatten(part.verifyGroups)).map(row => ({ ...row, part: index + 1 })),
  )
  return { rows, parts: Math.max(1, assignments.length) }
}

export function buildChecklistRun(
  report: DisplayReport, settings: ReportSettings, repeatContext: RepeatReportContext | null,
  history: ChecklistRun[], id: string, printedAt: string,
): ChecklistRun {
  const kind = repeatContext?.handledFileNames.length ? 'additional' : 'regular'
  const pulls = new Map<string, Carry>()
  const checks = new Map<string, Carry>()
  const handoffNotes: string[] = []
  if (kind === 'regular' && history.some(run => !run.consumed)) {
    const resolveStock = checklistStockResolver(report)
    for (const run of history) {
      if (run.consumed) continue
      if (run.note.trim()) {
        handoffNotes.push(`${formatChecklistTimestamp(run.printedAt)} · ${run.note.trim()}`)
      }
      for (const row of run.rows) {
        const entry = carriedResult(row, run.results[row.id])
        if (!['skip', 'miss', 'recheck', 'partial-check'].includes(entry.status)) continue
        const item = resolveStock(row)
        if (!item) continue
        const verification = row.section === 'verify' || entry.status === 'recheck' || entry.status === 'partial-check'
        addCarry(verification ? checks : pulls, item, row, entry)
      }
    }
  }

  const regular = report.groups.flatMap(group => group.items.map(item => {
    const row = snapshotRow(item, 'regular', pulls.get(item.key))
    pulls.delete(item.key)
    return row
  }))
  const verify = report.verifyGroups.flatMap(group => group.items.map(item => {
    const row = snapshotRow(item, 'verify', checks.get(item.key))
    checks.delete(item.key)
    return row
  }))
  for (const carry of pulls.values()) regular.push(snapshotRow({ ...carry.item, qtySold: 0 }, 'follow', carry))
  for (const carry of checks.values()) verify.push(snapshotRow({ ...carry.item, qtySold: 0 }, 'verify', carry))

  return {
    id, kind, printedAt, ...packetRows(regular, verify, settings), handoffNotes, results: {}, note: '',
    closed: false, consumed: false, settings: { ...settings, printVerifyStock: true },
    inventoryFileName: report.inventoryFileName, salesFileNames: [...report.salesFileNames],
    repeatContext: repeatContext ? { ...repeatContext, handledFileNames: [...repeatContext.handledFileNames] } : null,
    repeatErrors: report.repeat?.comparisons.filter(comparison => comparison.error) ?? [],
  }
}

export function startChecklistRun(history: ChecklistRun[], run: ChecklistRun): ChecklistRun[] {
  if (history.some(existing => existing.id === run.id)) return history
  if (run.kind === 'additional') return [...history, run]
  const handoffUndo: NonNullable<ChecklistRun['handoffUndo']> = []
  const previous = history.map(source => {
    if (source.consumed) return source
    const results = { ...source.results }
    const priorResults: Record<string, ChecklistResult> = {}
    for (const row of source.rows) {
      const prior = source.results[row.id]
      if (prior && (!prior.status || prior.autoUnchecked)) priorResults[row.id] = prior
      if (!prior?.status) results[row.id] = carriedResult(row, prior)
    }
    handoffUndo.push({id: source.id, closed: source.closed, priorResults})
    return { ...source, results, consumed: true, closed: true }
  })
  return [...previous, {...run, handoffUndo}]
}

export function undoNewestChecklistRun(history: ChecklistRun[]): ChecklistRun[] {
  const newest = history.at(-1)
  if (!newest) return history
  const previous = history.slice(0, -1)
  if (newest.kind === 'additional') return previous
  const undo = new Map(newest.handoffUndo?.map(entry => [entry.id, entry]))
  // Older prints consumed the preceding regular and all subsequent Additional
  // packets, but did not record whether staff had already pressed Finish.
  const lastRegular = previous.findLastIndex(run => run.kind === 'regular')
  return previous.map((run, index) => {
    const entry = undo.get(run.id)
    if (!run.consumed || (newest.handoffUndo ? !entry : index < lastRegular)) return run
    const results = {...run.results}
    let closed = true
    for (const row of run.rows) {
      const result = results[row.id]
      if (!result?.autoUnchecked) continue
      closed = false
      if (entry) {
        const prior = entry.priorResults[row.id]
        if (prior) results[row.id] = prior
        else delete results[row.id]
      } else {
        const draft = {...result, status: '' as const}
        delete draft.autoUnchecked
        if (draft.count !== null || draft.note || draft.reason || draft.bulkFoundId) results[row.id] = draft
        else delete results[row.id]
      }
    }
    return {...run, results, closed: entry?.closed ?? closed, consumed: false}
  })
}
