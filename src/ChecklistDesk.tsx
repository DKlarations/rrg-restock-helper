import { Fragment, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, ChevronLeft, ChevronRight, MessageSquare, Printer, Search, Trash2, Undo2, X } from 'lucide-react'
import { PanelReveal, TextStateSwap } from '@rrg/ui-motion'
import MotionDetails from './MotionDetails'
import { formatQuantity } from './lib/restock'
import {
  canBulkConfirmOut, canBulkFind, canUndoBulkConfirmedOut, canUndoBulkFound, formatChecklistTimestamp,
  fullyHandled, inventoryCheckReason, inventoryOnlyQuantity,
} from './lib/checklist'
import { checklistPartLines } from './lib/checklistLines'
import type { ChecklistResult, ChecklistRow, ChecklistRun, InventoryCheck } from './lib/checklistTypes'
import type { OutstandingItem } from './lib/outstanding.mjs'
import './ChecklistDesk.css'

type Props = {
  runs: ChecklistRun[]
  /** The stored rows, before applying another desk's updates for display. */
  rawRuns?: ChecklistRun[]
  selectedId: string
  onSelect: (id: string) => void
  onUpdateResult: (runId: string, rowId: string, result: ChecklistResult) => void
  onMarkRemainingFound: (runId: string, part: number) => void
  onUndoBulkFound: (runId: string, part: number) => void
  onMarkRemainingVerifyOut: (runId: string) => void
  onUndoBulkVerifyOut: (runId: string) => void
  onNote: (runId: string, note: string) => void
  onFinish: (runId: string) => void
  onReprint: (runId: string) => void
  onUndoNewest: (target: ChecklistRun) => Promise<boolean>
  onClearReports: (confirmed: ChecklistRun[]) => Promise<boolean>
  onNextRegular?: () => void
  outstanding?: OutstandingItem[]
  onOutstanding?: (id: string, found: boolean) => void
  nextRegularReady?: boolean
  busy: boolean
}

const sectionTitles = { regular: 'Regular Restock', follow: 'Restock Follow-Up', verify: 'Verify Stock' }
const resultTitles: Record<ChecklistResult['status'], string> = {
  '': 'Unchecked', found: 'Found', miss: 'Not found', skip: 'Couldn’t check',
  'partial-check': 'Verify remainder', 'partial-out': 'Remainder confirmed out',
  out: 'Confirmed out', 'verify-found': 'Found stock', recheck: 'Still needs checking', retired: 'Stopped',
}
const blank: ChecklistResult = { status: '', count: null, note: '' }
const pullOutcomes = ['found', 'miss', 'skip'] as const
const verifyOutcomes = ['out', 'verify-found', 'recheck'] as const

function handledLabel(row: ChecklistRow, entry: ChecklistResult) {
  const remaining = row.qtyToPull > 0
    ? formatQuantity(row.qtyToPull) + (row.section === 'verify' ? ' left to verify' : ' left to pull')
    : 'No work left'
  const summary = entry.status && !fullyHandled(row) ? resultTitles[entry.status] : remaining
  return `${formatQuantity(row.handled ?? 0)} handled since printing · ${summary}`
}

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
    <strong>{fullyHandled(row) ? 'Already handled' : 'Recorded · ' + resultTitles[status]}</strong>
    {count !== null && <span>Copies found · {formatQuantity(count)}</span>}{warning}
    {entry.note && <p>Item note · {entry.note}</p>}
    {status === 'retired' && entry.reason && <p>Reason · {entry.reason}</p>}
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

const pageSize = 25

