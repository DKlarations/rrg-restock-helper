import Papa from 'papaparse'
import { describe, expect, it } from 'vitest'
import { codeIndex, lookup, parseCatalog, resolveCatalog, upgradeCatalog, type CatalogDraft } from './catalog'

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
        inventory(
          ['Board Games>> A >>Name', -3, '$1,234.00', 1.059],
          ['Board Games >> A >> NAME', 0],
          ['Name', 9],
        ),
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

  it('accepts a moved unique product and leaves unequal duplicates, stock disagreements and orphans for review', () => {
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
    expect(draft.products.map((p) => p.id)).toEqual(['3', '7'])
    expect(draft.products[0]).toMatchObject({ category: 'C', expected: 0, cost: 6, price: 12 })
    expect(draft.matchSummary).toEqual({ moved: 1, duplicates: [] })
    expect(draft.inventory.map((row) => row.candidateIds)).toEqual([['1', '2'], ['1', '2'], [], ['4']])
    expect(draft.inventory.map((row) => row.suggestedId)).toEqual([undefined, undefined, undefined, '4'])
    const resolutions = [
      { row: 2, id: '1' },
      { row: 3, id: '2' },
      { row: 5, id: null },
      { row: 6, id: '4', source: 'reorder' as const },
    ]
    const orphans = [
      { id: '5', action: 'include' as const },
      { id: '6', action: 'exclude' as const },
    ]
    const products = resolveCatalog(draft, resolutions, orphans)
    expect(products.map((p) => [p.id, p.expected])).toEqual([
      ['3', 0],
      ['7', 0],
      ['1', 4],
      ['2', 0],
      ['4', 7],
      ['5', 2],
    ])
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
      [...resolutions.slice(0, 3), { row: 6, id: '4', source: 'inventory' }],
      orphans,
    )
    expect(useBalance.find((p) => p.id === '4')?.expected).toBe(8)
  })

  it('suggests only one-to-one quantity changes and never silently chooses either quantity', () => {
    const draft = parseCatalog(
      inventory(
        ['A >> Exact', 3],
        ['B >> Exact', 4],
        ['Old >> Moved', 0],
        ['Old >> Case', 2],
        ['Hidey Hole >> H', 0],
      ),
      reorder(
        [1, 'Exact', 'A', 0],
        [2, 'Exact', 'B', 4],
        [3, 'Moved', 'New', -3],
        [4, 'case', 'Old', 2],
        [5, 'H', 'C', 0],
      ),
    )
    expect(draft.products.map((p) => p.id)).toEqual(['2'])
    expect(draft.matchSummary?.moved).toBe(0)
    expect(draft.inventory.map((item) => item.suggestedId)).toEqual(['1', '3', undefined, undefined])
    expect(draft.inventory.map((item) => item.candidateIds)).toEqual([['1'], ['3'], [], []])
    expect(() => resolveCatalog(draft, [{ row: 4, id: '3' }], [])).toThrow(/Balance or In Stock/)
  })

  it('checks name uniqueness across the entire import, including exact matches that already left the queue', () => {
    const draft = parseCatalog(
      inventory(['A >> Shared', 3], ['B >> Shared', 4], ['C >> Old', 2], ['D >> Old', 2], ['New', 1]),
      reorder(
        [1, 'Shared', 'A', 3],
        [2, 'Shared', 'E', 4],
        [3, 'Old', '', 2],
        [4, 'New', 'A', 1],
        [5, 'New', 'B', 1],
      ),
    )
    expect(draft.products.map((p) => p.id)).toEqual(['1'])
    expect(draft.inventory.map((item) => item.candidateIds)).toEqual([['2'], ['3'], ['3'], ['4', '5']])
    expect(draft.inventory.every((item) => !item.suggestedId)).toBe(true)
    const old = { ...draft, matchSummary: undefined }
    expect(upgradeCatalog(old)).toEqual(draft)
  })

  it('retains each original ID and scan metadata when a duplicate group has the same full multiset in any order', () => {
    const draft = parseCatalog(
      inventory(['A >> X', 0, 14, 7], ['A >> X', 0, 14, 7], ['A >> X', -1, 14, 7]),
      reorder(['09', 'X', 'A', -1, '099', 'S1', 3], [2, 'X', 'A', 0, '2', 'S2'], [3, 'X', 'A', 0, '3', 'S3']),
    )
    expect(draft.matchSummary).toEqual({
      moved: 0,
      duplicates: [{ name: 'X', category: 'A', ids: ['09', '2', '3'] }],
    })
    expect(draft.inventory).toEqual([])
    expect(draft.reorder).toEqual([])
    expect(resolveCatalog(draft, [], []).map((p) => [p.id, p.expected, p.sku, p.codes, p.reserved])).toEqual([
      ['09', -1, 'S1', ['099'], 3],
      ['2', 0, 'S2', ['2'], 0],
      ['3', 0, 'S3', ['3'], 0],
    ])
  })

  it('rejects equal totals with different multiplicities, mismatched costs, different categories and unequal sizes', () => {
    const draft = parseCatalog(
      inventory(
        ...[0, 0, 1, 2, 2].map((qty) => ['Same', qty, 14, 7]),
        ['Cost', 1, 14, 7],
        ['Cost', 1, 14, 5],
        ['A >> Path', 1, 14, 7],
        ['A >> Path', 1, 14, 7],
        ['Size', 1, 14, 7],
        ['Size', 1, 14, 7],
      ),
      reorder(
        ...[0, 1, 1, 1, 2].map((qty, n) => [n, 'Same', '', qty]),
        [6, 'Cost', '', 1],
        [7, 'Cost', '', 1],
        [8, 'Path', 'B', 1],
        [9, 'Path', 'B', 1],
        [10, 'Size', '', 1],
      ),
    )
    expect(draft.products).toEqual([])
    expect(draft.matchSummary?.duplicates).toEqual([])
    expect(draft.inventory.every((item) => !item.suggestedId)).toBe(true)
    expect(draft.inventory).toHaveLength(11)
    expect(draft.reorder).toHaveLength(10)
  })

  it('upgrades saved drafts without consuming reviewed rows, chosen IDs, unpaired decisions or partial groups', () => {
    const names = ['Manual', 'Excluded', 'In use', 'Single', 'Free', 'Changed', 'Touched', 'Dup', 'Dup', 'Held']
    const draft: CatalogDraft = {
      products: [],
      excluded: 0,
      excludedInventory: 0,
      inventory: names.map((name, i) => ({
        row: i + 2,
        name,
        category: name === 'Dup' ? 'A' : 'Old',
        expected: 2,
        price: 10,
        cost: 5,
        hh: false,
        candidateIds: ['stale'],
      })),
      reorder: names.map((name, i) => ({
        id: String(i + 10),
        name,
        category: name === 'Dup' ? 'A' : 'New',
        expected: ['Changed', 'Touched', 'Held'].includes(name) ? 0 : 2,
        price: 10,
        cost: 5,
        hh: false,
        codes: [],
        sku: '',
        reserved: 0,
      })),
    }
    const before = structuredClone(draft)
    const pairs = [
      { row: 2, id: '12' },
      { row: 3, id: null },
      { row: 8, id: '16' },
    ]
    const singles = [
      { id: '13', action: 'include' as const },
      { id: '18', action: 'exclude' as const },
      { id: '19', action: 'include' as const },
    ]
    const next = upgradeCatalog(draft, pairs, singles)
    expect(draft).toEqual(before)
    expect(next.products.map((p) => p.id)).toEqual(['14'])
    expect(next.inventory.filter((item) => item.suggestedId).map((item) => item.suggestedId)).toEqual(['15'])
    expect(next.inventory.flatMap((item) => item.candidateIds)).not.toContain('stale')
    expect(next.reorder.map((p) => p.id)).toEqual(['10', '11', '12', '13', '15', '16', '17', '18', '19'])
    expect(next.matchSummary).toEqual({ moved: 1, duplicates: [] })
    expect(upgradeCatalog(next)).toBe(next)
  })

  it('rejects malformed CSV, duplicate or missing identifiers and invalid quantities', () => {
    const a = inventory(['A', 0])
    const b = reorder([1, 'A', '', 0])
    expect(() => parseCatalog(b, a)).toThrow(/InventoryReport/)
    expect(() => parseCatalog(a, a)).toThrow(/ReorderList/)
    expect(() => parseCatalog(a, reorder())).toThrow(/no products.*Show All/)
    expect(() => parseCatalog(a, reorder([1, 'Ticket', 'Events', 2]))).toThrow(/no countable products.*Show All/)
    expect(() => parseCatalog(inventory(), b)).toThrow(/InventoryReport contains no products/)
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
