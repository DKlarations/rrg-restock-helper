import { describe, expect, it } from 'vitest'
import { parseCatalog } from './catalog'
import {
  applyBulk,
  differentDates,
  inspectCatalog,
  isLikelyFilteredReorder,
  prepareDraft,
  reviewDraft,
  reviewedProducts,
  undoBulk,
  type Draft,
} from './catalogReview'

function compare(inventory: string[], reorder: string[]): Draft {
  const data = parseCatalog(
    ['Product,Balance,Price,Cost Per Item', ...inventory.map((row) => row + ',12,6')].join('\n'),
    [
      'ProductID,Category,Product Name,In Stock,Price,Cost,Reserved,SKU,UPCCodes',
      ...reorder.map((row, index) => row + ',12,6,0,SKU-' + index + ',00' + index),
    ].join('\n'),
  )
  return prepareDraft({ data, sources: [], pairs: {}, singles: {} })
}

describe('inventory quantity decisions', () => {
  it.each(['inventory', 'reorder'] as const)(
    'applies %s only to pending suggestions and undoes just that batch',
    (source) => {
      const draft = compare(
        [
          'A >> Exact,3',
          'Old >> Moved,-1',
          'A >> Chosen,4',
          'A >> Relinked,2',
          'A >> Skip,1',
          'A >> Cleared,5',
        ],
        [
          '01,A,Exact,9',
          '2,New,Moved,0',
          '3,A,Chosen,7',
          '4,A,Relinked,8',
          '5,A,Skip,6',
          '6,A,Cleared,7',
          '7,A,Other,3',
        ],
      )
      draft.pairs[4].source = 'reorder'
      draft.pairs[5] = { row: 5, id: '7' }
      draft.pairs[6] = { row: 6, id: null }
      delete draft.pairs[7]
      const before = structuredClone(draft)
      const review = reviewDraft(draft)
      expect(review.quantities.map((item) => item.row)).toEqual([2, 3])
      expect(review.manual.map((item) => item.row)).toEqual([5, 7])
      expect(review.excludedRows).toBe(1)
      const next = applyBulk(draft, source)
      expect(next.pairs).toEqual({
        ...before.pairs,
        2: { row: 2, id: '01', source },
        3: { row: 3, id: '2', source },
      })
      expect(draft).toEqual(before)
      expect(applyBulk(next, 'inventory')).toBe(next)
      expect(undoBulk(next)).toEqual(before)
      expect(undoBulk(draft)).toBe(draft)
    },
  )

  it('upgrades a saved comparison without taking IDs already linked or decided individually', () => {
    const { data } = compare(
      ['A >> One,1', 'A >> Two,2', 'A >> Three,3'],
      ['1,A,One,0', '2,A,Two,0', '3,A,Three,0'],
    )
    const saved: Draft = {
      data: { ...data, matchSummary: undefined },
      sources: ['InventoryReport.csv', 'ReorderList.csv'],
      pairs: { 2: { row: 2, id: '2', source: 'inventory' } },
      singles: { 1: { id: '1', action: 'exclude' } },
    }
    const restored = prepareDraft(saved)
    expect(restored.pairs).toEqual({ ...saved.pairs, 4: { row: 4, id: '3' } })
    expect(restored.singles).toEqual(saved.singles)
    expect(reviewDraft(restored).manual.map((item) => item.row)).toEqual([3])
  })
})

