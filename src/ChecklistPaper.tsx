import { Fragment, type CSSProperties } from 'react'
import { AlertTriangle } from 'lucide-react'
import { RepeatErrors, RepeatPrintSources } from './RepeatRestockPanel'
import { formatChecklistTimestamp } from './lib/checklist'
import { checklistPartLines } from './lib/checklistLines'
import type { ChecklistRow, ChecklistRun } from './lib/checklistTypes'
import { formatQuantity, type ReportSettings } from './lib/restock'
import './ChecklistPaper.css'

const densities = {
  microcompact: ['0','0.04rem','0.03rem','1.05rem','0.82rem'],
  subcompact: ['0.06rem','0.12rem','0.08rem','1.35rem','0.95rem'],
  compact: ['0.15rem','0.2rem','0.13rem','1.65rem','1.03rem'],
  standard: ['0.23rem','0.34rem','0.2rem','1.95rem','1.1rem'],
  roomy: ['0.4rem','0.55rem','0.28rem','2.25rem','1.18rem'],
}

function paperStyle(settings: ReportSettings): CSSProperties {
  const [row, category, verify, height, mark] = densities[settings.rowDensity] ?? densities.compact
  return {
    '--print-font-size': `${settings.printFontSize}pt`, '--report-row-padding': row,
    '--category-row-padding': category, '--verify-category-row-padding': verify,
    '--report-row-min-height': height, '--pull-checkbox-size': mark,
  } as CSSProperties
}

function TableHead() {
  return <div className="report-row report-table-header">
    <span>Result</span><span>Line</span><span className="item-heading">Item</span><span>Qty to Pull</span><span>Qty Sold</span><span>Current Stock</span>
  </div>
}

function PaperRow({ row, line }: { row: ChecklistRow; line: string }) {
  const note = row.note?.trim().replace(/\s+/g, ' ')
  return <div className="report-row">
    <span className="pull-checkbox" aria-label="Mark result" />
    <span className="paper-line-number">{line}</span>
    <div className="paper-item-cell"><span className="report-item-name">{row.item}{row.age > 0 && <sub>{row.age}</sub>}</span>
      {note && <> <small className="paper-item-note">Note · {note}</small></>}</div>
    <strong className="qty-to-pull">{formatQuantity(row.qtyToPull)}</strong>
    <span className="qty-sold">{formatQuantity(row.qtySold)}</span>
    <span className={`current-stock${row.currentStock !== null && row.currentStock < 0 ? ' negative-number' : ''}`}>
      {formatQuantity(row.currentStock)}{row.originalStock !== undefined && <span className="original-stock"> ({formatQuantity(row.originalStock)})</span>}</span>
  </div>
}

const issueLabels = { 'not-found':'Missing from inventory', 'zero-stock':'Zero stock', 'negative-stock':'Negative stock' }

function SectionRows({ rows, headings, lineNumbers }: {
  rows: ChecklistRow[]
  headings: boolean
  lineNumbers: ReadonlyMap<string, string>
}) {
  const groups: { label: string; unchecked: boolean; rows: ChecklistRow[] }[] = []
  for (const row of rows) {
    const verify = row.section === 'verify'
    const label = verify && row.issue ? `${row.categoryLabel} · ${issueLabels[row.issue]}` : row.categoryLabel
    const unchecked = row.section !== 'regular' && row.unchecked
    const last = groups.at(-1)
    if (last && last.label === label && last.unchecked === unchecked) last.rows.push(row)
    else groups.push({ label, unchecked, rows: [row] })
  }
  return <><TableHead />{groups.map((group, index) => {
    const verify = group.rows[0].section === 'verify'
    return <Fragment key={group.rows[0].id}>
      {group.unchecked && !groups[index - 1]?.unchecked && <h4 className="paper-unchecked">Previously unchecked</h4>}
      <section className={verify ? 'verify-group' : 'report-group'}>
        {verify ? <h4>{group.label}</h4> : headings && <h3>{group.label}</h3>}
        {group.rows.map(row => <PaperRow row={row} line={lineNumbers.get(row.id)!} key={row.id} />)}
      </section></Fragment>
  })}</>
}

