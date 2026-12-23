import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { TriangleAlert, ChevronDown, ChevronLeft, ChevronRight, History, MessageSquare, RefreshCw, Search, X } from 'lucide-react'
import { AnimatedCheckbox, SlidingTabs, TextStateSwap } from '@rrg/ui-motion'
import MotionDetails from './MotionDetails'
import { formatChecklistTimestamp as timestamp } from './lib/checklist'
import { formatQuantity as qty, type ReportSettings } from './lib/restock'
import { priorityReason, type Delivery, type ItemChange, type ItemEvent, type OutstandingItem, type OutstandingState } from './lib/outstanding.mjs'
import OutstandingEditor, { type EditRequest } from './OutstandingEditor'
import OutstandingPrint from './OutstandingPrint'
import Review from './OutstandingReview'
import './OutstandingItems.css'

export { FinishReview } from './OutstandingReview'

type Props = {
  state: OutstandingState
  settings?: ReportSettings
  busy: boolean
  error?: string
  onSubmit: (changes: ItemChange[], at: string) => Promise<boolean>
  focusItem?: { id: string, found: boolean }
  onClose: () => void
  onRefresh?: () => void
}

const pageSize = 25
const dateFormat = new Intl.DateTimeFormat('en-US', {timeZone:'America/Chicago',dateStyle:'medium'})
const date = (iso: string) => Number.isFinite(Date.parse(iso)) ? dateFormat.format(new Date(iso)) : 'Unknown date'
const deliveryStatus = {pending:'Pending', posted:'Posted', failed:'Failed', review:'Needs review'}

function DeliveryInfo({ delivery }: {delivery: Delivery}) {
  if (delivery.cancelled) return <small>Teams update cancelled</small>
  const label = delivery.kind === 'report' ? 'Original report' : delivery.kind === 'reply' ? 'Teams reply' : 'Teams post'
  const link = delivery.link && /^https:\/\/teams\.(microsoft\.com|cloud\.microsoft)\//i.test(delivery.link)
  return <small className={'oi-delivery oi-' + delivery.status}>
    {link ? <a href={delivery.link} target="_blank" rel="noopener noreferrer">{label}</a> : label}
    {' · ' + deliveryStatus[delivery.status]}
    {delivery.error && ' · ' + delivery.error}
    {delivery.status === 'review' && ' · Check the conversation and workflow history before retrying.'}
  </small>
}

function ProductHistory({ item, deliveries, correct }: {
  item: OutstandingItem
  deliveries: Map<string, Delivery>
  correct?: (event: ItemEvent) => void
}) {
  const report = item.reportId && deliveries.get(item.reportId)
  return <MotionDetails className="oi-history" summary={<>
    <History size={14} aria-hidden="true" /> History <ChevronDown className="summary-chevron" size={14} aria-hidden="true" />
  </>}>
    <div className="oi-history-meta">
      <span>First reported {timestamp(item.firstAt)}</span><span>Last reported {timestamp(item.lastAt)}</span>
      <span>Stock as of {timestamp(item.stockAt)}</span>
      {report && <DeliveryInfo delivery={report} />}
    </div>
    <ol>{[...item.history].reverse().map(event => {
      const delivery = deliveries.get(event.deliveryId ?? '')
      return <li key={event.id}>
        <time dateTime={event.at}>{timestamp(event.at)}
          {event.part && ' · Part ' + event.part}{event.line && ' · Line ' + event.line}</time>
        <div>{event.label}
          {event.note && <p className="oi-note">{event.note}</p>}
          {event.cancelled ? <small>Teams update cancelled</small> : delivery && <DeliveryInfo delivery={delivery} />}
          {event.label === 'Progress note' && !event.deliveryId && <small className="oi-delivery">Internal note</small>}
        </div>
        {correct && !!event.restorable && <button className="oi-button" type="button"
          onClick={() => correct(event)}>{item.quantity ? 'Correct' : 'Reopen'}</button>}
      </li>
    })}</ol>
  </MotionDetails>
}

