import { Fragment, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Printer } from 'lucide-react'
import { TextStateSwap } from '@rrg/ui-motion'
import MotionDetails from './MotionDetails'
import { formatQuantity } from './lib/restock'
import { formatChecklistTimestamp } from './lib/checklist'
import { checklistPartLines } from './lib/checklistLines'
import type { ChecklistResult, ChecklistRow, ChecklistRun } from './lib/checklistTypes'
import './ChecklistDesk.css'

type Props = {
  runs: ChecklistRun[]
  selectedId: string
  onSelect: (id: string) => void
  onUpdateResult: (runId: string, rowId: string, result: ChecklistResult) => void
  onNote: (runId: string, note: string) => void
  onFinish: (runId: string) => void
  onReprint: (runId: string) => void
  onNextRegular?: () => void
  nextRegularReady?: boolean
  busy: boolean
}

const sections = ['regular', 'follow', 'verify'] as const
const sectionTitles = { regular: 'Regular Restock', follow: 'Restock Follow-Up', verify: 'Verify Stock' }
const resultTitles: Record<ChecklistResult['status'], string> = {
  '': 'Unchecked', found: 'Found', miss: 'Not found', skip: 'Couldn’t check',
  'partial-check': 'Verify remainder', 'partial-out': 'Remainder confirmed out',
  out: 'Confirmed out', 'verify-found': 'Found stock', recheck: 'Still needs checking', retired: 'Stopped',
}
const blank: ChecklistResult = { status: '', count: null, note: '' }
const pullOutcomes = ['found', 'miss', 'skip'] as const
const verifyOutcomes = ['out', 'verify-found', 'recheck'] as const

function pullChoice(row: ChecklistRow, entry: ChecklistResult, outcome: typeof pullOutcomes[number]): ChecklistResult {
  if (outcome === 'miss') return { ...entry, status: 'miss', count: 0 }
  if (outcome === 'skip') return { ...entry, status: 'skip', count: null }
  const count = entry.count
  if (count !== null && count > 0 && count < row.qtyToPull) {
    const status = entry.status === 'partial-check' || entry.status === 'partial-out' ? entry.status : ''
    return { ...entry, status, count }
  }
  return { ...entry, status: 'found', count: count !== null && count > 0 ? count : row.qtyToPull }
}

function productName(row: ChecklistRow) {
  return <>{row.item}{row.age > 0 && <sub title={`Carried forward on ${row.age} regular lists`}>{row.age}</sub>}</>
}

function HandoffNote({ value, onChange, disabled }: {
  value: string
  onChange: (value: string) => void
  disabled: boolean
}) {
  const [initialOpen] = useState(Boolean(value))
  return <MotionDetails className="desk-disclosure" defaultOpen={initialOpen}
    summary={<><span>Handoff note{!value && ' (optional)'}</span><ChevronDown size={16} className="summary-chevron" aria-hidden="true" /></>}>
    <textarea aria-label="Handoff note" rows={2} maxLength={240} value={value} disabled={disabled}
      placeholder="Print once on the next regular list" onChange={event => onChange(event.currentTarget.value)} />
  </MotionDetails>
}