export default function ChecklistPaper({ run }: { run: ChecklistRun }) {
  const additional = run.kind === 'additional'
  const split = run.settings.splitReport
  const stockRows = run.rows.filter(row => row.section !== 'verify')
  const handoffPart = run.rows.find(row => row.section === 'follow')?.part ?? 1
  const date = formatChecklistTimestamp(run.printedAt)
  return <section className="report-card checklist-paper" style={paperStyle(run.settings)}>
    <header className="print-report-header"><h2>{additional ? 'Additional restock' : 'Inventory Restock List'}</h2>
      <div className="report-meta"><span><strong>{additional ? 'Generated:' : 'Date:'}</strong> {date}</span>
        {!split && <span>Part 1 of 1</span>}</div></header>
    {additional && run.repeatContext && <RepeatPrintSources context={run.repeatContext} salesFileNames={run.salesFileNames} />}
    <div className="report-summary-strip"><span><strong>{stockRows.length}</strong> items</span>
      <span><strong>{formatQuantity(stockRows.reduce((sum, item) => sum + item.qtyToPull, 0))}</strong> units to pull</span>
      <span><strong>{new Set(stockRows.map(row => row.categoryLabel)).size}</strong> sections</span></div>
    {!run.rows.length && !run.handoffNotes.length && <div className="empty-report">{additional && !run.repeatErrors.length
      ? 'No additional sales to restock.' : 'No in-stock restock items remain with the current settings.'}</div>}
    {Array.from({ length:run.parts }, (_, i) => {
      const number = i + 1
      const { groups: [regular, follow, verify], lineNumbers } = checklistPartLines(run.rows, number)
      const notes = number === handoffPart ? run.handoffNotes : []
      const work = regular.length + follow.length + verify.length * 3
      const headings = run.settings.showCategoryHeadings
      const digits = String(lineNumbers.size).length
      // Size long IDs in points so the smaller table header shares the same column width.
      const lineStyle = digits > 3 ? { '--paper-line-width': `${digits * .67 * run.settings.printFontSize}pt` } as CSSProperties : undefined
      return <section className={split ? 'split-report-part' : 'report-part'} key={number} style={lineStyle}>
        {split && <div className="split-part-heading"><strong>{additional ? 'ADDITIONAL RESTOCK' : 'RESTOCK'} PART {number} OF {run.parts}</strong>
          <span>{regular.length + follow.length} restock · {verify.length} verify · {work} work unit{work === 1 ? '' : 's'}</span></div>}
        {split && number > 1 && <p className="paper-continuation">{date}</p>}
        {additional && number > 1 && run.repeatContext && <RepeatPrintSources context={run.repeatContext} salesFileNames={run.salesFileNames} showGenerated />}
        {regular.length > 0 && <section className="paper-regular-section">
          {(follow.length > 0 || notes.length > 0) && <h3>Regular Restock</h3>}
          <SectionRows rows={regular} headings={headings} lineNumbers={lineNumbers} /></section>}
        {(follow.length > 0 || notes.length > 0) && <section className="paper-follow-section">
          <h3>Restock Follow-Up</h3>{notes.map((note,index) => <p className="paper-handoff" key={index}><b>Handoff ·</b> {note}</p>)}
          {follow.length > 0 && <SectionRows rows={follow} headings={headings} lineNumbers={lineNumbers} />}</section>}
        <section className={`verify-section${split ? ' packet-verify-section' : ''}${verify.length ? '' : ' verify-empty'}`}>
          <div className="verify-heading">{verify.length > 0 && <AlertTriangle size={20} aria-hidden="true" />}<div><h3>VERIFY STOCK</h3>
            <p>{verify.length ? 'Check the physical stock and record what you find.'
              : split ? 'No items to verify in this part.' : 'No items to verify.'}</p></div></div>
          {verify.length > 0 && <SectionRows rows={verify} headings={headings} lineNumbers={lineNumbers} />}
        </section>
      </section>
    })}
    {run.repeatErrors.length > 0 && <RepeatErrors comparisons={run.repeatErrors} printable />}
    <footer className="print-footer">Generated with {run.inventoryFileName}</footer>
  </section>
}

