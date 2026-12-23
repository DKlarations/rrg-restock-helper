import ExcelJS, { type Row, type Worksheet } from 'exceljs'
import { hideyHoleLocation } from './model.mjs'
import { centralTime, changes, summarize } from './reports'
import type { CountRow, InvEvent, InventoryState } from './types'

type Column = [title: string, width: number, format?: string]
const money = '"$"#,##0.00;[Red]("$"#,##0.00)'
const text = '@'
const ink = 'FF23354A'
const teal = 'FF17695E'
const orange = 'FF94390D'

function band(row: Row, color: string, size = 11) {
  row.height = size + 12
  row.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } }
    cell.font = { name: 'Calibri', size, bold: true, color: { argb: 'FFFFFFFF' } }
    cell.alignment = { vertical: 'middle', indent: 1 }
  })
}

function locationTitle(location: string, used: Set<string>) {
  const safe =
    location
      .replace(/[\\/:?*[\]]/g, ' ')
      .trim()
      .replace(/^'+|'+$/g, '') || 'Location'
  let name = safe.slice(0, 31)
  let suffix = 1
  while (used.has(name.toLowerCase())) {
    const end = ' (' + ++suffix + ')'
    name = safe.slice(0, 31 - end.length) + end
  }
  used.add(name.toLowerCase())
  return name
}

function logActivity(activity: Worksheet, corrections: Worksheet, state: InventoryState, event: InvEvent) {
  const scan = event.type === 'edit' ? state.scans[event.target] : event.type === 'scan' ? event : undefined
  const product = state.products.get(event.type === 'correct' ? event.product : (scan?.product ?? ''))
  const date = centralTime.format(event.at)
  const location = event.type === 'correct' ? event.location : scan?.location
  let detail = ''
  switch (event.type) {
    case 'stage':
      detail = event.stage
      break
    case 'locations':
      detail = event.locations.join(', ')
      break
    case 'area':
      detail = event.name + ' / ' + event.status
      break
    case 'retire':
      detail = event.target + ' / ' + event.note
      break
    case 'approve':
      detail = (event.zero ? 'Confirmed zero for ' : 'Approved ') + event.ids.join(', ')
      break
  }
  if (event.type === 'scan' && event.learn && event.code && product) {
    corrections.addRow([
      event.code,
      product.id,
      product.name,
      product.category,
      product.sku,
      product.codes.join(' '),
      event.by,
      date,
      event.location,
      state.quantities[event.id],
    ])
    detail = 'Barcode linked for this count'
  }
  activity.addRow([
    date,
    event.by,
    event.type,
    product?.id,
    product?.name,
    location,
    'previous' in event ? event.previous : undefined,
    'quantity' in event ? event.quantity : undefined,
    scan && state.quantities[scan.id],
    scan?.code,
    detail,
    event.device,
  ])
}

