import Papa from 'papaparse'
import { describe, expect, it } from 'vitest'
import { codeIndex, lookup, parseCatalog, resolveCatalog } from './catalog'

type Cell = string | number
const inventory = (...entries: Cell[][]) =>
  Papa.unparse([
    ['Product', 'Balance', 'Price', 'Cost Per Item'],
    ...entries.map(([path, count, price = 12, cost = 6]) => [path, count, price, cost]),
  ])
const reorder = (...entries: Cell[][]) =>
  Papa.unparse([
    [
      'ProductID',
      'Product Name',
      'Category',
      'In Stock',
      'Reserved',
      'Price',
      'Cost',
      'SKU',
      'UPCCodes',
      'Description',
    ],
    ...entries.map(([id, name, category, count, codes = '', sku = '', reserved = 0]) => [
      id,
      name,
      category,
      count,
      reserved,
      14,
      7,
      sku,
      codes,
      'A description,\nwith "quotes".',
    ]),
  ])

describe('paired inventory exports', () => {
  it('matches only exact names and paths, independently of order, retaining zeroes, negative stock, reserves, SKU and UPCs', () => {
    const draft = parseCatalog(
      '\uFEFF' +
        inventory(['Board Games>> A >>Name', -3, '$1,234.00', 1.059], ['Board Games >> A >> NAME', 0], ['Name', 9]),
      reorder(
        [3, 'Name', '', 9],
        [2, 'NAME', 'Board Games >> A', 0],
        ['="001"', 'Name', 'Board Games >>A', '-3.0000', '0045 1234 0045', '="006"', 3],
      ),
    )
    expect(resolveCatalog(draft, [], [])).toEqual([
      {
        id: '001',
        name: 'Name',
        category: 'Board Games >> A',
        expected: -3,
        price: 1234,
        cost: 1.059,
        codes: ['0045', '1234'],
        sku: '006',
        reserved: 3,
        hh: false,
      },
      expect.objectContaining({ id: '2', expected: 0 }),
      expect.objectContaining({ id: '3', expected: 9, category: '' }),
    ])
  })

  it('retains HH separately by either marker, and removes non-stock categories and discounts from both files', () => {
    const draft = parseCatalog(
      inventory(
        ['Normal >> Puzzle', 1],
        ['Normal >> [HH] Puzzle', 2],
        ['Z >> 1_Hidey Hole >> Puzzle', 8],
        ['Events >> Ticket', 1],
        ['Other >> Employee', 1],
        ['Club Memberships >> Service', 3],
      ),
      reorder(
        [1, 'Puzzle', 'Normal', 1],
        [2, '[HH] Puzzle', 'Normal', 2],
        [3, 'Puzzle', 'Z >> 1_Hidey Hole', 8],
        [4, 'Ticket', 'Events', 1],
        [5, 'Employee', 'Other', 1],
        [6, 'Service', 'Club Memberships', 3],
      ),
    )
    expect(draft.products.map((p) => p.hh)).toEqual([false, true, true])
    expect(draft).toMatchObject({ excludedInventory: 3, excluded: 3, inventory: [], reorder: [] })
    const mixed = parseCatalog(inventory(['Hidey Hole >> Puzzle', 4]), reorder([10, 'Puzzle', 'Normal', 4]))
    expect(mixed.inventory[0].candidateIds).toEqual([])
    expect(() => resolveCatalog(mixed, [{ row: 2, id: '10' }], [])).toThrow(/Hidey Hole/)
  })

  it('never guesses across duplicates, moved products, stock disagreements or orphans', () => {
    const draft = parseCatalog(
      inventory(
        ['A >> Same', 4],
        ['A >> Same', 0],
        ['B >> Moved', 0],
        ['Other', 1],
        ['Discrepancy', 8],
        ['Clean', 0],
      ),
      reorder(
        [1, 'Same', 'A', 4],
        [2, 'Same', 'A', 0],
        [3, 'Moved', 'C', 0],
        [4, 'Discrepancy', '', 7],
        [5, 'Only here', '', 2],
        [6, 'Exclude', '', 3],
        [7, 'Clean', '', 0],
      ),
    )
    expect(draft.products.map((p) => p.id)).toEqual(['7'])
    expect(draft.inventory.map((row) => row.candidateIds)).toEqual([['1', '2'], ['1', '2'], ['3'], [], ['4']])
    const resolutions = [
      { row: 2, id: '1' },
      { row: 3, id: '2' },
      { row: 4, id: '3' },
      { row: 5, id: null },
      { row: 6, id: '4', source: 'reorder' as const },
    ]
    const orphans = [
      { id: '5', action: 'include' as const },
      { id: '6', action: 'exclude' as const },
    ]
    const products = resolveCatalog(draft, resolutions, orphans)
    expect(products.map((p) => [p.id, p.expected])).toEqual([
      ['7', 0],
      ['1', 4],
      ['2', 0],
      ['3', 0],
      ['4', 7],
      ['5', 2],
    ])
    expect(products[3].category).toBe('C')
    expect(() => resolveCatalog(draft, [], [])).toThrow(/InventoryReport/)
    expect(() => resolveCatalog(draft, resolutions, [])).toThrow(/ReorderList/)
    expect(() => resolveCatalog(draft, resolutions, [...orphans, orphans[0]])).toThrow(/already reviewed/)
    expect(() => resolveCatalog(draft, [...resolutions, resolutions[0]], orphans)).toThrow(/inventory row/)
    expect(() =>
      resolveCatalog(
        draft,
        [
          { row: 2, id: '1' },
          { row: 3, id: '1' },
        ],
        [],
      ),
    ).toThrow(/already paired/)
    expect(() => resolveCatalog(draft, [{ row: 6, id: '4' }], [])).toThrow(/Balance or In Stock/)
    const useBalance = resolveCatalog(
      draft,
      [...resolutions.slice(0, 4), { row: 6, id: '4', source: 'inventory' }],
      orphans,
    )
    expect(useBalance.find((p) => p.id === '4')?.expected).toBe(8)
  })

  it('rejects malformed CSV, duplicate or missing identifiers and invalid quantities', () => {
    const a = inventory(['A', 0])
    const b = reorder([1, 'A', '', 0])
    expect(() => parseCatalog(b, a)).toThrow(/InventoryReport/)
    expect(() => parseCatalog(a, a)).toThrow(/ReorderList/)
    expect(() => parseCatalog(a, reorder())).toThrow(/no products/)
    expect(() => parseCatalog(a + ',extra', b)).toThrow(/columns/)
    expect(() => parseCatalog(a.replace('Balance', 'Balance,Balance'), b)).toThrow(/duplicate/)
    expect(() => parseCatalog(inventory(['A', '']), b)).toThrow(/Balance/)
    expect(() => parseCatalog(a, reorder([1, 'A', '', '1,2']))).toThrow(/In Stock/)
    expect(() => parseCatalog(a, reorder([1, 'A', '', 0], [1, 'B', '', 2]))).toThrow(/repeats ProductID/)
    expect(() => parseCatalog(a, reorder(['', 'A', '', 0]))).toThrow(/ProductID/)
    expect(() => parseCatalog(a, reorder(['=1+1', 'A', '', 0]))).toThrow(/ProductID/)
  })
})