function ItemRow({ item, deliveries, selected, onSelect, edit, staged }: {
  item: OutstandingItem
  deliveries: Map<string, Delivery>
  selected: boolean
  onSelect: () => void
  edit: (request: EditRequest) => void
  staged?: EditRequest
}) {
  const open = item.quantity > 0
  const blank = {id:item.id, version:item.version}
  const action = priorityReason(item)
  const newest = item.history.findLast(event => event.restorable)
  const correction = (event: ItemEvent) => edit({ change:{...blank, reverseId:event.id, restore:event.restorable} })
  // Earlier delivery receipts stay in history after a later outcome. A historical
  // import may have an unlinked report even though the product is resolved.
  const latest = item.history.findLast(event => event.deliveryId)
  const delivery = deliveries.get(latest?.deliveryId ?? '')
  const alert = delivery && !delivery.cancelled && !delivery.unrecoverable && (open || delivery.kind !== 'report') &&
    (delivery.status === 'review' || delivery.status === 'failed')
  return <article className="oi-row" data-item={item.id} aria-label={item.item}>
    <div className="oi-row-body">
      {open && <label className="oi-selection">
        <AnimatedCheckbox aria-label={'Select ' + item.item + ' for printing'} checked={selected} onChange={onSelect} />
      </label>}
      <div className="oi-product">
        <small>{item.category}</small>
        <h4>{item.item}</h4>
        {open && action && <span>{action}</span>}
        {alert && <span className="oi-alert">Check Teams delivery in History</span>}
      </div>
      <dl>
        {open ? <>
          <div><dt>Outstanding</dt><dd>{qty(item.quantity)}</dd></div>
          <div><dt>To pull</dt><dd>{qty(item.pull)}</dd></div>
        </> : <div><dt>Resolved</dt><dd>{date(item.history.at(-1)?.at ?? item.lastAt)}</dd></div>}
        {item.verify > 0 && <div><dt>Verify</dt><dd>{qty(item.verify)}</dd></div>}
        <div><dt>Listed</dt><dd>{item.stock === null ? 'Unknown' : qty(item.stock)}</dd></div>
        <div><dt>Days missed</dt><dd>{item.days.length}</dd></div>
      </dl>
      <div className="oi-actions">
        {staged ? <button type="button" className="oi-button oi-edit" onClick={() => edit(staged)}>Edit draft</button> : open ? <>
          <button type="button" className="oi-button" onClick={() => edit({change:{...blank, found:item.quantity}})}>
            Found</button>
          <button type="button" className="oi-button" onClick={() => edit({change:blank})}>Update</button>
          <button type="button" className="oi-button" onClick={() => edit({change:blank, noteOnly:true})}>
            <MessageSquare size={14} aria-hidden="true" />Note</button>
        </> : newest && <button type="button" className="oi-button" onClick={() => correction(newest)}>Reopen</button>}
      </div>
    </div>
    <div className="oi-row-sub">
      <span>Last reported {date(item.lastAt)}</span>
      <ProductHistory item={item} deliveries={deliveries} correct={staged ? undefined : correction} />
    </div>
  </article>
}

