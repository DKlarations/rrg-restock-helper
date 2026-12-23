import { useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Printer } from 'lucide-react'
import { formatChecklistTimestamp as timestamp } from './lib/checklist'
import { paperLineStyle, paperStyle } from './lib/paperStyle'
import { DEFAULT_SETTINGS, formatQuantity as qty, type ReportSettings } from './lib/restock'
import { priorityReason, type OutstandingItem } from './lib/outstanding.mjs'
import { UpdateDialog } from './OutstandingReview'
import './ChecklistPaper.css'

type Sheet = { items: OutstandingItem[], at: string, label: string }

function ProductLine({ item, line }: { item: OutstandingItem, line: number }) {
  const reason = priorityReason(item)
  return <div className="report-row">
    <span className="pull-checkbox" aria-label="Mark result" />
    <span className="paper-line-number">{String(line).padStart(2,'0')}</span>
    <div className="paper-item-cell">
      <span className="report-item-name">{item.item}</span>
      <small className="paper-item-note"> · {reason && item.reason === 'miss' ? 'Action needed' : reason || 'Check again'}</small>
    </div>
    <strong className="qty-to-pull">{qty(item.quantity)}</strong>
    <span className="qty-sold">{item.days.length}</span>
    <span className={`current-stock${item.stock !== null && item.stock < 0 ? ' negative-number' : ''}`}>
      {item.stock === null ? 'Unknown' : qty(item.stock)}
    </span>
    {item.history.map(entry => entry.note?.trim() && <p className="oi-print-note" key={entry.id}>
      <time dateTime={entry.at}>{timestamp(entry.at)}</time> · {entry.note.trim()}
    </p>)}
    <div className="oi-writing-line" aria-hidden="true" />
  </div>
}

function Paper({ items, at, label, settings }: Sheet & { settings: ReportSettings }) {
  const sorted = [...items].sort((a, b) => a.category.localeCompare(b.category) || a.item.localeCompare(b.item))
  const groups = new Map<string, Array<{item: OutstandingItem, line: number}>>()
  sorted.forEach((item, index) => {
    const group = groups.get(item.category) ?? []
    group.push({item, line:index + 1})
    groups.set(item.category, group)
  })
  const style = { ...paperStyle(settings), ...paperLineStyle(settings, items.length) }
  return <section className="oi-paper report-card checklist-paper" aria-label="Outstanding Items printout" style={style}>
    <header className="print-report-header">
      <h2>Outstanding Items</h2>
      <div className="report-meta">
        <span><strong>Date</strong> {timestamp(at)}</span>
        <span>{label} · {items.length} {items.length === 1 ? 'product' : 'products'}</span>
      </div>
    </header>
    <div className="report-row report-table-header">
      <span>Result</span><span>Line</span><span className="item-heading">Item</span>
      <span>Outstanding</span><span>Days missed</span><span>Listed stock</span>
    </div>
    {[...groups].map(([category, rows]) => <section className="report-group" key={category}>
      {settings.showCategoryHeadings && <h3>{category}</h3>}
      {rows.map(({item, line}) => <ProductLine key={item.id} item={item} line={line} />)}
    </section>)}
  </section>
}

export default function OutstandingPrint({ items, selected, settings = DEFAULT_SETTINGS }: {
  items: OutstandingItem[], selected: Set<string>, settings?: ReportSettings
}) {
  const [choosing, setChoosing] = useState(false)
  const [paper, setPaper] = useState<Sheet | null>(null)
  const choices = [
    {label:'Action needed only', items:items.filter(priorityReason)},
    {label:'All open items', items},
    {label:'Selected products', items:items.filter(item => selected.has(item.id))},
  ]

  function print(choice: typeof choices[number]) {
    // Capture just this sheet, even when the normal checklist's beforeprint handler runs.
    flushSync(() => {
      setChoosing(false)
      setPaper({...choice, at:new Date().toISOString()})
    })
    try { window.print() } finally { setPaper(null) }
  }

  return <>
    <button className="secondary-button" type="button" disabled={!items.length} aria-haspopup="dialog"
      onClick={() => setChoosing(true)}><Printer size={16} aria-hidden="true" />Print Outstanding Items</button>
    {choosing && <UpdateDialog compact title="Print Outstanding Items" busy={false} dismiss={() => setChoosing(false)}
      footer={<button type="button" className="secondary-button" onClick={() => setChoosing(false)}>Cancel</button>}>
      <div className="oi-print-options">
        {choices.map(choice => <button key={choice.label} type="button" className="secondary-button"
          disabled={!choice.items.length} onClick={() => print(choice)}>{choice.label} <span>{choice.items.length}</span></button>)}
      </div>
    </UpdateDialog>}
    {paper && createPortal(<Paper {...paper} settings={settings} />, document.body)}
  </>
}