describe('scan lookup', () => {
  const { products } = parseCatalog(
    inventory(['Card', 1], ['Box', 2], ['Sleeve', 0]),
    reorder(
      [1, 'Card', '', 1, '="0003"', '0003'],
      [2, 'Box', '', 2, '0003 https://example.org/products/1', '3'],
      [3, 'Sleeve', '', 0, 'Code-Qr', '0003'],
    ),
  )
  const index = codeIndex(products)
  const ids = (code: string) =>
    lookup(index, code)
      .map((p) => p.id)
      .sort()

  it('returns the union of UPC, SKU and product IDs without duplicating products or dropping leading zeros', () => {
    expect(ids(' 0003\r\n')).toEqual(['1', '2', '3'])
    expect(ids('="0003"')).toEqual(['1', '2', '3'])
    expect(ids('3')).toEqual(['2', '3'])
    expect(ids('03')).toEqual([])
    expect(ids('Code-Qr')).toEqual(['3'])
    expect(ids('')).toEqual([])
  })

  it('preserves literal QR matches and accepts explicit product URLs without treating arbitrary numbers as products', () => {
    expect(ids('https://example.org/products/1')).toEqual(['1', '2'])
    expect(ids('https://example.org/item/2/')).toEqual(['2'])
    expect(ids('https://example.org/x?ProductID=1&sku=0003')).toEqual(['1', '2', '3'])
    expect(ids('https://example.org/order/1?version=2')).toEqual([])
    expect(ids('http://')).toEqual([])
  })
})
