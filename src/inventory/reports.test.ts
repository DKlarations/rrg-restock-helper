import ExcelJS from 'exceljs'
import Papa from 'papaparse'
import { describe, expect, it } from 'vitest'
import { inventoryPdf } from './inventoryPdf'
import { inventoryWorkbook } from './inventoryWorkbook'
import { createInventory, replay } from './model.mjs'
import { snapshotCsv, summarize } from './reports'
import { countRows } from './review'
import type { Product } from './types'

const now = new Date('2026-11-13T00:30:00Z')
function fixture(heldLocation = 'Hidey Hole') {
  const labels = ['A, "B"', 'A, "B"', 'Missing', 'Negative', 'Found negative', 'Unexpected', 'Short', '[HH] Held']
  const products: Product[] = [3, 0, 1, -2, -1, 0, 5, 2].map((expected, i) => ({
    id: '00' + i,
    name: labels[i],
    category: 'Board Games >> A >> Games',
    price: i === 1 ? 0 : 10,
    cost: i === 1 ? 0 : 2.5,
    expected,
    sku: '000012',
    codes: ['000987'],
    hh: i === 7,
    reserved: 1,
  }))
  const state = createInventory(products)
  state.locations = ['Upstairs', 'Downstairs', heldLocation]
  const base = { at: now.getTime(), by: 'JD', device: 'tablet' }
  replay(state, {
    ...base,
    type: 'scan',
    id: 'first',
    product: '000',
    location: 'Upstairs',
    quantity: 1,
    code: '0001',
    learn: true,
  })
  replay(state, { ...base, type: 'edit', id: 'edit', target: 'first', quantity: 3, previous: 1 })
  for (const id of ['000', '004', '005', '006', '007']) {
    replay(state, {
      ...base,
      type: 'scan',
      id,
      product: id,
      location: id === '007' ? heldLocation : 'Downstairs',
      quantity: id === '007' || id === '005' ? 2 : 1,
    })
  }
  replay(state, { ...base, type: 'approve', id: 'confirm', zero: true, ids: ['002'] })
  replay(state, { ...base, type: 'approve', id: 'review', zero: false, ids: ['000', '003', '004', '005', '006'] })
  state.stage = 'Completed'
  return { rows: countRows(state), state }
}

