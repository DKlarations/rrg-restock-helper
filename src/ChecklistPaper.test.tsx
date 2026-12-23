// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import ChecklistPaper from './ChecklistPaper'
import { checklistPartLines } from './lib/checklistLines'
import type { ChecklistRow, ChecklistRun } from './lib/checklistTypes'
import { DEFAULT_SETTINGS } from './lib/restock'

afterEach(cleanup)

// Saved rows have no displayed line number. Their IDs and annotations remain the entry record.
function savedRow(item: string, section: ChecklistRow['section'], part = 1, unchecked = false): ChecklistRow {
  return {
    id: `${section}:${item}`, key: item.toLowerCase(), item, section, part, unchecked,
    categories: ['Games'], categoryLabel: 'Games', currentStock: 3, qtySold: 1,
    qtyToPull: 1, firstSeen: 0, isMiscOrSingle: false, age: 0, detail: '', note: '',
  }
}

function savedRun(split: boolean): ChecklistRun {
  const otherPart = split ? 2 : 1
  return {
    id: 'stored', kind: 'regular', printedAt: '2026-12-03T15:00:00Z', parts: otherPart,
    rows: [
      savedRow('Unreviewed follow-up', 'follow', 1, true), savedRow('Other verify', 'verify', otherPart),
      savedRow('Regular', 'regular'), savedRow('Other regular', 'regular', otherPart),
      { ...savedRow('Follow-up', 'follow'), age: 2, note: 'Look by the till' }, savedRow('Verify', 'verify'),
    ],
    results: {}, settings: { ...DEFAULT_SETTINGS, splitReport: split }, note: '', handoffNotes: ['Check the upstairs bins'],
    closed: true, consumed: false, inventoryFileName: 'inventory.csv', salesFileNames: ['sales.csv'], repeatContext: null, repeatErrors: [],
  }
}

describe('printed checklist line numbers', () => {
  it('shows optional checks once inside the assigned follow-up without altering totals, lines or reprints', () => {
    const run = savedRun(true)
    const {container, rerender} = render(<ChecklistPaper run={run} />)
    const work = () => Array.from(container.querySelectorAll('.paper-line-number,.report-summary-strip,.split-part-heading'), node => node.textContent)
    const before = work()
    run.inventoryChecks = [
      {id:'one',item:'Azul',category:'Games',quantity:2,reason:'shipment',stock:6,part:2},
      {id:'two',item:'Root',category:'Games',quantity:3,reason:'shortage',stock:null,part:2},
    ]
    rerender(<ChecklistPaper run={run} />)
    expect(work()).toEqual(before)
    expect(container.querySelectorAll('.paper-inventory')).toHaveLength(1)
    const section = container.querySelectorAll('.split-report-part')[1].querySelector('.paper-follow-section .paper-inventory')!
    expect(section.textContent).toContain('Inventory Check Needed')
    expect(section.textContent).toContain('No pull required')
    expect(section.querySelectorAll('.pull-checkbox,.paper-line-number')).toHaveLength(0)
    expect(section.querySelectorAll('th[scope="rowgroup"]')).toHaveLength(1)
    expect([...section.querySelectorAll('tbody td')].map(cell => cell.textContent)).toEqual([
      'Azul Restocked from a shipment. Check the original stock.', '2', '6',
      'Root Confirmed shortage. Check the listed balance.', '3', 'Unknown',
    ])
    const snapshot = section.outerHTML
    rerender(<ChecklistPaper run={JSON.parse(JSON.stringify(run))} />)
    expect(container.querySelector('.paper-inventory')!.outerHTML).toBe(snapshot)
    rerender(<ChecklistPaper run={{...run,rows:[],handoffNotes:[],settings:{...run.settings,showCategoryHeadings:false}}} />)
    expect(container.querySelector('.empty-report')).toBeNull()
    expect(container.querySelector('.paper-inventory th[scope="rowgroup"]')).toBeNull()
    expect(container.querySelectorAll('.verify-section')).toHaveLength(2)
  })

  it.each([false, true])('uses desk order across sections and notes when split is %s', split => {
    const run = savedRun(split)
    const original = JSON.stringify(run)
    const { container } = render(<ChecklistPaper run={run} />)
    const parts = [...container.querySelectorAll('.report-part, .split-report-part')]
    const expected = split
      ? [['Regular','Follow-up','Unreviewed follow-up','Verify'], ['Other regular','Other verify']]
      : [['Regular','Other regular','Follow-up','Unreviewed follow-up','Other verify','Verify']]
    expect(parts).toHaveLength(expected.length)
    for (const [index, element] of parts.entries()) {
      const desk = checklistPartLines(run.rows, index + 1)
      const rows = [...element.querySelectorAll('.report-row:not(.report-table-header)')]
      expect(desk.ordered.map(row => row.item)).toEqual(expected[index])
      expect(rows.map(row => row.querySelector('.report-item-name')?.firstChild?.textContent)).toEqual(expected[index])
      expect(rows.map(row => row.querySelector('.paper-line-number')?.textContent)).toEqual(
        expected[index].map((_, i) => String(i + 1).padStart(2, '0')),
      )
      expect(rows.map(row => row.querySelector('.paper-line-number')?.textContent)).toEqual(
        desk.ordered.map(row => desk.lineNumbers.get(row.id)),
      )
      expect(element.querySelectorAll('.pull-checkbox')).toHaveLength(rows.length)
      expect(element.querySelectorAll('.paper-count, .paper-legend')).toHaveLength(0)
      expect([...element.querySelectorAll('.report-table-header span')].some(cell => cell.textContent === 'Found')).toBe(false)
    }
    expect(container.querySelector('.paper-item-note')?.textContent).toContain('Look by the till')
    expect(container.querySelector('.paper-handoff')?.textContent).toContain('Check the upstairs bins')
    expect(container.querySelector('.report-item-name sub')?.textContent).toBe('2')
    expect(JSON.stringify(run)).toBe(original)
  })

  it('preserves printed numbers past 99 on a saved Additional reprint, including completed lines', () => {
    const run = savedRun(true)
    run.kind = 'additional'
    run.settings = { ...run.settings, printVerifyStock: false, showCategoryHeadings: false }
    run.rows = [
      savedRow('Verify zero stock', 'verify'),
      ...Array.from({ length: 1000 }, (_, index) => savedRow(`Pull ${index + 1}`, 'regular')),
      savedRow('First line in next part', 'regular', 2),
    ]
    const view = render(<ChecklistPaper run={run} />)
    const readParts = () => Array.from(view.container.querySelectorAll('.split-report-part'), part =>
      Array.from(part.querySelectorAll('.paper-line-number'), cell =>
        [cell.textContent, cell.parentElement!.querySelector('.report-item-name')!.textContent]))
    const original = readParts()
    expect(original[0].slice(98, 100)).toEqual([['99', 'Pull 99'], ['100', 'Pull 100']])
    expect(original[0].slice(998)).toEqual([['999', 'Pull 999'], ['1000', 'Pull 1000'], ['1001', 'Verify zero stock']])
    expect(original[1]).toEqual([['01', 'First line in next part']])

    const saved: ChecklistRun = JSON.parse(JSON.stringify(run))
    saved.results[saved.rows[1].id] = { status: 'found', count: 1, note: 'Found at opening' }
    saved.results[saved.rows[0].id] = { status: 'out', count: 0, note: '' }
    view.rerender(<ChecklistPaper run={saved} />)
    expect(readParts()).toEqual(original)
    for (const [index, paper] of original.entries()) {
      const { ordered, lineNumbers } = checklistPartLines(saved.rows, index + 1)
      expect(ordered.map(row => [lineNumbers.get(row.id), row.item])).toEqual(paper)
    }
  })
})