function ItemEntry({ row, entry, readOnly, busy, update }: {
  row: ChecklistRow
  entry: ChecklistResult
  readOnly: boolean
  busy: boolean
  update: (result: ChecklistResult) => void
}) {
  const [needsCount, setNeedsCount] = useState(false)
  const [editingEmptyCount, setEditingEmptyCount] = useState(false)
  const isVerify = row.section === 'verify'
  const { count, status } = entry
  const partial = !isVerify && count !== null && count > 0 && count < row.qtyToPull
  const aboveStock = count !== null && row.currentStock !== null && count > row.currentStock
  const warning = aboveStock && <p className="desk-stock-alert" role="alert"><strong>Update stock levels in Grindless.</strong> You found {formatQuantity(count)}. Current stock is {formatQuantity(row.currentStock)}.</p>
  function setCount(input: HTMLInputElement) {
    setNeedsCount(false)
    if (!isVerify && status === 'found' && input.value === '' && !input.validity.badInput) {
      // Keep the field empty while typing a replacement. Persist the full pull even
      // if the next action changes rows or closes this editor before blur.
      setEditingEmptyCount(true)
      update({ ...entry, count: row.qtyToPull })
      return
    }
    setEditingEmptyCount(false)
    const value = input.valueAsNumber
    const next = Number.isSafeInteger(value) && value >= 0 ? value : null
    let result: ChecklistResult['status'] = ''
    if (next !== null) {
      if (isVerify) result = next > 0 ? 'verify-found' : 'out'
      else if (next === 0) result = 'miss'
      else if (next >= row.qtyToPull) result = 'found'
      else if (next === count && (status === 'partial-check' || status === 'partial-out')) result = status
    }
    update({ ...entry, status: result, count: next })
  }
  function choose(value: ChecklistResult['status']) {
    setEditingEmptyCount(false)
    if (value === 'found' || value === 'miss' || value === 'skip') {
      update(pullChoice(row, entry, value))
      return
    }
    let found = count
    if (value === 'out') found = 0
    if (value === 'recheck') found = null
    if (value === 'verify-found' && !(found !== null && found > 0)) {
      setNeedsCount(true)
      update({ ...entry, status: '', count: null })
    } else {
      setNeedsCount(false)
      update({ ...entry, status: value, count: found })
    }
  }
  function choice(value: ChecklistResult['status'], label: string, key?: string) {
    return <button type="button" key={value} className="desk-choice" aria-pressed={status === value}
      aria-keyshortcuts={key} onClick={() => choose(value)}>{label}{key && <kbd aria-hidden="true">{key}</kbd>}</button>
  }
  if (readOnly) return <div className="desk-recorded">
    <strong>Recorded · {resultTitles[status]}</strong>
    {count !== null && <span>Copies found · {formatQuantity(count)}</span>}{warning}
    {entry.note && <p>Item note · {entry.note}</p>}
    {status === 'retired' && <p>Reason · {entry.reason}</p>}
  </div>
  return <fieldset className="desk-edit" disabled={busy}><legend className="sr-only">Paper result for {row.item}</legend>
    <div className="desk-outcomes">{(isVerify ? verifyOutcomes : pullOutcomes).map((outcome, index) =>
      choice(outcome, resultTitles[outcome], String(index + 1)))}</div>
    <label className="desk-count"><span>Copies found</span><input type="number" min={0} step={1} inputMode="numeric"
      aria-label={`Copies found for ${row.item}`} value={editingEmptyCount && status === 'found' ? '' : count ?? ''} placeholder="—"
      title={isVerify ? undefined : 'Found uses the full pull quantity unless you enter a count.'}
      onChange={event => setCount(event.currentTarget)} onBlur={() => setEditingEmptyCount(false)} /></label>
    {partial && <div className="desk-short"><p>Found {formatQuantity(count)} of {formatQuantity(row.qtyToPull)}. What happened to the remaining {formatQuantity(row.qtyToPull - count)}?</p>
      <div className="desk-outcomes">{choice('partial-check', 'Still need to verify')}{choice('partial-out', 'Confirmed no more stock')}</div></div>}
    {needsCount && <p className="desk-hint" role="status">Enter how many copies you found.</p>}
    {warning}
    <textarea aria-label="Notes" placeholder="Notes" rows={2} maxLength={240} value={entry.note}
      onChange={event => update({ ...entry, note: event.currentTarget.value })} />
  </fieldset>
}

