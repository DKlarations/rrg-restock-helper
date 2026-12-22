import Papa from 'papaparse'
import type { Product } from './types'

export type InventoryCandidate = Pick<Product, 'name' | 'category' | 'hh' | 'expected' | 'price' | 'cost'> & {
  row: number
  candidateIds: string[]
}

export type CatalogDraft = {
  products: Product[]
  inventory: InventoryCandidate[]
  reorder: Product[]
  excluded: number
  excludedInventory: number
}

export type Resolution = { row: number; id: string | null; source?: 'inventory' | 'reorder' }
export type OrphanDecision = { id: string; action: 'include' | 'exclude' }

const inventoryColumns = ['Product', 'Balance', 'Price', 'Cost Per Item']
const reorderColumns = [
  'ProductID',
  'Category',
  'Product Name',
  'In Stock',
  'Price',
  'Cost',
  'Reserved',
  'SKU',
  'UPCCodes',
]

export function literal(value: string): string {
  const trimmed = value.trim()
  return trimmed.match(/^="(.*)"$/s)?.[1]?.trim() ?? trimmed
}

function readCsv(
  text: string,
  file: string,
  required: string[],
  visit: (cells: Record<string, string>, row: number) => void,
) {
  // Keep all identifiers as strings. Array mode avoids Papa renaming repeated headings.
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), {
    delimiter: ',',
    skipEmptyLines: true,
  })
  const error = parsed.errors[0]
  if (error) throw new Error(file + ' CSV error at row ' + ((error.row ?? 0) + 1) + '. ' + error.message)
  const headers = parsed.data[0]?.map((h) => h.trim()) ?? []
  const missing = required.filter((h) => !headers.includes(h))
  if (missing.length) throw new Error(file + ' needs the following columns. ' + missing.join(', '))
  if (new Set(headers).size !== headers.length) throw new Error(file + ' has duplicate column headings.')
  if (parsed.data.length < 2) throw new Error(file + ' contains no products.')
  const columns = required.map((name) => ({ name, index: headers.indexOf(name) }))
  for (let index = 1; index < parsed.data.length; index++) {
    const values = parsed.data[index]
    if (values.length !== headers.length)
      throw new Error(file + ' row ' + (index + 1) + ' has the wrong number of columns.')
    const cells: Record<string, string> = {}
    for (const column of columns) cells[column.name] = literal(values[column.index])
    visit(cells, index + 1)
  }
}

function amount(text: string, origin: string): number {
  const valid = /^[+-]?\$?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)$/.test(text)
  const n = valid ? Number(text.replace(/[$,]/g, '')) : NaN
  if (!Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) throw new Error(origin + ' must be numeric.')
  return n
}

// Preserve case, punctuation and every level of the original category tree for identity.
// Soft's display cleanup can collapse two distinct ProductIDs into a single name.
function identity(path: string[], name: string, origin: string) {
  if (!name) throw new Error(origin + ' has no product name.')
  const categories = path.map(literal).filter(Boolean)
  const folded = categories.map((segment) => segment.toLowerCase().replace(/\s+/g, ' '))
  if (
    folded.some((c) => ['event', 'events', 'club memberships'].includes(c)) ||
    ['level up discount', 'teacher/librarian discount', 'employee'].includes(name.toLowerCase().replace(/\s+/g, ' '))
  ) {
    return null
  }
  const hh = /^\[HH\]/i.test(name) || folded.some((c) => c.includes('hidey hole'))
  return { name, category: categories.join(' >> '), hh }
}

function pairKey(row: Pick<Product, 'category' | 'name'>) {
  return JSON.stringify([row.category, row.name])
}

function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const k = key(row)
    const group = groups.get(k)
    if (group) group.push(row)
    else groups.set(k, [row])
  }
  return groups
}

function pair(item: InventoryCandidate, product: Product, source: 'inventory' | 'reorder' = 'inventory'): Product {
  const expected = source === 'reorder' ? product.expected : item.expected
  return { ...product, expected, price: item.price, cost: item.cost }
}