describe('ReorderList inclusion', () => {
  it('requires all quantity and manual decisions before including new products', () => {
    const draft = compare(['A >> Game,4', 'A >> Removed,1'], ['1,A,Game,0', '2,A,New,3'])
    const manualOnly = applyBulk(draft, 'inventory')
    expect(reviewDraft(manualOnly).manual).toHaveLength(1)
    expect(applyBulk(manualOnly, 'include')).toBe(manualOnly)
    expect(() => reviewedProducts(manualOnly)).toThrow(/InventoryReport/)
    draft.pairs[3] = { row: 3, id: null }
    expect(reviewDraft(draft).manual).toEqual([])
    expect(applyBulk(draft, 'include')).toBe(draft)
    const ready = applyBulk(draft, 'reorder')
    expect(reviewDraft(ready).include.map((p) => p.id)).toEqual(['2'])
    expect(() => reviewedProducts(ready)).toThrow(/ReorderList/)
    const included = applyBulk(ready, 'include')
    expect(reviewedProducts(included).map((p) => p.expected)).toEqual([0, 3])
    expect(undoBulk(undoBulk(included))).toEqual(draft)
  })

  it('keeps competing names, duplicate names and a cross-Hidey Hole conflict out of bulk inclusion', () => {
    const draft = compare(
      ['A >> Matched,1', 'A >> Conflict,2', 'B >> Ambiguous,1'],
      [
        '1,A,Matched,1',
        '2,B,Matched,0',
        '3,Hidey Hole,Conflict,2',
        '4,A,Ambiguous,1',
        '5,C,Ambiguous,1',
        '6,A,Twins,3',
        '7,B,Twins,4',
        '8,A,New,3',
        '9,Hidey Hole,Separate,0',
        '10,A,Keep,2',
        '11,A,Skip,4',
      ],
    )
    draft.pairs[3] = { row: 3, id: null }
    draft.pairs[4] = { row: 4, id: '4' }
    draft.singles = { 10: { id: '10', action: 'include' }, 11: { id: '11', action: 'exclude' } }
    const before = structuredClone(draft)
    const catalog = inspectCatalog(draft.data)
    expect(reviewDraft(draft, catalog).include.map((p) => p.id)).toEqual(['8', '9'])
    const next = applyBulk(draft, 'include')
    const review = reviewDraft(next, catalog)
    expect(review.pendingIds.map((p) => p.id)).toEqual(['2', '3', '5', '6', '7'])
    expect(review.remaining).toBe(5)
    expect(review.excludedIds).toBe(1)
    expect(next.singles).toEqual({
      ...before.singles,
      8: { id: '8', action: 'include' },
      9: { id: '9', action: 'include' },
    })
    expect(applyBulk(next, 'include')).toBe(next)
    expect(undoBulk(next)).toEqual(before)
    expect(draft).toEqual(before)
    for (const { id } of review.pendingIds) next.singles[id] = { id, action: 'include' }
    const products = reviewedProducts(next)
    expect(products.find((p) => p.id === '9')?.hh).toBe(true)
    expect(products.map((p) => p.id).sort()).toEqual(['1', '10', '2', '3', '4', '5', '6', '7', '8', '9'])
  })

  it('retains every ProductID once across automatic, duplicate, manual, quantity and inclusion decisions', () => {
    const draft = compare(
      ['A >> Twin,2', 'A >> Twin,5', 'Old >> Moved,4', 'A >> Stock,9', 'A >> Original,8'],
      ['03,A,Twin,5', '007,A,Twin,2', '2,New,Moved,4', '4,A,Stock,-1', '8,A,Renamed,3', '12,A,New,0'],
    )
    draft.pairs[6] = { row: 6, id: '8', source: 'reorder' }
    const ready = applyBulk(applyBulk(draft, 'inventory'), 'include')
    expect(reviewDraft(ready)).toMatchObject({ remaining: 0, included: 6 })
    const products = reviewedProducts(ready)
    expect(products).toHaveLength(6)
    expect(Object.fromEntries(products.map((p) => [p.id, p.expected]))).toEqual({
      '03': 5,
      '007': 2,
      '2': 4,
      '4': 9,
      '8': 3,
      '12': 0,
    })
    expect(products.find((p) => p.id === '007')).toMatchObject({ codes: ['001'], sku: 'SKU-1' })
  })
})