function RunDesk({ run, onUpdateResult, onNote, onFinish, busy }: Pick<Props, 'onUpdateResult' | 'onNote' | 'onFinish' | 'busy'> & { run: ChecklistRun }) {
  const columnsRef = useRef<HTMLDivElement>(null)
  const [part, setPart] = useState(run.rows.find(row => !run.results[row.id]?.status)?.part ?? 1)
  const [selectedRowId, setSelectedRowId] = useState(run.rows.find(row => !run.results[row.id]?.status)?.id ?? '')
  const titleFor = (section: ChecklistRow['section']) => section === 'regular' && run.kind === 'additional' ? 'Additional Restock' : sectionTitles[section]
  const handoffPart = run.rows.find(row => row.section === 'follow')?.part ?? 1
  const handoffNotes = part === handoffPart ? run.handoffNotes : []
  const { groups, ordered, lineNumbers } = checklistPartLines(run.rows, part)
  const active = ordered.find(row => row.id === selectedRowId) ?? ordered[0]
  const ordinal = active ? ordered.indexOf(active) : -1
  const entered = run.rows.filter(row => run.results[row.id]?.status).length
  const readOnly = run.closed || run.consumed
  function navigate(index: number) {
    const row = ordered[index]
    if (!row) return
    setSelectedRowId(row.id)
    const button = columnsRef.current?.querySelectorAll<HTMLButtonElement>('.desk-index-line')[index]
    button?.focus({ preventScroll: true })
    button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }
  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (!active || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return
    if (!(event.target instanceof Element) || event.target.closest('input, textarea, select, [contenteditable], [role="textbox"], [hidden], [inert], [aria-hidden="true"]')) return
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      navigate(ordinal + (event.key === 'ArrowDown' ? 1 : -1))
      return
    }
    if (readOnly || busy || event.repeat || !['1', '2', '3'].includes(event.key)) return
    const button = event.currentTarget.querySelector<HTMLButtonElement>(`.desk-outcomes button[aria-keyshortcuts="${event.key}"]`)
    if (button) {
      event.preventDefault()
      button.click()
    }
  }
  return <>
    <div className="desk-progress">
      {run.parts > 1 ? <label>Printed part<select value={part} onChange={event => {
        setPart(Number(event.currentTarget.value))
        setSelectedRowId('')
      }}>{Array.from({ length: run.parts }, (_, index) => <option key={index} value={index + 1}>Part {index + 1} of {run.parts}</option>)}</select></label>
        : <span>Part 1 of 1</span>}
      <div><progress value={entered} max={run.rows.length || 1} aria-label="Checklist progress" />
        <span aria-live="polite"><TextStateSwap>{`${entered} of ${run.rows.length} entered`}</TextStateSwap></span></div>
    </div>
    <div className="desk-columns" ref={columnsRef} onKeyDown={handleKeys} tabIndex={-1}>
      <nav className="desk-index" aria-label="Paper list"><header><h3>Paper list</h3><span>{ordered.length} {ordered.length === 1 ? 'item' : 'items'}</span></header>
        <div className="desk-index-scroll" key={part}>{groups.map((group, index) => (group.length > 0 || (sections[index] === 'follow' && handoffNotes.length > 0)) && <section key={sections[index]}>
          <div className="desk-group-title"><h4>{titleFor(sections[index])}</h4><span>{group.filter(row => run.results[row.id]?.status).length}/{group.length}</span></div>
          {sections[index] === 'follow' && handoffNotes.map((note, noteIndex) => <p className="desk-incoming" key={noteIndex}><strong>Handoff note</strong> · {note}</p>)}
          {group.map((row, withinGroup) => {
            const result = run.results[row.id] ?? blank
            return <Fragment key={row.id}>
              {row.section !== 'regular' && row.unchecked && !group[withinGroup - 1]?.unchecked && <div className="desk-unchecked">Previously unchecked</div>}
              <button type="button" className="desk-index-line" aria-pressed={active?.id === row.id}
                aria-label={`Line ${lineNumbers.get(row.id)}, ${row.item}, ${resultTitles[result.status]}`}
                onFocus={() => setSelectedRowId(row.id)} onClick={() => setSelectedRowId(row.id)}>
                <span className="desk-line-number" aria-hidden="true">{lineNumbers.get(row.id)}</span>
                <strong className="desk-line-label">{productName(row)}</strong>
                <span className={result.status ? 'desk-dot done' : 'desk-dot'} aria-hidden="true">{result.status && <Check size={11} />}</span>
              </button>
            </Fragment>
          })}
        </section>)}</div>
      </nav>
      <section className="desk-inspector" aria-label="Selected item entry">
        <header><h3>Item entry</h3>{active && <><span>Item {ordinal + 1} of {ordered.length}</span>
          <button type="button" className="desk-arrow" aria-label="Previous item" aria-keyshortcuts="ArrowUp" title="Previous item (↑)" disabled={ordinal === 0} onClick={() => navigate(ordinal - 1)}><ChevronLeft size={17} /></button>
          <button type="button" className="desk-arrow" aria-label="Next item" aria-keyshortcuts="ArrowDown" title="Next item (↓)" disabled={ordinal + 1 >= ordered.length} onClick={() => navigate(ordinal + 1)}><ChevronRight size={17} /></button></>}</header>
        {active ? <div className="desk-inspector-body">
          <p className="desk-section-label">{titleFor(active.section)}</p><h4>{active.item}</h4>
          <div className="desk-quantities">{active.section !== 'verify' && <span>Qty to pull <strong>{formatQuantity(active.qtyToPull)}</strong></span>}
            <span>Current stock <strong>{formatQuantity(active.currentStock)}{active.originalStock !== undefined && ` (${formatQuantity(active.originalStock)})`}</strong></span></div>
          {active.detail && <p className="desk-context">{active.detail}</p>}
          {active.note && <p className="desk-context"><b>Prior note</b> · {active.note}</p>}
          {active.unchecked && <p className="desk-context">Unchecked on the prior sheet</p>}
          <ItemEntry key={active.id} row={active} entry={run.results[active.id] ?? blank} readOnly={readOnly} busy={busy}
            update={result => onUpdateResult(run.id, active.id, result)} />
          {ordered.length > 1 && <p className="desk-key-help"><kbd>Tab</kbd> Next list line · <kbd aria-label="Up arrow">↑</kbd> <kbd aria-label="Down arrow">↓</kbd> Move between items</p>}
        </div> : <p className="desk-hint">This part has no checklist items.</p>}
      </section>
    </div>
    <div className="desk-bottom">
      {readOnly ? run.note && <p className="desk-context">Handoff note · {run.note}</p>
        : <HandoffNote value={run.note} onChange={value => onNote(run.id, value)} disabled={busy} />}
      {readOnly ? <strong className="desk-finished">Checklist finished</strong> :
        <button className="primary-button" type="button" disabled={busy || !run.rows.length || entered !== run.rows.length} onClick={() => onFinish(run.id)}>Finish checklist</button>}
    </div>
    {run.rows.some(row => row.age > 0) && <p className="desk-footnote">The subscript after an item name counts regular lists carried forward.</p>}
  </>
}