export function parseCatalog(inventoryText: string, reorderText: string): CatalogDraft {
  const inventories: InventoryCandidate[] = []
  const catalog: Product[] = []
  let excludedInventory = 0
  let excluded = 0
  readCsv(inventoryText, 'InventoryReport', inventoryColumns, (cells, row) => {
    const origin = 'InventoryReport row ' + row
    const path = cells.Product.split('>>')
    const item = identity(path.slice(0, -1), literal(path.at(-1)!), origin)
    if (!item) {
      excludedInventory++
      return
    }
    inventories.push({
      ...item,
      row,
      candidateIds: [],
      expected: amount(cells.Balance, origin + ' Balance'),
      price: amount(cells.Price || '0', origin + ' Price'),
      cost: amount(cells['Cost Per Item'] || '0', origin + ' Cost Per Item'),
    })
  })

  const ids = new Set<string>()
  readCsv(reorderText, 'ReorderList', reorderColumns, (cells, row) => {
    const origin = 'ReorderList row ' + row
    const item = identity(cells.Category.split('>>'), cells['Product Name'], origin)
    if (!item) {
      excluded++
      return
    }
    const id = cells.ProductID
    if (!/^\d{1,64}$/.test(id)) throw new Error(origin + ' needs a numeric ProductID of up to 64 digits.')
    if (ids.has(id)) throw new Error(origin + ' repeats ProductID ' + id + '. Check the original file.')
    ids.add(id)
    catalog.push({
      ...item,
      id,
      sku: cells.SKU,
      codes: [...new Set(cells.UPCCodes.split(/\s+/).filter(Boolean))],
      reserved: amount(cells.Reserved, origin + ' Reserved'),
      expected: amount(cells['In Stock'], origin + ' In Stock'),
      price: amount(cells.Price || '0', origin + ' Price'),
      cost: amount(cells.Cost || '0', origin + ' Cost'),
    })
  })
  if (!catalog.length) throw new Error('ReorderList has no countable products.')

  const byPath = groupBy(inventories, pairKey)
  const byIdPath = groupBy(catalog, pairKey)
  const products: Product[] = []
  const inventory: InventoryCandidate[] = []
  const unmatched = new Set(ids)
  for (const item of inventories) {
    const key = pairKey(item)
    const matches = byIdPath.get(key) ?? []
    if (matches.length === 1 && byPath.get(key)!.length === 1 && matches[0].expected === item.expected) {
      products.push(pair(item, matches[0]))
      unmatched.delete(matches[0].id)
    } else {
      inventory.push(item)
    }
  }

  const reorder = catalog.filter((product) => unmatched.has(product.id))
  const byName = groupBy(reorder, (product) => product.name)
  for (const item of inventory) {
    // Same-name products filed elsewhere are review suggestions only.
    const suggestions = byIdPath.get(pairKey(item)) ?? byName.get(item.name) ?? []
    item.candidateIds = suggestions.filter((p) => p.hh === item.hh && unmatched.has(p.id)).map((p) => p.id)
  }
  return { products, inventory, reorder, excluded, excludedInventory }
}

export function resolveCatalog(draft: CatalogDraft, resolutions: Resolution[], orphans: OrphanDecision[]): Product[] {
  const products = draft.products.slice()
  const pending = new Map(draft.inventory.map((item) => [item.row, item]))
  const available = new Map(draft.reorder.map((product) => [product.id, product]))
  for (const { row, id, source } of resolutions) {
    const item = pending.get(row)
    if (!item) throw new Error('Unknown or already reviewed inventory row ' + row + '.')
    pending.delete(row)
    if (id === null) continue
    const product = available.get(id)
    if (!product) throw new Error('Unknown or already paired ProductID ' + id + '.')
    if (item.hh !== product.hh) throw new Error('Hidey Hole and ordinary products must remain separate.')
    if (item.expected !== product.expected && source !== 'inventory' && source !== 'reorder') {
      throw new Error('Choose Balance or In Stock for ProductID ' + id + '.')
    }
    products.push(pair(item, product, source))
    available.delete(id)
  }
  if (pending.size) throw new Error('Review every unmatched InventoryReport row.')
  for (const { id, action } of orphans) {
    const product = available.get(id)
    if (!product) throw new Error('Unknown or already reviewed ProductID ' + id + '.')
    if (action === 'include') products.push(product)
    else if (action !== 'exclude') throw new Error('Choose whether to include ProductID ' + id + '.')
    available.delete(id)
  }
  if (available.size) throw new Error('Review every unmatched ReorderList row.')
  if (!products.length) throw new Error('Include at least one product.')
  return products
}

export function codeIndex(products: Product[]): Map<string, Product[]> {
  const index = new Map<string, Product[]>()
  for (const product of products) {
    for (const value of new Set([product.id, product.sku, ...product.codes])) {
      if (!value) continue
      const matches = index.get(value)
      if (matches) matches.push(product)
      else index.set(value, [product])
    }
  }
  return index
}

export function lookup(index: Map<string, Product[]>, raw: string): Product[] {
  const code = literal(raw)
  const keys = [code]
  // Some QR labels store a URL as the actual UPC. Keep those matches even when a
  // product identifier is embedded in the URL. Never open the URL or infer from arbitrary digits.
  if (/^https?:\/\//i.test(code)) {
    try {
      const url = new URL(code)
      const product = url.pathname.match(/\/(?:products?|items?|p)\/(\d+)\/?$/i)
      if (product) keys.push(product[1])
      for (const [key, value] of url.searchParams) {
        if (/^(?:product[_-]?id|sku|upc|barcode)$/i.test(key) && value.trim()) keys.push(value.trim())
      }
    } catch {
      // A malformed URL can still be a literal code.
    }
  }
  const found = new Map<string, Product>()
  for (const key of keys) {
    for (const match of index.get(key) ?? []) found.set(match.id, match)
  }
  return [...found.values()]
}