export function inventoryWorkbook(rows: CountRow[], state: InventoryState, practice: boolean, now: Date) {
  const book = new ExcelJS.Workbook()
  book.creator = 'Red Raccoon Games'
  book.created = now
  const timestamp = centralTime.format(now) + ' CT'
  const heading = (practice ? 'PRACTICE  /  ' : '') + state.stage + '     •     ' + timestamp
  function sheet(name: string, columns: Column[], frozen = 1) {
    const page = book.addWorksheet(name, {
      views: [{ state: 'frozen', xSplit: frozen, ySplit: 2 }],
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:2' },
    })
    page.columns = columns.map(([, width, numFmt]) => ({
      width,
      style: {
        ...(numFmt && { numFmt }),
        ...(width >= 22 && { alignment: { wrapText: true } }),
      },
    }))
    const title = page.addRow([heading + '     /     ' + name])
    page.mergeCells(1, 1, 1, columns.length)
    band(title, practice ? orange : ink, 13)
    band(page.addRow(columns.map(([title]) => title)), teal)
    return page
  }

  const summary = sheet(
    'Summary',
    [
      ['Measure', 42],
      ['Quantity', 20],
      ['Retail', 20, money],
      ['Cost', 20, money],
    ],
    0,
  )
  const metrics = summarize(rows)
  for (const [key, label] of changes) summary.addRow([label, metrics[key], metrics.retail[key], metrics.cost[key]])
  band(summary.addRow(['Product review', 'Products', ' ', ' ']), ink)
  for (const pair of [
    ['Full inventory', rows.length],
    ['Originally positive', metrics.positive],
    ['Counted above zero', metrics.seen],
    ['Exact matches', metrics.matches],
    ['Missing inventory', metrics.missing],
    ['Partial shortages', metrics.shortages],
    ['Excess', metrics.excess],
    ['Previously negative', metrics.negative],
    ['Unexpected stock', metrics.unexpected],
    ['Awaiting review', metrics.open],
    ['Zero or missing unit cost', metrics.zeroCost],
    ['Zero or missing price', metrics.zeroPrice],
  ])
    summary.addRow(pair)
  band(summary.addRow(['Count locations', 'Units', ' ', ' ']), ink)
  for (const location of state.locations) {
    summary.addRow([location, rows.reduce((sum, row) => sum + (row.counts[location] ?? 0), 0)])
  }
  for (const note of [
    ...(state.stage !== 'Completed'
      ? ['This count is still open. Uncounted products appear as zero until counted.']
      : []),
    'Gross change adds increases and decreases. Net change subtracts decreases from increases.',
    'Starting quantities include negative balances. Reserved quantities are shown separately.',
    'Products without a price or cost contribute zero to that valuation. Check coverage before using totals.',
  ]) {
    const row = summary.addRow([note])
    summary.mergeCells(row.number, 1, row.number, 4)
    row.height = 28
    row.getCell(1).alignment = { wrapText: true, vertical: 'middle' }
    row.getCell(1).font = { italic: true, color: { argb: ink } }
  }

  const identity: Column[] = [
    ['ProductID', 17, text],
    ['Product Name', 53],
    ['Category', 35],
  ]
  const review: Column[] = [
    ...identity,
    ['Expected', 15],
    ['Counted', 15],
    ['Difference', 15],
    ['Status', 24],
    ['Review', 17],
    ['Retail change', 19, money],
    ['Cost change', 18, money],
    ['Employees', 24],
  ]
  const full = sheet(
    'Full Inventory',
    [
      ...review,
      ['Price', 14, money],
      ['Unit cost', 14, money],
      ['Reserved', 14],
      ['SKU', 22, text],
      ['UPCs', 33, text],
      ...state.locations.map((l): Column => [l, Math.max(18, l.length + 7)]),
    ],
    2,
  )
  const discrepancies = sheet('Discrepancies', review, 2)
  const missing = sheet('Missing Inventory', review, 2)
  const negative = sheet('Previously Negative', review, 2)
  const unexpected = sheet('Unexpected Stock', review, 2)
  const used = new Set([
    ...book.worksheets.map((page) => page.name.toLowerCase()),
    'employee activity',
    'barcode corrections',
    'history',
  ])
  const separate = hideyHoleLocation(state.locations)
  const locations = state.locations.map((location) => ({
    location,
    page: sheet(
      locationTitle(location, used),
      [...identity, ['Here', 12], ['All locations', 18], ['Expected', 15], ['SKU', 22, text]],
      2,
    ),
  }))

  for (const { product: p, total, counts, status, approved, employees } of rows) {
    const delta = total - p.expected
    const row = [
      p.id,
      p.name,
      p.category,
      p.expected,
      total,
      delta,
      status,
      delta === 0 ? 'Matched' : approved ? 'Approved' : 'Pending',
      delta * p.price,
      delta * p.cost,
      employees.join(', '),
    ]
    full.addRow([
      ...row,
      p.price,
      p.cost,
      p.reserved,
      p.sku,
      p.codes.join(' '),
      ...locations.map(({ location }) => counts[location] ?? 0),
    ])
    if (delta !== 0) discrepancies.addRow(row)
    if (p.expected > 0 && total === 0) missing.addRow(row)
    if (p.expected < 0) negative.addRow(row)
    if (p.expected === 0 && total > 0) unexpected.addRow(row)
    for (const { location, page } of locations) {
      const here = counts[location] ?? 0
      if (here > 0 || (location === separate && p.hh)) {
        page.addRow([p.id, p.name, p.category, here, total, p.expected, p.sku])
      }
    }
  }
  const corrections = sheet('Barcode Corrections', [
    ['Scanned code', 26, text],
    ...identity,
    ['SKU', 22, text],
    ['Original UPCs', 33, text],
    ['Employee', 16],
    ['Time (CT)', 29],
    ['Location', 19],
    ['Final scan qty', 19],
  ])
  const activity = sheet('Employee Activity', [
    ['Time (CT)', 29],
    ['Employee', 16],
    ['Action', 15],
    ['ProductID', 17, text],
    ['Product Name', 48],
    ['Location', 19],
    ['Previous', 15],
    ['Entered', 15],
    ['Final scan qty', 19],
    ['Scanned code', 25, text],
    ['Details', 42],
    ['Device', 36, text],
  ])
  for (const event of state.events) logActivity(activity, corrections, state, event)
  for (const page of book.worksheets) {
    if (page !== summary)
      page.autoFilter = { from: { row: 2, column: 1 }, to: { row: page.rowCount, column: page.columnCount } }
  }
  return book
}
