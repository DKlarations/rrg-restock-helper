import type { ChecklistRow } from './checklistTypes'

/** Saved packets predate line numbers. Derive them from the same paper order on both surfaces. */
export function checklistPartLines(rows: ChecklistRow[], part: number) {
  const partRows = rows.filter(row => (row.part ?? 1) === part)
  const groups = (['regular', 'follow', 'verify'] as const).map(section => {
    const items = partRows.filter(row => row.section === section)
    return section === 'regular' ? items : [...items.filter(row => !row.unchecked), ...items.filter(row => row.unchecked)]
  })
  const ordered = groups.flat()
  const lineNumbers = new Map(ordered.map((row, index) => [row.id, String(index + 1).padStart(2, '0')]))
  return { groups, ordered, lineNumbers }
}
