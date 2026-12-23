import { describe, expect, it } from 'vitest'
import { parseCatalog } from './catalog'
import {
  applyBulk,
  differentDates,
  inspectCatalog,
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
