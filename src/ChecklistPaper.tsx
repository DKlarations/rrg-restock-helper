import { Fragment } from 'react'
import { AlertTriangle } from 'lucide-react'
import { RepeatErrors, RepeatPrintSources } from './RepeatRestockPanel'
import { formatChecklistTimestamp, inventoryCheckReason } from './lib/checklist'
import { checklistPartLines } from './lib/checklistLines'
import type { ChecklistRow, ChecklistRun, InventoryCheck } from './lib/checklistTypes'
import { paperLineStyle, paperStyle } from './lib/paperStyle'
import { formatQuantity } from './lib/restock'
import './ChecklistPaper.css'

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

function InventoryChecks({ checks, headings }: { checks: InventoryCheck[]; headings: boolean }) {
  const groups = new Map<string, InventoryCheck[]>()
  for (const check of checks) {
    const category = headings ? check.category : ''
    const group = groups.get(category)
    if (group) group.push(check)
    else groups.set(category, [check])
  }
  return <section className="paper-inventory">
    <h4>Inventory Check Needed <span>No pull required</span></h4>
    <table aria-label="Inventory Check Needed">
      <thead><tr><th scope="col">Item</th><th scope="col">Outstanding</th><th scope="col">Listed stock</th></tr></thead>
      {[...groups].map(([category, items]) => <tbody key={category}>
        {category && <tr><th scope="rowgroup" colSpan={3}>{category}</th></tr>}
        {items.map(check => <tr key={check.id}>
          <td><strong>{check.item}</strong> <span>{inventoryCheckReason(check.reason)}</span></td>
          <td><strong>{formatQuantity(check.quantity)}</strong></td>
          <td>{check.stock == null ? 'Unknown' : formatQuantity(check.stock)}</td>
        </tr>)}
      </tbody>)}
    </table>
  </section>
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
    {!run.rows.length && !run.handoffNotes.length && !run.inventoryChecks?.length && <div className="empty-report">{additional && !run.repeatErrors.length
      ? 'No additional sales to restock.' : 'No in-stock restock items remain with the current settings.'}</div>}
    {Array.from({ length:run.parts }, (_, i) => {
      const number = i + 1
      const { groups: [regular, follow, verify], lineNumbers } = checklistPartLines(run.rows, number)
      const notes = number === handoffPart ? run.handoffNotes : []
      const checks = run.inventoryChecks?.filter(check => check.part === number) ?? []
      const hasFollowUp = follow.length > 0 || notes.length > 0 || checks.length > 0
      const work = regular.length + follow.length + verify.length * 3
      const headings = run.settings.showCategoryHeadings
      const lineStyle = paperLineStyle(run.settings, lineNumbers.size)
      return <section className={split ? 'split-report-part' : 'report-part'} key={number} style={lineStyle}>
        {split && <div className="split-part-heading"><strong>{additional ? 'ADDITIONAL RESTOCK' : 'RESTOCK'} PART {number} OF {run.parts}</strong>
          <span>{regular.length + follow.length} restock · {verify.length} verify · {work} work unit{work === 1 ? '' : 's'}</span></div>}
        {split && number > 1 && <p className="paper-continuation">{date}</p>}
        {additional && number > 1 && run.repeatContext && <RepeatPrintSources context={run.repeatContext} salesFileNames={run.salesFileNames} showGenerated />}
        {regular.length > 0 && <section className="paper-regular-section">
          {hasFollowUp && <h3>Regular Restock</h3>}
          <SectionRows rows={regular} headings={headings} lineNumbers={lineNumbers} /></section>}
        {hasFollowUp && <section className="paper-follow-section">
          <h3>Restock Follow-Up</h3>{notes.map((note,index) => <p className="paper-handoff" key={index}><b>Handoff ·</b> {note}</p>)}
          {follow.length > 0 && <SectionRows rows={follow} headings={headings} lineNumbers={lineNumbers} />}
          {checks.length > 0 && <InventoryChecks checks={checks} headings={headings} />}</section>}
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