function InventoryChecks({ checks, outstanding, onOutstanding, busy }: Pick<Props, 'outstanding' | 'onOutstanding' | 'busy'> & {
  checks: InventoryCheck[]
}) {
  const latest = new Map(outstanding?.map(item => [item.id, item]))
  return <section className="desk-inventory" aria-label="Inventory Check Needed">
    <header><p className="desk-section-label">Restock Follow-Up</p>
      <h4>Inventory Check Needed</h4><span>Optional · No pull required</span></header>
    <div className="desk-inventory-list">
      {checks.map((check, index) => {
        const current = latest.get(check.id)
        const quantity = current ? Math.min(check.quantity, inventoryOnlyQuantity(current)) : outstanding ? 0 : check.quantity
        return <Fragment key={check.id}>
          {checks[index - 1]?.category !== check.category && <h5 className="desk-group-title">{check.category}</h5>}
          <div className="desk-inventory-row">
            <div><strong className="desk-line-label">{check.item}</strong>
              {quantity > 0 ? <>
                <small>{formatQuantity(quantity)} outstanding · Listed stock {check.stock == null ? 'unknown' : formatQuantity(check.stock)}</small>
                <small>{inventoryCheckReason(current?.reason ?? check.reason)}</small>
              </> : <small>{current?.quantity ? 'Updated since printing' : 'Already accounted for'}</small>}
            </div>
            {quantity > 0 && current && onOutstanding && <div className="desk-row-actions">
              <button type="button" className="desk-choice" disabled={busy} onClick={() => onOutstanding(check.id, true)}
                aria-label={`Found ${check.item}`}>Found</button>
              <button type="button" className="desk-link" disabled={busy} onClick={() => onOutstanding(check.id, false)}
                aria-label={`Other actions for ${check.item}`}>Other actions</button>
            </div>}
          </div>
        </Fragment>
      })}
    </div>
  </section>
}

type PartActions = Pick<Props, 'onUpdateResult' | 'onMarkRemainingFound' | 'onUndoBulkFound' | 'onMarkRemainingVerifyOut' |
  'onUndoBulkVerifyOut' | 'outstanding' | 'onOutstanding' | 'busy'>

