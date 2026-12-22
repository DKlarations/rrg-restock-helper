export type Product = {
  id: string
  name: string
  category: string
  price: number
  cost: number
  expected: number
  hh: boolean
  codes: string[]
  sku: string
  reserved: number
}

export type Stage = 'Setup' | 'Counting' | 'Reconciliation' | 'Final Review' | 'Completed'
export type Action =
  | { type: 'stage'; stage: Stage }
  | { type: 'locations'; locations: string[] }
  | { type: 'join' }
  | { type: 'finish' }
  | { type: 'retire'; target: string; note: string }
  | { type: 'area'; name: string; status: 'Available' | 'Claimed' | 'Complete' }
  | { type: 'scan'; product: string; location: string; quantity: number; code?: string; learn?: boolean }
  | { type: 'edit'; target: string; quantity: number; previous?: number }
  | { type: 'correct'; product: string; location: string; quantity: number; previous: number }
  | { type: 'approve'; ids: string[]; zero: boolean }

export type InvEvent = Action & { id: string; device: string; by: string; at: number }
export type Scan = Extract<InvEvent, { type: 'scan' }>
export type Device = { by: string; at: number; status: 'active' | 'finished' | 'retired' }
export type Presence = { device: string; by: string; at: number; pending: number }
export type InventoryState = {
  stage: Stage
  products: Map<string, Product>
  locations: string[]
  counts: Record<string, Record<string, number>>
  totals: Record<string, number>
  aliases: Record<string, string[]>
  scans: Record<string, Scan>
  quantities: Record<string, number>
  approved: Set<string>
  devices: Record<string, Device>
  areas: Record<string, { by: string; status: 'Available' | 'Claimed' | 'Complete' }>
  events: InvEvent[]
}
export type CountRow = {
  product: Product
  counts: Record<string, number>
  total: number
  difference: number
  approved: boolean
  employees: string[]
  status: string
}
export type ScannerProps = {
  state: InventoryState
  products: Product[]
  initials: string
  device: string
  location: string
  online: boolean
  pending: number
  submit: (action: Action) => Promise<boolean>
  practice: boolean
  manager: boolean
}
