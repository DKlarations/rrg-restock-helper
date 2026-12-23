import type { ChecklistRun } from './checklistTypes'

export type Delivery = {
  id: string
  kind: 'report' | 'reply' | 'standalone'
  at: string
  status: 'pending' | 'posted' | 'failed' | 'review'
  reportId?: string
  link?: string
  error?: string
  cancelled?: boolean
  unrecoverable?: boolean
}
export type ItemChange = {
  allowSkip?:boolean
  id: string
  version: number
  found?: number
  adjusted?: number
  received?: number
  correct?: number
  before?: number
  after?: number
  note?: string
  share?: boolean
  reverseId?: string
  restore?: number
}
export type ItemEvent = {
  id: string
  at: string
  label: string
  note?: string
  reportId?: string
  deliveryId?: string
  runId?: string
  part?: number
  line?: number
  restorable?: number
  shipment?: boolean
  cancelled?: boolean
}
export type OutstandingItem = {
  id: string
  key: string
  item: string
  category: string
  categories?: string[]
  stock: number | null
  stockAt: string
  firstAt: string
  lastAt: string
  days: string[]
  quantity: number
  pull: number
  verify: number
  reason: 'miss' | 'shipment' | 'shortage'
  history: ItemEvent[]
  version: number
  reportId?: string
}
export type OutstandingState = {
  items: OutstandingItem[]
  deliveries: Delivery[]
  submissions?: string[]
  imported?: {open: number, resolved: number, skipped: number}
}
export type ReplyPreview = { reportId?: string, text: string, standalone: boolean }
export type ItemSubmission = {id:string, at:string, changes:ItemChange[], previews:ReplyPreview[]}
export function previewUpdates(state:OutstandingState, changes:ItemChange[], at:string):ReplyPreview[]
export function previewItemChanges(state:OutstandingState, changes:ItemChange[], at:string):Map<string,{quantity:number,pull:number,verify:number}>
export function adjustmentQuantity(item: OutstandingItem, found?: number): number
export const actionNeededDays: number
export function priorityReason(item:OutstandingItem):string
export function emptyOutstanding(): OutstandingState
export function reconcileRun(state:OutstandingState, run:ChecklistRun): ChecklistRun
export function finishProposals(state:OutstandingState, run:ChecklistRun): ItemChange[]
export function prepareHandoff(state:OutstandingState, history:ChecklistRun[]): {state:OutstandingState, history:ChecklistRun[]}