export default function OutstandingItems({state, settings, busy, error, onSubmit, onClose, onRefresh, focusItem}: Props) {
  const [resolved, setResolved] = useState(false)
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState(new Set<string>())
  const [page, setPage] = useState(0)
  const [drafts, setDrafts] = useState(new Map<string, EditRequest>())
  const [editing, setEditing] = useState<EditRequest | null>(null)
  const [review, setReview] = useState(false)
  const [notice, setNotice] = useState('')
  const start = useRef<HTMLDivElement>(null)
  const submitButton = useRef<HTMLButtonElement>(null)
  const recentDraft = useRef<string | undefined>(undefined)
  const opened = useRef<typeof focusItem>(undefined)
  const itemById = new Map(state.items.map(item => [item.id, item]))
  const deliveries = new Map(state.deliveries.map(delivery => [delivery.id, delivery]))
  const current = editing && itemById.get(editing.change.id)
  const openItems = state.items.filter(item => item.quantity > 0)
  const categories = [...new Set(state.items.map(item => item.category))].sort((a,b) => a.localeCompare(b))
  const query = search.trim().toLowerCase()
  const matches = state.items.filter(item => (!category || item.category === category) && item.item.toLowerCase().includes(query))
  const actionable = matches.filter(item => item.quantity && priorityReason(item))
  const recheck = matches.filter(item => item.quantity && !priorityReason(item))
  const groups = resolved ? [{title:'Resolved', items:matches.filter(item => !item.quantity)
    .sort((a,b) => (b.history.at(-1)?.at ?? b.lastAt).localeCompare(a.history.at(-1)?.at ?? a.lastAt))}]
    : [{title:'Action needed',items:actionable}, {title:'Check again',items:recheck}]
      .filter(group => !status || group.title === status)
  const total = groups.reduce((sum,group) => sum + group.items.length,0)
  const pages = Math.ceil(total / pageSize)
  const currentPage = Math.min(page, Math.max(0,pages-1))
  const selectedCount = openItems.filter(item => selected.has(item.id)).length

  useLayoutEffect(() => {
    if (!recentDraft.current) return
    const rows = start.current?.parentElement?.querySelectorAll<HTMLElement>('[data-item]')
    const row = Array.from(rows ?? []).find(node => node.dataset.item === recentDraft.current)
    const edit = row?.querySelector<HTMLButtonElement>('.oi-edit')
    // A check-only action can start several screens below this workspace.
    if (recentDraft.current === focusItem?.id || !edit) {
      submitButton.current?.scrollIntoView?.({block:'nearest'})
      submitButton.current?.focus({preventScroll:true})
    } else edit.focus({preventScroll:true})
    recentDraft.current = undefined
  }, [drafts, focusItem])

  useEffect(() => {
    if (!drafts.size) return
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [drafts.size])

  useEffect(() => {
    if (!focusItem) { opened.current = undefined; return }
    if (opened.current === focusItem) return
    const item = state.items.find(entry => entry.id === focusItem.id)
    if (!item) return
    opened.current = focusItem
    setResolved(!item.quantity)
    setPage(0)
    setSearch(item.item)
    setCategory('')
    setStatus('')
    if (item.quantity) setEditing(drafts.get(item.id) ?? {
      change:{id:item.id, version:item.version, ...(focusItem.found ? {found:item.quantity} : {})},
    })
    else setNotice(item.item + ' was already resolved.')
  }, [focusItem, drafts, state.items])

  function changePage(index: number) {
    setPage(index)
    start.current?.scrollIntoView?.({block:'start'})
    start.current?.focus({preventScroll:true})
  }

  function removeDraft(id: string) {
    const next = new Map(drafts)
    next.delete(id)
    setDrafts(next)
  }

  async function confirm(changes: ItemChange[], at: string) {
    const saved = await onSubmit(changes, at)
    if (saved) {
      setDrafts(new Map())
      setReview(false)
      setNotice(changes.length === 1 ? 'Update saved.' : changes.length + ' updates saved.')
    }
    return saved
  }

  let offset = currentPage * pageSize
  return <section className="oi oi-workspace" aria-label="Outstanding Items">
    <header className="oi-head">
      <h2>Outstanding Items</h2>
      <div className="oi-actions">
        <OutstandingPrint items={openItems} selected={selected} settings={settings} />
        {onRefresh && <button type="button" className="oi-icon" aria-label="Refresh outstanding items"
          title="Refresh outstanding items" disabled={busy} onClick={onRefresh}><RefreshCw size={17} /></button>}
        <button type="button" className="oi-icon" aria-label="Close Outstanding Items" onClick={onClose}><X size={20} /></button>
      </div>
    </header>
    <div ref={start} className="oi-tools" tabIndex={-1}>
      <SlidingTabs value={resolved ? 'resolved' : 'open'} role="group" aria-label="Item status" className="oi-tabs">
        {['Outstanding','Resolved'].map((name, index) => <button key={name} type="button"
          data-motion-tab={index ? 'resolved' : 'open'} aria-pressed={resolved === !!index}
          onClick={() => { setResolved(!!index); setPage(0) }}>{name}</button>)}
      </SlidingTabs>
      <label className="oi-search"><Search size={16} aria-hidden="true" />
        <input type="search" aria-label="Search products" placeholder="Search products" value={search}
          onChange={event => { setSearch(event.currentTarget.value); setPage(0) }} />
      </label>
      <select aria-label="Filter by category" value={category} onChange={event => { setCategory(event.currentTarget.value); setPage(0) }}>
        <option value="">All categories</option>
        {categories.map(label => <option key={label} value={label}>{label}</option>)}
      </select>
      {!resolved && <select aria-label="Filter by status" value={status} onChange={event => { setStatus(event.currentTarget.value); setPage(0) }}>
        <option value="">All priorities</option><option>Action needed</option><option>Check again</option>
      </select>}
    </div>
    <div className="oi-meta">
      <span>{total} {total === 1 ? 'product' : 'products'}</span>
      {selectedCount > 0 && <button className="oi-link" type="button" onClick={() => setSelected(new Set())}>
        Clear print selection ({selectedCount})</button>}
      {(category || query || !resolved && status) && <button type="button" className="oi-link" onClick={() => {
        setCategory(''); setSearch(''); setStatus(''); setPage(0)
      }}>Clear filters</button>}
      <span role="status"><TextStateSwap>{busy ? 'Updating…' : notice}</TextStateSwap></span>
    </div>
    {error && <p role="alert" className="oi-error">{error}</p>}
    {!total && <p className="oi-empty">{category || query || !resolved && status ? 'No products match these filters.'
      : resolved ? 'No resolved items yet.' : 'No outstanding items.'}</p>}
    {groups.map(group => {
      const slice = group.items.slice(Math.max(0, offset), Math.max(0, offset + pageSize))
      offset -= group.items.length
      return !slice.length ? null : <section className="oi-group" key={group.title}>
        <h3 className={group.title === 'Action needed' ? 'oi-priority' : undefined}>
          {group.title === 'Action needed' && <TriangleAlert size={16} aria-hidden="true" />}
          <span>{group.title}</span> {group.items.length}
        </h3>
        {slice.map(item => <ItemRow key={item.id} item={item} deliveries={deliveries} selected={selected.has(item.id)}
          onSelect={() => {
            const next = new Set(selected)
            if (next.has(item.id)) next.delete(item.id)
            else next.add(item.id)
            setSelected(next)
          }} edit={setEditing} staged={drafts.get(item.id)} />)}
      </section>
    })}
    {pages > 1 && <nav className="oi-pagination" aria-label="Outstanding Items pages">
      <button className="oi-icon" type="button" aria-label="Previous page" disabled={!currentPage} onClick={() => changePage(currentPage-1)}><ChevronLeft size={17}/></button>
      <span>{currentPage+1} of {pages}</span>
      <button className="oi-icon" type="button" aria-label="Next page" disabled={currentPage+1 === pages} onClick={() => changePage(currentPage+1)}><ChevronRight size={17}/></button>
    </nav>}
    {!!drafts.size && <div className="oi-tray">
      <div className="oi-drafts">
        {[...drafts].map(([id, draft]) => {
          const item = itemById.get(id)
          return <div key={id}>
            <button type="button" className="oi-link" disabled={!item} onClick={() => setEditing(draft)}>
              {item?.item ?? 'Removed item'}{item?.version !== draft.change.version && ' · Review changes'}</button>
            <button className="oi-icon" type="button" aria-label={'Remove draft for ' + item?.item} onClick={() => removeDraft(id)}><X size={14}/></button>
          </div>
        })}
      </div>
      <button ref={submitButton} type="button" className="primary-button" disabled={busy} onClick={() => setReview(true)}>
        Submit Updates ({drafts.size})</button>
    </div>}
    {current && editing && <OutstandingEditor item={current} state={state} request={editing}
      staged={drafts.has(current.id)} onDismiss={() => setEditing(null)}
      onStage={change => {
        recentDraft.current = current.id
        setDrafts(new Map(drafts).set(current.id, {...editing, change}))
        setNotice('')
        setEditing(null)
      }} />}
    {review && <Review proposals={[...drafts.values()].map(entry => entry.change)} state={state} onConfirm={confirm}
      busy={busy} error={error} onBack={() => setReview(false)} />}
  </section>
}