function PaperPart({ run, part, onUpdateResult, onMarkRemainingFound, onUndoBulkFound, onMarkRemainingVerifyOut, onUndoBulkVerifyOut,
  outstanding, onOutstanding, busy }: PartActions & {run: ChecklistRun, part: number}) {
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [page, setPage] = useState(0)
  const [missedPage, setMissedPage] = useState(0)
  const [selected, setSelected] = useState('')
  const [highlight, setHighlight] = useState('')
  const [feedback, setFeedback] = useState('')
  const [focus, setFocus] = useState<{id: string, target: 'line' | 'notes' | 'detail'} | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const inspector = useRef<HTMLElement>(null)
  const missedPanel = useRef<HTMLElement>(null)
  const lineButtons = useRef(new Map<string, HTMLButtonElement>())
  const readOnly = run.closed || run.consumed || !run.rows.length
  const savedResults = readOnly ? run.results : null
  const {ordered, lineNumbers} = useMemo(() => {
    // Closed reports use the offset saved with the answer. A later stock
    // change must never rewrite the task someone already completed.
    const rows = savedResults ? run.rows.map(row => {
      const handled = savedResults[row.id]?.handled
      return handled && !row.handled ? {...row, handled, qtyToPull:Math.max(0, row.qtyToPull - handled)} : row
    }) : run.rows
    return checklistPartLines(rows, part)
  }, [run.rows, savedResults, part])
  const active = ordered.find(row => row.id === selected)
  const result = (row: ChecklistRow) => run.results[row.id] ?? blank
  const title = (row: ChecklistRow) => row.section === 'regular' && run.kind === 'additional' ? 'Additional Restock' : sectionTitles[row.section]
  const openPulls = ordered.filter(row => canBulkFind(row, result(row)))
  const verifyRows = run.rows.filter(row => row.section === 'verify')
  const uncheckedVerifyCount = verifyRows.filter(row => canBulkConfirmOut(row, run.results[row.id])).length
  const verify = ordered.find(row => row.section === 'verify' && !result(row).status)
  const missed = ordered.filter(row => result(row).status === 'miss')
  const text = query.trim().toLowerCase()
  const lineQuery = text.match(/^(?:line\s*#?\s*|#\s*)?(\d+)$/)
  const matches = ordered.filter(row => {
    if (lineQuery) return Number(lineNumbers.get(row.id)) === Number(lineQuery[1]) || row.item.toLowerCase() === text
    if (text) return row.item.toLowerCase().includes(text)
    return readOnly || showAll || !result(row).status || fullyHandled(row)
  })
  const inventory = run.inventoryChecks?.filter(check => check.part === part && (!text ||
    (lineQuery ? check.item.toLowerCase() === text : check.item.toLowerCase().includes(text)))) ?? []
  const currentPage = Math.min(page, Math.max(0, Math.ceil(matches.length / pageSize) - 1))
  const currentMissedPage = Math.min(missedPage, Math.max(0, Math.ceil(missed.length / pageSize) - 1))
  const visible = matches.slice(currentPage * pageSize, (currentPage + 1) * pageSize)
  const ordinal = active ? ordered.indexOf(active) : -1
  const handoffPart = run.rows.find(row => row.section === 'follow')?.part ?? 1

  useLayoutEffect(() => {
    if (!focus) return
    const target = focus.target === 'line' ? lineButtons.current.get(focus.id)
      : (focus.target === 'notes' && inspector.current?.querySelector('textarea')) || inspector.current
    target?.focus({preventScroll:true})
    target?.scrollIntoView?.({block:'nearest', inline:'nearest'})
  }, [focus])

  function select(row: ChecklistRow, target: 'line' | 'notes' | 'detail') {
    setSelected(row.id)
    setFocus({id: row.id, target})
  }
  function navigate(row: ChecklistRow | undefined, target: 'line' | 'detail' = 'line') {
    if (!row) return
    const index = matches.indexOf(row)
    if (index < 0) {
      setQuery('')
      setShowAll(true)
      setPage(Math.floor(ordered.indexOf(row) / pageSize))
    } else setPage(Math.floor(index / pageSize))
    setHighlight('')
    select(row, target)
  }
  function markMiss(row: ChecklistRow) {
    if (busy || readOnly || !canBulkFind(row, result(row))) return
    onUpdateResult(run.id, row.id, pullChoice(row, result(row), 'miss'))
    const before = ordered.slice(0, ordered.indexOf(row)).filter(item => result(item).status === 'miss').length
    setMissedPage(Math.floor(before / pageSize))
    setQuery('')
    setHighlight('')
    setPage(0)
    setFeedback('Line ' + lineNumbers.get(row.id) + ' · ' + row.item + ' marked not found.')
    search.current?.focus()
  }
  function typingOrModified(event: KeyboardEvent) {
    return event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || (event.shiftKey && event.key !== 'Tab') || event.nativeEvent.isComposing ||
      !(event.target instanceof Element) || !!event.target.closest('[hidden], [inert], [aria-hidden="true"]')
  }
  function searchKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (typingOrModified(event)) return
    const candidates = matches.filter(row => canBulkFind(row, result(row)))
    if (!candidates.length || busy || readOnly) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (event.repeat) return
      const row = candidates.find(item => item.id === highlight) ?? (text && candidates.length === 1 ? candidates[0] : undefined)
      if (row) markMiss(row)
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const index = candidates.findIndex(row => row.id === highlight)
      const next = event.key === 'ArrowDown' ? Math.min(index + 1, candidates.length - 1) : (index === -1 ? candidates.length - 1 : Math.max(index - 1, 0))
      const row = candidates[next]
      setHighlight(row.id)
      setPage(Math.floor(matches.indexOf(row) / pageSize))
      setFeedback('Line ' + lineNumbers.get(row.id) + ' · ' + row.item + ' selected.')
    }
  }
  function itemKeys(event: KeyboardEvent<HTMLElement>) {
    if (typingOrModified(event) || !(event.target instanceof Element) ||
      event.target.closest('input, select, textarea, [contenteditable], [role="textbox"]')) return
    const lineButton = event.target.closest<HTMLButtonElement>('.desk-index-line')
    if (!lineButton && !inspector.current?.contains(event.target)) return
    const row = lineButton ? ordered.find(item => item.id === lineButton.dataset.rowId) : active
    if (!row) return
    if (event.key === 'Tab' && lineButton) {
      const neighbor = matches[matches.indexOf(row) + (event.shiftKey ? -1 : 1)]
      if (neighbor) {event.preventDefault();navigate(neighbor)}
      return
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const list = lineButton ? matches : ordered
      navigate(list[list.indexOf(row) + (event.key === 'ArrowDown' ? 1 : -1)])
      return
    }
    if (busy || readOnly || event.repeat || !['1', '2', '3'].includes(event.key) || row.id !== active?.id) return
    const choice = inspector.current?.querySelector<HTMLButtonElement>('.desk-outcomes button[aria-keyshortcuts="' + event.key + '"]')
    if (choice) {
      event.preventDefault()
      choice.click()
      if (lineButton && !showAll && !text) setFocus({id:row.id,target:'detail'})
    }
  }
  function removeMiss(row: ChecklistRow) {
    const entry = result(row)
    if (readOnly || busy || fullyHandled(row) || entry.status !== 'miss') return
    onUpdateResult(run.id, row.id, {...entry, status:'', count:null})
    setFeedback('Line ' + lineNumbers.get(row.id) + ' · ' + row.item + ' returned to unchecked.')
    search.current?.focus()
  }
  const notesButton = (row: ChecklistRow) => <button type="button" className="desk-notes-btn"
    aria-label={'Notes for ' + row.item} onClick={() => select(row, 'notes')}>
    <MessageSquare size={13} aria-hidden="true" />Notes{result(row).note && <span aria-label="has note">•</span>}</button>
  return <div className="desk-columns" onKeyDown={itemKeys}>
    <nav className={run.rows.length ? 'desk-index' : 'desk-index desk-index-only'} aria-label="Paper list">
      <header><h3>Find a missed item</h3></header>
      <div className="desk-search-tools"><label className="desk-search-label"><span>Item name or printed line</span>
        <span className="desk-search-box"><Search size={17} aria-hidden="true" />
          <input ref={search} type="search" value={query} autoComplete="off" placeholder="Search by item or line number"
            onKeyDown={searchKeys} onChange={event => {setQuery(event.currentTarget.value);setHighlight('');setPage(0);setFeedback('')}} />
        </span></label>
        <div className="desk-filter-bar">{!readOnly && <label><input type="checkbox" checked={showAll}
          onChange={event => {setShowAll(event.currentTarget.checked);setPage(0);setHighlight('')}} />Show all lines</label>}
          {verify && <button type="button" className="desk-link" onClick={() => navigate(verify,'detail')}>Go to Verify Stock</button>}
          {run.rows.length > 0 && <button type="button" className="desk-link desk-jump-misses" onClick={() => {missedPanel.current?.focus();missedPanel.current?.scrollIntoView?.({block:'start'})}}>View marked lines{!readOnly && ' & bulk actions'}</button>}</div>
        {part === handoffPart && run.handoffNotes.map((note,index) => <p className="desk-incoming" key={index}><b>Handoff note</b> · {note}</p>)}
      </div>
      <div className="desk-results">
        {visible.map((row, i) => {
          const entry = result(row)
          const previous = visible[i - 1]
          const number = lineNumbers.get(row.id)
          return <Fragment key={row.id}>
            {previous?.section !== row.section && <h4 className="desk-group-title">{title(row)}</h4>}
            {row.section !== 'regular' && row.unchecked && (!previous?.unchecked || previous.section !== row.section) && <div className="desk-unchecked">Previously unchecked</div>}
            <div className={'desk-search-row' + (highlight === row.id ? ' desk-highlighted' : '')}>
              <button type="button" ref={node => {if (node) lineButtons.current.set(row.id,node);else lineButtons.current.delete(row.id)}}
                data-row-id={row.id} className="desk-index-line" aria-pressed={active?.id === row.id}
                aria-label={'Line ' + number + ', ' + row.item + ', ' + (row.handled ? handledLabel(row, entry) : resultTitles[entry.status])}
                onFocus={() => setSelected(row.id)} onClick={() => select(row,'detail')}>
                <span className="desk-line-number">{number}</span><span className="desk-label-wrap"><strong className="desk-line-label">{productName(row)}</strong>
                  {row.handled ? <small className="desk-handled">{handledLabel(row, entry)}</small> :
                    row.section !== 'verify' && <small>Pull {formatQuantity(row.qtyToPull)}{!entry.status && entry.count !== null && ' · Count entered: ' + formatQuantity(entry.count)}</small>}</span>
                {entry.status && <Check className="desk-line-done" size={13} aria-hidden="true" />}
              </button>
              <div className="desk-row-actions">{!readOnly && canBulkFind(row,entry) && <button type="button" className="desk-miss-btn"
                aria-label={'Mark ' + row.item + ' not found'} disabled={busy} onClick={() => markMiss(row)}>Not found</button>}
                {(!fullyHandled(row) || entry.note) && notesButton(row)}</div>
            </div>
          </Fragment>
        })}
        {!visible.length && !inventory.length && <p className="desk-empty">{text ? 'No matching lines in this part.' : 'No unchecked lines in this part.'}</p>}
      </div>
      {(matches.length > 0 || !inventory.length) && <div className="desk-page"><span>{matches.length ? (currentPage * pageSize + 1) + '–' + (currentPage * pageSize + visible.length) + ' of ' + matches.length + ' lines' : '0 lines'}</span>
        {matches.length > pageSize && <div><button type="button" aria-label="Previous page" disabled={!currentPage} onClick={() => {setPage(currentPage - 1);setHighlight('')}}><ChevronLeft size={15} /></button>
          <button type="button" aria-label="Next page" disabled={(currentPage + 1) * pageSize >= matches.length} onClick={() => {setPage(currentPage + 1);setHighlight('')}}><ChevronRight size={15} /></button></div>}</div>}
      {!readOnly && (matches.length > 0 || !inventory.length) && <p className="desk-key-help">Search with a title or a printed line. <kbd>↑</kbd> <kbd>↓</kbd> select a match. <kbd>Enter</kbd> marks it not found.</p>}
      {inventory.length > 0 && <InventoryChecks checks={inventory} outstanding={outstanding} onOutstanding={onOutstanding} busy={busy} />}
    </nav>
    {run.rows.length > 0 && <div className="desk-side">
      <section className="desk-missed" ref={missedPanel} tabIndex={-1} aria-label="Marked not found"><header><h3>Marked not found</h3><span>{missed.length}</span></header>
        {!readOnly && <div className="desk-bulk"><button className="primary-button" type="button" disabled={busy || !openPulls.length}
          onClick={() => onMarkRemainingFound(run.id,part)}>Mark remaining found ({openPulls.length})</button>
          <p>Applies to all unchecked pulls in this part, across every page. Enter partial counts individually.</p>
          {canUndoBulkFound(run,part) && <button className="desk-link" type="button" disabled={busy} onClick={() => onUndoBulkFound(run.id,part)}>Undo bulk found</button>}</div>}
        {missed.length ? <div className="desk-missed-list">{missed.slice(currentMissedPage * pageSize,(currentMissedPage + 1) * pageSize).map(row =>
          <div className="desk-missed-row" key={row.id}><span className="desk-line-number">{lineNumbers.get(row.id)}</span><div>
            <button className="desk-missed-name" type="button" onClick={() => select(row,'detail')}>{productName(row)}</button>
            <small>Pull {formatQuantity(row.qtyToPull)}</small></div>
            <div className="desk-row-actions">{!readOnly && <button type="button" className="desk-link" aria-label={'Remove ' + row.item + ' from not found'}
              disabled={busy} onClick={() => removeMiss(row)}>Remove</button>}{notesButton(row)}</div></div>)}</div> :
          <p className="desk-empty">No lines marked not found in this part.</p>}
        {missed.length > pageSize && <div className="desk-page"><span>Page {currentMissedPage + 1} of {Math.ceil(missed.length / pageSize)}</span>
          <div><button type="button" aria-label="Previous missed page" disabled={!currentMissedPage} onClick={() => setMissedPage(currentMissedPage - 1)}><ChevronLeft size={15} /></button>
            <button type="button" aria-label="Next missed page" disabled={(currentMissedPage + 1) * pageSize >= missed.length} onClick={() => setMissedPage(currentMissedPage + 1)}><ChevronRight size={15}/></button></div></div>}
      </section>
      {!readOnly && verifyRows.length > 0 && <section className="desk-verify" aria-label="Verify Stock">
        <header><h3>Verify Stock</h3></header>
        <div className="desk-bulk">
          <button className="secondary-button" type="button" disabled={busy || uncheckedVerifyCount === 0}
            onClick={() => onMarkRemainingVerifyOut(run.id)}>Mark remaining Confirmed out ({uncheckedVerifyCount})</button>
          <p>Records zero copies for unchecked Verify Stock lines{run.parts > 1 && ' across all printed parts'}.</p>
          {canUndoBulkConfirmedOut(run) && <button className="desk-link" type="button" disabled={busy}
            onClick={() => onUndoBulkVerifyOut(run.id)}>Undo bulk Confirmed out</button>}
        </div>
      </section>}
      {active && <section className="desk-inspector" ref={inspector} tabIndex={-1} aria-label="Selected item entry">
        <header><h3>Item entry</h3><span>Line {lineNumbers.get(active.id)}</span>
          <button type="button" className="desk-arrow" aria-label="Previous item" aria-keyshortcuts="ArrowUp" disabled={ordinal === 0} onClick={() => select(ordered[ordinal - 1], 'detail')}><ChevronLeft size={15} /></button>
          <button type="button" className="desk-arrow" aria-label="Next item" aria-keyshortcuts="ArrowDown" disabled={ordinal + 1 >= ordered.length} onClick={() => select(ordered[ordinal + 1], 'detail')}><ChevronRight size={15} /></button>
          <button type="button" className="desk-arrow" aria-label="Close item entry" onClick={() => {setSelected('');search.current?.focus()}}><X size={15} /></button></header>
        <div className="desk-inspector-body"><p className="desk-section-label">{title(active)}</p><h4>{active.item}</h4>
          <div className="desk-quantities">{active.section !== 'verify' && <span>Qty to pull <strong>{formatQuantity(active.qtyToPull)}</strong></span>}
            <span>Current stock <strong>{formatQuantity(active.currentStock)}{active.originalStock !== undefined && ' (' + formatQuantity(active.originalStock) + ')'}</strong></span></div>
          {!!active.handled && <p className="desk-incoming desk-handled">{handledLabel(active, result(active))}</p>}
          {active.detail && <p className="desk-context">{!!active.handled && 'On paper · '}{active.detail}</p>}
          {active.note && <p className="desk-context"><b>Prior note</b> · {active.note}</p>}
          {active.unchecked && <p className="desk-context">Unchecked on the prior sheet</p>}
          <ItemEntry key={active.id} row={active} entry={result(active)} readOnly={readOnly || fullyHandled(active)} busy={busy}
            update={value => onUpdateResult(run.id,active.id,value)} />
        </div></section>}
    </div>}
    <p className="sr-only" role="status">{feedback}</p>
  </div>
}

