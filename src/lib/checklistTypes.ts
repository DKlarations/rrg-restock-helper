import type { RepeatReportContext } from '../RepeatRestockPanel'
import type { ReportSettings, RestockItem, RepeatSalesComparison } from './restock'

export type ChecklistRow = RestockItem & {
  id: string
  section: 'regular' | 'follow' | 'verify'
  age: number
  unchecked: boolean
  detail: string
  note: string
  part: number
  /** Portion of this printed task linked to a previously missing quantity. */
  outstanding?: { id: string; quantity: number; version: number }
  /** Desk view only. Saved paper rows retain their original quantities. */
  handled?: number
}

/** Optional inventory context, separate from numbered tasks and their results. */
export type InventoryCheck = {
  id: string
  item: string
  category: string
  stock: number | null
  quantity: number
  reason: string
  part: number
}

export type ChecklistResult = {
  status: '' | 'found' | 'miss' | 'skip' | 'partial-check' | 'partial-out' | 'out' | 'verify-found' | 'recheck' | 'retired'
  count: number | null
  /** Linked units handled elsewhere when this result was entered. */
  handled?: number
  note: string
  reason?: string
  autoUnchecked?: boolean
  bulkFoundId?: string
  bulkConfirmedOutId?: string
}

export type ChecklistRun = {
  id: string
  kind: 'regular' | 'additional'
  printedAt: string
  rows: ChecklistRow[]
  inventoryChecks?: InventoryCheck[]
  parts: number
  handoffNotes: string[]
  results: Record<string, ChecklistResult>
  lastBulkFound?: Record<number, string>
  lastBulkConfirmedOut?: string
  note: string
  closed: boolean
  consumed: boolean
  handoffUndo?: Array<{ id: string; closed: boolean; priorResults: Record<string, ChecklistResult> }>
  settings: ReportSettings
  inventoryFileName: string
  salesFileNames: string[]
  repeatContext: RepeatReportContext | null
  repeatErrors: RepeatSalesComparison[]
}
