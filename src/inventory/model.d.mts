import type { InventoryState, InvEvent, Product, Stage } from './types.ts'
export const stages: Stage[]
export function createInventory(products: Product[]): InventoryState
export function applyEvent(s: InventoryState, e: InvEvent, manager: boolean): void
export function validateEvent(s: InventoryState, e: InvEvent, manager: boolean): void
export function replay(s: InventoryState, e: InvEvent): void
export function missing(p: Product, n: number): boolean
export function hideyHoleLocation(locations: string[]): string | undefined
export function countingLocations(locations: string[], product: Product): string[]
export function blockers(s: InventoryState): { open: number; discrepancies: number; zeroes: number }