function RunDesk({ run, onNote, onFinish, ...actions }: PartActions & Pick<Props, 'onNote' | 'onFinish'> & { run: ChecklistRun }) {
  const [part, setPart] = useState(run.rows.find(row => !run.results[row.id]?.status)?.part ?? 1)
  const entered = run.rows.filter(row => run.results[row.id]?.status).length
  const readOnly = run.closed || run.consumed || !run.rows.length
  return <>
    {(run.rows.length > 0 || run.parts > 1) && <div className="desk-progress">
      {run.parts > 1 ? <label>Printed part<select value={part} onChange={event => setPart(Number(event.currentTarget.value))}>
        {Array.from({ length: run.parts }, (_, index) => <option key={index} value={index + 1}>Part {index + 1} of {run.parts}</option>)}</select></label>
        : <span>Part 1 of 1</span>}
      <div><progress value={entered} max={run.rows.length || 1} aria-label="Checklist progress" />
        <span aria-live="polite"><TextStateSwap>{entered + ' of ' + run.rows.length + ' entered'}</TextStateSwap></span></div>
    </div>}
    <PaperPart key={part} run={run} part={part} {...actions} />
    <div className="desk-bottom">
      {readOnly ? run.note && <p className="desk-context">Handoff note · {run.note}</p>
        : <HandoffNote value={run.note} onChange={value => onNote(run.id, value)} disabled={actions.busy} />}
      {readOnly ? <strong className="desk-finished">Checklist finished</strong> :
        <button className="primary-button" type="button" disabled={actions.busy || !run.rows.length || entered !== run.rows.length} onClick={() => onFinish(run.id)}>Finish checklist</button>}
    </div>
    {run.rows.some(row => row.age > 0) && <p className="desk-footnote">The subscript after an item name counts regular lists carried forward.</p>}
  </>
}

