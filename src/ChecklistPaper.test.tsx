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
      expect(element.querySelectorAll('.pull-checkbox')).toHaveLength(rows.length)
      expect(element.querySelectorAll('.paper-count, .paper-legend')).toHaveLength(0)
      expect([...element.querySelectorAll('.report-table-header span')].some(cell => cell.textContent === 'Found')).toBe(false)
    }
    expect(container.querySelector('.paper-item-note')?.textContent).toContain('Look by the till')
    expect(container.querySelector('.paper-handoff')?.textContent).toContain('Check the upstairs bins')
    expect(container.querySelector('.report-item-name sub')?.textContent).toBe('2')
    expect(JSON.stringify(run)).toBe(original)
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