describe('filtered ReorderList detection', () => {
  const inventory = (size: number) => Array.from({ length: size }, (_, i) => 'A >> Game ' + i + ',1')
  const reorder = (size: number) => Array.from({ length: size }, (_, i) => [i + 1, 'A', 'Game ' + i, 1].join(','))

  it.each([
    { rows: 100, ids: 81, filtered: false },
    { rows: 200, ids: 180, filtered: true },
    { rows: 201, ids: 181, filtered: false },
    { rows: 210, ids: 189, filtered: true },
    { rows: 100, ids: 140, filtered: false },
  ])('counts automatic matches in the denominator for $rows inventory rows and $ids IDs', ({ rows, ids, filtered }) => {
    const { data } = compare(inventory(rows), reorder(ids))
    expect(isLikelyFilteredReorder(data)).toBe(filtered)
  })

  it.each([
    { rows: 100, missing: 20 },
    { rows: 201, missing: 21 },
  ])('requires both thresholds for each signal independently at $rows rows', ({ rows, missing }) => {
    // Enough unmatched names, but an extra ReorderList product narrows the actual ID gap.
    const extra = compare(inventory(rows), [...reorder(rows - missing), '901,A,New product,2'])
    expect(extra.data.inventory.filter((row) => !row.candidateIds.length)).toHaveLength(missing)
    expect(isLikelyFilteredReorder(extra.data)).toBe(false)

    // The ID gap qualifies, but two inventory rows compete for a single candidate.
    const shared = compare(
      [...inventory(rows - 2), 'A >> Twin,1', 'A >> Twin,1'],
      [...reorder(rows - missing - 1), '902,A,Twin,1'],
    )
    expect(shared.data.inventory.filter((row) => !row.candidateIds.length)).toHaveLength(missing - 1)
    expect(isLikelyFilteredReorder(shared.data)).toBe(false)
  })

  it('ignores excluded non-stock rows and IDs when measuring the gap and its percentage', () => {
    const { data } = compare(
      [...inventory(200), ...Array(50).fill('Events >> Admission,1')],
      [...reorder(180), ...Array.from({ length: 25 }, (_, i) => [501 + i, 'Club Memberships', 'Pass', 1].join(','))],
    )
    expect(data).toMatchObject({ excludedInventory: 50, excluded: 25 })
    expect(isLikelyFilteredReorder(data)).toBe(true)
  })

  it('allows many changed quantities and ambiguous duplicates when the ID count is complete', () => {
    const draft = compare(
      [...inventory(40), ...Array(25).fill('A >> Twin,1')],
      [
        ...Array.from({ length: 40 }, (_, i) => [i + 1, 'A', 'Game ' + i, 2].join(',')),
        ...Array.from({ length: 25 }, (_, i) => [101 + i, 'A', 'Twin', 2].join(',')),
      ],
    )
    const review = reviewDraft(draft)
    expect(review.quantities).toHaveLength(40)
    expect(review.manual).toHaveLength(25)
    expect(review.manual.every((row) => row.candidateIds.length === 25)).toBe(true)
    expect(inspectCatalog(draft.data).manyDifferences).toBe(true)
    expect(isLikelyFilteredReorder(draft.data)).toBe(false)
  })

  it('detects a short export before and after upgrading a legacy comparison with saved exclusions', () => {
    const saved = compare(inventory(200), reorder(180))
    delete saved.data.matchSummary
    saved.pairs[182] = { row: 182, id: null }
    expect(isLikelyFilteredReorder(saved.data)).toBe(true)
    const restored = prepareDraft(saved)
    expect(restored.pairs[182]).toEqual(saved.pairs[182])
    expect(isLikelyFilteredReorder(restored.data)).toBe(true)
  })
})

describe('comparison warnings', () => {
  it('flags differing export ranges only when both filenames contain a recognizable range', () => {
    expect(differentDates(['InventoryReport1111-1112.csv', 'ReorderList_1112-1113 (1).csv'])).toBe(true)
    expect(differentDates(['inventoryreport-1111-1112.csv', 'REORDERLIST 1111-1112.csv'])).toBe(false)
    expect(differentDates(['InventoryReport.csv', 'ReorderList1111-1112.csv'])).toBe(false)
    expect(differentDates(['InventoryReport1111-1112.csv', 'ReorderList1112-11131.csv'])).toBe(false)
  })

  it.each([
    { size: 100, changes: 19, warning: false },
    { size: 200, changes: 20, warning: true },
    { size: 201, changes: 20, warning: false },
  ])(
    'counts a moved item and each changed pair once for $changes of $size products',
    ({ size, changes, warning }) => {
      const names = Array.from({ length: size }, (_, i) => 'Game ' + i)
      const { data } = compare(
        names.map((name) => 'A >> ' + name + ',1'),
        names.map((name, i) => [i + 1, i === 0 ? 'B' : 'A', name, i > 0 && i < changes ? 2 : 1].join(',')),
      )
      expect(data.matchSummary?.moved).toBe(1)
      expect(inspectCatalog(data).manyDifferences).toBe(warning)
    },
  )
})