type ReportAction = { kind: 'choose' } | { kind: 'undo'; target: ChecklistRun } | { kind: 'clear'; reports: ChecklistRun[] }

export default function ChecklistDesk({ runs, rawRuns = runs, selectedId, onSelect, onReprint, onUndoNewest, onClearReports, onNextRegular, nextRegularReady, ...actions }: Props) {
  const run = runs.find(item => item.id === selectedId) ?? runs[0]
  const newest = rawRuns.at(-1)
  const [action, setAction] = useState<ReportAction | null>(null)
  const open = action !== null
  const confirmLabel = action?.kind === 'undo' ? 'Undo newest report' : 'Clear all reports'
  const [deleting, setDeleting] = useState(false)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const deleteButtonRef = useRef<HTMLButtonElement>(null)
  const pickerRef = useRef<HTMLSelectElement>(null)

  useLayoutEffect(() => {
    if (!open) return
    const dialog = dialogRef.current!
    dialog.showModal()
    return () => dialog.close()
  }, [open])
  useLayoutEffect(() => { cancelRef.current?.focus() }, [action])

  function closeDelete(deleted = false) {
    dialogRef.current?.close()
    setAction(null)
    if (deleted || deleteButtonRef.current?.disabled) pickerRef.current?.focus()
    else deleteButtonRef.current?.focus()
  }

  async function confirmDelete() {
    if (!action || action.kind === 'choose' || deleting || actions.busy) return
    setDeleting(true)
    const deleted = action.kind === 'undo' ? await onUndoNewest(action.target) : await onClearReports(action.reports)
    setDeleting(false)
    closeDelete(deleted)
  }

  return <section className="checklist-desk no-print" aria-labelledby="checklist-confirmation-title">
    <header className="desk-header"><h2 id="checklist-confirmation-title">Checklist Confirmation</h2>
      {run && <div className="toolbar-actions"><div className="desk-print-actions">
        <button ref={deleteButtonRef} className="secondary-button desk-delete-icon" type="button" disabled={actions.busy}
          title="Manage reports" aria-label="Manage reports" aria-haspopup="dialog" onClick={() => setAction({kind:'choose'})}><Trash2 size={17} aria-hidden="true" /></button>
        <button className="secondary-button" type="button" disabled={actions.busy} onClick={() => onReprint(run.id)}><Printer size={17} aria-hidden="true" />Reprint</button>
      </div>
        {onNextRegular && <button className="primary-button" type="button" disabled={actions.busy} onClick={onNextRegular}>{nextRegularReady ? 'Next regular print' : 'Prepare next restock'}</button>}</div>}</header>
    {run ? <>
      <label className="desk-packet">Printed run<select ref={pickerRef} value={run.id} onChange={event => onSelect(event.currentTarget.value)}>
        {runs.map(option => <option key={option.id} value={option.id}>{option.kind === 'additional' ? 'Additional' : 'Regular'} · {formatChecklistTimestamp(option.printedAt)}{option.closed || option.consumed ? ' · Finished' : ''}</option>)}
      </select></label>
      <RunDesk key={run.id} run={run} {...actions} />
    </> : <p className="desk-empty">Choose <strong>Print Restock List</strong> to start a checklist.</p>}
    {action && <dialog ref={dialogRef} className="desk-delete-dialog" aria-labelledby="desk-delete-title" aria-describedby={action.kind === 'choose' ? undefined : 'desk-delete-description'}
      onCancel={event => { event.preventDefault(); if (!deleting) closeDelete() }}>
      <PanelReveal open animateOnMount>
        <h2 id="desk-delete-title">{action.kind === 'choose' ? 'Manage reports' : confirmLabel + '?'}</h2>
        {action.kind === 'choose' && <div className="desk-report-options">
          <button type="button" className="secondary-button" disabled={actions.busy || !newest} onClick={() => { if (newest) setAction({kind:'undo', target:newest}) }}>
            <Undo2 size={17} aria-hidden="true" />Undo newest report</button>
          <button type="button" className="secondary-button" disabled={actions.busy || !rawRuns.length} onClick={() => setAction({kind:'clear', reports:rawRuns})}>
            <Trash2 size={17} aria-hidden="true" />Clear all reports</button>
        </div>}
        {action.kind === 'undo' && <p id="desk-delete-description">This removes the {action.target.kind === 'additional' ? 'Additional' : 'Regular'} report printed {formatChecklistTimestamp(action.target.printedAt)} from shared history, including its checklist results and notes.
          {action.target.kind === 'regular' ? ' Unfinished work from earlier reports will return to the queue for the next regular restock.' : ' Earlier reports will keep their pending items.'}
          {' '}Outstanding Items keeps recorded inventory activity and Teams history.</p>}
        {action.kind === 'clear' && <p id="desk-delete-description">This permanently clears {action.reports.length} saved {action.reports.length === 1 ? 'report' : 'reports'} from the queue, including all checklist results, notes and pending items on those reports. Outstanding Items keeps open discrepancies, recorded inventory activity and Teams history. This cannot be undone.</p>}
        <div className="desk-delete-actions">
          <button ref={cancelRef} type="button" className="secondary-button" disabled={deleting} onClick={() => closeDelete()}>Cancel</button>
          {action.kind !== 'choose' && <button type="button" className="secondary-button desk-delete-confirm" disabled={deleting || actions.busy} onClick={() => void confirmDelete()}>
            <TextStateSwap>{deleting ? (action.kind === 'undo' ? 'Undoing…' : 'Clearing…') : confirmLabel}</TextStateSwap>
          </button>}
        </div>
      </PanelReveal>
    </dialog>}
  </section>
}