export default function ChecklistDesk({ runs, selectedId, onSelect, onReprint, onNextRegular, nextRegularReady, ...actions }: Props) {
  const run = runs.find(item => item.id === selectedId) ?? runs[0]
  return <section className="checklist-desk no-print" aria-labelledby="checklist-confirmation-title">
    <header className="desk-header"><h2 id="checklist-confirmation-title">Checklist Confirmation</h2>
      {run && <div className="toolbar-actions"><button className="secondary-button" type="button" disabled={actions.busy} onClick={() => onReprint(run.id)}><Printer size={17} aria-hidden="true" />Reprint</button>
        {onNextRegular && <button className="primary-button" type="button" disabled={actions.busy} onClick={onNextRegular}>{nextRegularReady ? 'Next regular print' : 'Prepare next restock'}</button>}</div>}</header>
    {run ? <>
      <label className="desk-packet">Printed run<select value={run.id} onChange={event => onSelect(event.currentTarget.value)}>
        {runs.map(option => <option key={option.id} value={option.id}>{option.kind === 'additional' ? 'Additional' : 'Regular'} · {formatChecklistTimestamp(option.printedAt)}{option.closed || option.consumed ? ' · Finished' : ''}</option>)}
      </select></label>
      <RunDesk key={run.id} run={run} {...actions} />
    </> : <p className="desk-empty">Print a Soft restock list to start its checklist.</p>}
  </section>
}