describe('inventory reporting', () => {
  it('separates missing, negative and unexpected products, with signed and absolute changes', () => {
    const { rows } = fixture()
    expect(summarize(rows)).toMatchObject({
      positive: 4,
      expected: 8,
      counted: 10,
      seen: 5,
      matches: 2,
      missing: 1,
      shortages: 1,
      excess: 1,
      unexpected: 1,
      negative: 2,
      open: 0,
      zeroCost: 1,
      zeroPrice: 1,
      added: 7,
      removed: 5,
      net: 2,
      gross: 12,
      cost: { expected: 20, counted: 25, added: 17.5, removed: 12.5, gross: 30, net: 5 },
      retail: { expected: 80, counted: 100, added: 70, removed: 50, gross: 120, net: 20 },
    })
  })

  it('exports a complete, absolute Grindless snapshot with distinct IDs, exact path syntax and unchanged zeros', () => {
    const { rows, state } = fixture()
    const csv = snapshotCsv(rows, state, false)
    expect(csv.split('\r\n')[0]).toBe('ProductID,Category,Product Name,Stock')
    const result = Papa.parse<string[]>(csv).data
    expect(result).toHaveLength(rows.length + 1)
    expect(result[1]).toEqual(['000', 'Board Games ->A ->Games', 'A, "B"', '4'])
    expect(result[2]).toEqual(['001', 'Board Games ->A ->Games', 'A, "B"', '0'])
    expect(result.slice(1).map((line) => line[3])).toEqual(['4', '0', '0', '0', '1', '2', '1', '2'])
    expect(new Set(result.slice(1).map((line) => line[0])).size).toBe(state.products.size)
  })

  it('blocks partial, duplicate, stale, unresolved and unlocked stock exports and keeps practice data non-importable', () => {
    const { rows, state } = fixture()
    expect(() => snapshotCsv(rows.slice(1), state, false)).toThrow(/every ProductID/)
    expect(() => snapshotCsv([rows[1], ...rows.slice(1)], state, false)).toThrow(/repeated/)
    expect(() => snapshotCsv([{ ...rows[0], total: 30 }, ...rows.slice(1)], state, false)).toThrow(/locked count/)
    const csv = snapshotCsv(rows, state, true)
    expect(csv).toMatch(/^PRACTICE ONLY/)
    expect(csv).not.toContain('ProductID')
    expect(
      Papa.parse<string[]>(csv)
        .data.slice(1)
        .every((row) => row[0].startsWith('PRACTICE-')),
    ).toBe(true)
    state.approved.delete('002')
    expect(() => snapshotCsv(rows, state, false)).toThrow(/locked count/)
    state.stage = 'Final Review'
    expect(() => snapshotCsv(rows, state, false)).toThrow(/lock/)
  })

  it('round-trips the full workbook with text identifiers, edited activity, filters, distinct locations and practice labeling', async () => {
    const { rows, state } = fixture()
    state.stage = 'Reconciliation'
    const book = inventoryWorkbook(rows, state, true, now)
    const saved = new ExcelJS.Workbook()
    await saved.xlsx.load(await book.xlsx.writeBuffer())
    expect(saved.worksheets.map((s) => s.name)).toEqual([
      'Summary',
      'Full Inventory',
      'Discrepancies',
      'Missing Inventory',
      'Previously Negative',
      'Unexpected Stock',
      'Upstairs',
      'Downstairs',
      'Hidey Hole',
      'Barcode Corrections',
      'Employee Activity',
    ])
    for (const sheet of saved.worksheets) {
      expect(sheet.getCell('A1').value).toMatch(/PRACTICE.*Reconciliation/)
      expect(sheet.views[0].state).toBe('frozen')
      if (sheet.name !== 'Summary') expect(sheet.autoFilter).toBeTruthy()
    }
    const full = saved.getWorksheet('Full Inventory')!
    expect(full.rowCount).toBe(rows.length + 2)
    expect(full.getCell('A3').value).toBe('000')
    expect(full.getCell('O3').value).toBe('000012')
    expect(full.getCell('P3').value).toBe('000987')
    expect(full.getCell('Q3').value).toBe(3)
    expect(full.getCell('R3').value).toBe(1)
    expect(saved.getWorksheet('Discrepancies')!.rowCount).toBe(8)
    expect(saved.getWorksheet('Missing Inventory')!.getCell('A3').value).toBe('002')
    expect(saved.getWorksheet('Previously Negative')!.rowCount).toBe(4)
    expect(saved.getWorksheet('Unexpected Stock')!.getCell('A3').value).toBe('005')
    expect(saved.getWorksheet('Hidey Hole')!.getCell('A3').value).toBe('007')
    expect(saved.getWorksheet('Barcode Corrections')!.getCell('A3').value).toBe('0001')
    expect(saved.getWorksheet('Employee Activity')!.getCell('I3').value).toBe(3)
  })

  it('supports renamed and custom locations without invalid or duplicate worksheet names', () => {
    const { rows, state } = fixture()
    state.locations = ['Hidey Hole', 'A/B', 'A:B', 'Summary', 'A department longer than Excel supports']
    const book = inventoryWorkbook(rows, state, false, now)
    const names = book.worksheets.map((sheet) => sheet.name.toLowerCase())
    expect(new Set(names).size).toBe(names.length)
    expect(names.every((name) => name.length <= 31)).toBe(true)
    expect(names).toContain('summary (2)')
  })

  it('exports Hidey Hole stock by its actual counting location when there is no dedicated location', () => {
    const { state, rows } = fixture('Stockroom')
    const book = inventoryWorkbook(rows, state, false, now)
    expect(book.getWorksheet('Hidey Hole')).toBeUndefined()
    expect(book.getWorksheet('Stockroom')!.getCell('A3').value).toBe('007')
    expect(book.getWorksheet('Stockroom')!.getCell('D3').value).toBe(2)
    expect(Papa.parse<string[]>(snapshotCsv(rows, state, false)).data).toContainEqual([
      '007', 'Board Games ->A ->Games', '[HH] Held', '2',
    ])
  })

  it('generates one letter-size management summary for in-progress counts', () => {
    const { state, rows } = fixture()
    state.stage = 'Counting'
    const pdf = inventoryPdf(rows, state, true, now)
    expect(pdf.getNumberOfPages()).toBe(1)
    expect(pdf.internal.pageSize.getWidth()).toBe(612)
    expect(pdf.output()).toMatch(/PRACTICE/)
  })
})