it('prints only staff notes beside item names across all three sections', () => {
  const run = savedRun(false)
  run.rows = (['regular', 'follow', 'verify'] as const).map(section => ({
    ...savedRow(section, section), age: 2,
    detail: 'Generated carry-forward detail', note: section === 'verify' ? '  \n ' : 'Check upstairs.\n  Ask Robin.',
  }))
  const snapshot = JSON.stringify(run)
  const { container } = render(<ChecklistPaper run={run} />)
  expect(container.textContent).not.toContain('Generated carry-forward detail')
  const cells = [...container.querySelectorAll('.paper-item-cell')]
  expect(cells.map(cell => cell.textContent)).toEqual([
    'regular2 Note · Check upstairs. Ask Robin.', 'follow2 Note · Check upstairs. Ask Robin.', 'verify2',
  ])
  for (const cell of cells.slice(0, 2)) {
    expect(cell.querySelector('.report-item-name')?.nextElementSibling?.className).toBe('paper-item-note')
  }
  expect(container.querySelector('.paper-handoff')?.textContent).toContain('Check the upstairs bins')
  expect(JSON.stringify(run)).toBe(snapshot)
})

it.each(['regular', 'additional'] as const)('prints Verify Stock on a %s sheet with no verification work', kind => {
  const run = savedRun(false)
  run.kind = kind
  run.rows = [savedRow('Pull only', 'regular')]
  run.settings.printVerifyStock = false
  const { container } = render(<ChecklistPaper run={run} />)
  const section = container.querySelector('.verify-section')!
  expect(section.querySelector('h3')?.textContent).toBe('VERIFY STOCK')
  expect(section.textContent).toContain('No items to verify.')
  expect(section.querySelector('.report-row')).toBeNull()
})

it('prints a Verify Stock section in each split part and lists each verification item only in its assigned part', () => {
  const run = savedRun(true)
  run.rows = [savedRow('Pull only', 'regular'), savedRow('Check me', 'verify', 2)]
  run.settings.printVerifyStock = false
  const { container } = render(<ChecklistPaper run={run} />)
  const sections = container.querySelectorAll('.split-report-part .verify-section')
  expect(sections).toHaveLength(2)
  expect(sections[0].textContent).toContain('No items to verify in this part.')
  expect(sections[0].querySelector('.report-row')).toBeNull()
  expect(sections[1].querySelector('.report-item-name')?.textContent).toBe('Check me')
  expect(container.querySelectorAll('.verify-section .report-item-name')).toHaveLength(1)
})

