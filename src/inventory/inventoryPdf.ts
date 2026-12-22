import { jsPDF } from 'jspdf'
import { centralTime, changes, summarize } from './reports'
import type { CountRow, InventoryState } from './types'

const ink = '#203347'
const muted = '#465F72'
const teal = '#126354'
const red = '#9D322D'
const ivory = '#F0F5F5'
const count = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 })
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export function inventoryPdf(rows: CountRow[], state: InventoryState, practice: boolean, now: Date) {
  const pdf = new jsPDF({ unit: 'pt', format: 'letter', compress: true })
  const metrics = summarize(rows)
  const generated = centralTime.format(now) + ' CT'
  const title = (practice ? 'PRACTICE  /  ' : '') + 'Inventory summary'
  pdf.setProperties({ title, author: 'Red Raccoon Games' })

  function text(
    value: string,
    x: number,
    y: number,
    size: number,
    color = ink,
    bold = false,
    right = false,
    width = 540,
  ) {
    pdf
      .setFont('helvetica', bold ? 'bold' : 'normal')
      .setFontSize(size)
      .setTextColor(color)
    while (size > 7 && pdf.getTextWidth(value) > width) pdf.setFontSize(--size)
    let clipped = value
    while (clipped && pdf.getTextWidth(clipped + '...') > width && pdf.getTextWidth(value) > width)
      clipped = clipped.slice(0, -1)
    pdf.text(clipped === value ? value : clipped + '...', x, y, { align: right ? 'right' : 'left' })
  }
  function fill(x: number, y: number, w: number, h: number, color: string) {
    pdf.setFillColor(color).rect(x, y, w, h, 'F')
  }
  function line(y: number) {
    pdf.setDrawColor('#CEDCDE').setLineWidth(0.8).line(36, y, 576, y)
  }

  fill(0, 0, 612, 105, ink)
  fill(0, 0, 7, 105, practice ? '#F49A51' : '#DD5D4D')
  text('RED RACCOON GAMES    /    RESTOCKULATOR', 36, 31, 10, '#C1DFE2', true)
  text(state.stage.toUpperCase(), 576, 31, 10, '#FFFFFF', true, true)
  text(title, 36, 73, 24, '#FFFFFF', true, false, 365)
  text(generated, 576, 73, 9, '#FFFFFF', false, true, 165)

  const kpis = [
    ['PRODUCTS', rows.length],
    ['COUNTED UNITS', metrics.counted],
    ['AWAITING REVIEW', metrics.open],
  ] as const
  kpis.forEach(([label, value], index) => {
    const x = 36 + index * 184
    text(label, x, 137, 9, muted, true)
    text(count.format(value), x, 166, 23, index === 2 && value ? red : ink, true, false, 170)
  })
  const found = metrics.positive - metrics.missing
  fill(36, 182, 540, 6, '#E2EBEC')
  if (found) fill(36, 182, (540 * found) / metrics.positive, 6, teal)
  const progress = metrics.positive
    ? count.format(found) + ' of ' + count.format(metrics.positive) + ' products with positive starting stock found'
    : 'No products had positive starting stock.'
  text(progress, 36, 205, 10, muted, false, false, 440)
  if (metrics.positive) text(((100 * found) / metrics.positive).toFixed(1) + '%', 576, 205, 10, teal, true, true)

  text('Stock and valuation', 36, 240, 15, ink, true)
  fill(36, 252, 540, 24, teal)
  const ends = [289, 425, 566]
  text('Measure', 46, 268, 10, '#FFFFFF', true)
  const measures = ['Units', 'Retail', 'Cost']
  measures.forEach((label, i) => text(label, ends[i], 268, 10, '#FFFFFF', true, true))
  changes.forEach(([key, label], index) => {
    const y = 276 + index * 25
    const important = key === 'net' || key === 'gross'
    if (index % 2) fill(36, y, 540, 25, ivory)
    text(label, 46, y + 17, 10, ink, important)
    const values = [
      count.format(metrics[key]),
      dollars.format(metrics.retail[key]),
      dollars.format(metrics.cost[key]),
    ]
    values.forEach((value, i) => text(value, ends[i], y + 17, 10, ink, important, true, i ? 125 : 100))
  })
  line(426)
  text(
    'Gross change adds increases and decreases. Net change is the physical count less the starting stock.',
    36,
    443,
    9,
    muted,
  )

  function list(title: string, values: [string, number][], x: number) {
    text(title, x, 477, 14, ink, true)
    values.forEach(([label, value], i) => {
      const y = 489 + i * 21
      if (!(i % 2)) fill(x, y, 258, 21, ivory)
      text(label, x + 8, y + 14, 10, muted, false, false, 161)
      text(count.format(value), x + 250, y + 14, 10, ink, true, true, 78)
    })
  }
  list(
    'Products by result',
    [
      ['Exact matches', metrics.matches],
      ['Missing inventory', metrics.missing],
      ['Partial shortages', metrics.shortages],
      ['Excess', metrics.excess],
      ['Previously negative', metrics.negative],
      ['Unexpected stock', metrics.unexpected],
    ],
    36,
  )
  const locations: [string, number][] = state.locations.map((location) => [
    location,
    rows.reduce((sum, row) => sum + (row.counts[location] ?? 0), 0),
  ])
  if (locations.length > 6) {
    const other = locations.splice(5)
    locations.push(['Other locations (' + other.length + ')', other.reduce((sum, [, n]) => sum + n, 0)])
  }
  list('Units by location', locations, 318)

  line(637)
  text('Reading this count', 36, 662, 12, ink, true)
  text(
    state.stage === 'Completed'
      ? 'This count is locked. Approved differences are included in the physical totals.'
      : 'This count is still open. Products awaiting a count appear as zero and can change the totals.',
    36,
    682,
    10,
    state.stage === 'Completed' ? muted : red,
    true,
  )
  text(
    count.format(metrics.zeroCost) +
      ' products have zero or missing cost. ' +
      count.format(metrics.zeroPrice) +
      ' have zero or missing price.',
    36,
    700,
    10,
    muted,
  )
  text(
    'These values contribute $0 to the affected totals. Reserved quantities are shown separately in the workbook.',
    36,
    718,
    10,
    muted,
  )
  line(742)
  text(
    practice ? 'PRACTICE ONLY  /  DO NOT UPLOAD' : 'RED RACCOON GAMES  /  INVENTORY',
    36,
    763,
    9,
    practice ? red : muted,
    true,
  )
  text('1  /  1', 576, 763, 9, muted, true, true)
  return pdf
}
