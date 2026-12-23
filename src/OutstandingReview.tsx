import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { PanelReveal, TextStateSwap } from '@rrg/ui-motion'
import MotionDetails from './MotionDetails'
import { formatChecklistTimestamp as timestamp } from './lib/checklist'
import { formatQuantity as qty } from './lib/restock'
import { previewItemChanges, previewUpdates, type ItemChange, type OutstandingItem, type OutstandingState, type ReplyPreview } from './lib/outstanding.mjs'

export function UpdateDialog({ title, busy, dismiss, children, footer, compact }: {
  title: string
  busy: boolean
  dismiss: () => void
  children: ReactNode
  footer: ReactNode
  compact?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  useLayoutEffect(() => {
    const previous = document.activeElement
    const element = dialog.current!
    element.showModal()
    heading.current?.focus()
    return () => {
      element.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  return <dialog ref={dialog} className={'oi oi-dialog no-print' + (compact ? ' oi-compact' : '')} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!busy) dismiss() }}>
    <PanelReveal open animateOnMount contentClassName="oi-dialog-grid">
      <header>
        <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
        <button type="button" className="oi-icon" aria-label="Close" disabled={busy} onClick={dismiss}><X size={19} /></button>
      </header>
      <div className="oi-dialog-content">{children}</div>
      <footer>{footer}</footer>
    </PanelReveal>
  </dialog>
}

export function QuantityInput({ label, item, value, max, min = .01, onChange }: {
  label: string
  item: string
  value?: number
  max?: number
  min?: number | null
  onChange: (value: number | undefined) => void
}) {
  return <label className="oi-field">{label}
    <input type="number" aria-label={label + ' for ' + item} step="0.01" required min={min ?? undefined}
      max={max} value={value === 0 && min !== null && min > 0 ? '' : value ?? ''} onChange={event => {
        const number = event.currentTarget.valueAsNumber
        onChange(Number.isFinite(number) ? number : undefined)
      }} />
  </label>
}

function ChangeLabel({ item, change, result }: {
  item: OutstandingItem, change: ItemChange, result?: Pick<OutstandingItem, 'quantity' | 'pull' | 'verify'>
}) {
  const { found = 0, received = 0, adjusted = 0, correct = 0, restore = 0, reverseId } = change
  const event = reverseId && item.history.find(entry => entry.id === reverseId)
  const labels = [
    found > 0 && 'Found ' + qty(found),
    received > 0 && 'Received ' + qty(received),
    adjusted > 0 && 'Grindless ' + change.before + ' → ' + change.after + ' · Inventory now correct',
    correct > 0 && 'Already correct ' + qty(correct),
    event && 'Correct “' + event.label + '” by ' + qty(restore),
  ].filter(Boolean)
  return <>
    <span>{labels.length ? labels.join(' · ') : change.share ? 'Note for Teams' : 'Internal note'}</span>
    {result && labels.length > 0 && <span className="oi-count-change">
      Outstanding {qty(item.quantity)} → {qty(result.quantity)}
      {item.pull !== result.pull && ' · To pull ' + qty(item.pull) + ' → ' + qty(result.pull)}
      {item.verify !== result.verify && ' · Verify ' + qty(item.verify) + ' → ' + qty(result.verify)}
    </span>}
  </>
}

function ReplyGroups({ previews, state }: {previews: ReplyPreview[], state: OutstandingState}) {
  if (!previews.length) return <p className="oi-muted">No Teams message for these changes.</p>
  const posts = previews.filter(group => group.standalone).length
  const replies = previews.length - posts
  const destinations = [
    replies > 0 && (replies === 1 ? '1 reply' : replies + ' replies'),
    posts > 0 && (posts === 1 ? '1 standalone post' : posts + ' standalone posts'),
  ].filter(Boolean)
  return <MotionDetails className="oi-preview" summary={<>
    <ChevronDown className="summary-chevron" size={16} aria-hidden="true" /> Preview Teams Replies
    <span>{destinations.join(' · ')}</span>
  </>}>
    {previews.map((preview, index) => {
      const report = state.deliveries.find(entry => entry.id === preview.reportId)
      return <section key={preview.reportId ?? index}>
        <strong>{preview.standalone ? 'Standalone post in Restock' : report?.kind === 'standalone'
          ? 'Reply to Inventory Follow-Up' : 'Reply to Inventory Not Found'}
          {report && ' · ' + timestamp(report.at)}</strong>
        <p>{preview.text}</p>
      </section>
    })}
  </MotionDetails>
}

type ReviewProps = {
  state: OutstandingState
  busy: boolean
  error?: string
  proposals: ItemChange[]
  onConfirm: (changes: ItemChange[], at: string) => Promise<boolean>
  onBack: () => void
}

function RecoveryEditor({ item, proposal, change, update }: {
  item: OutstandingItem
  proposal: ItemChange
  change: ItemChange
  update: (change: ItemChange) => void
}) {
  const max = (proposal.found ?? 0) + (proposal.received ?? 0)
  const canReceive = item.pull + item.verify > 0
  const mode = change.received === undefined ? change.found === undefined ? 'skip' : 'found'
    : change.found === undefined ? 'received' : 'both'
  const note = change.note ?? ''
  return <>
    <div className="oi-count-change">{qty(item.quantity)} outstanding · Up to {qty(max)} from this checklist</div>
    <div className="oi-fields">
      <label className="oi-field">Outcome<select aria-label={'Outcome for ' + item.item} value={mode}
        onChange={event => {
          const next = event.currentTarget.value
          const shipped = Math.min(max, item.pull + item.verify)
          update({ ...change, found: next === 'found' ? max : next === 'both' ? 0 : undefined,
            received: next === 'received' ? shipped : next === 'both' ? 0 : undefined })
        }}>
        <option value="found">Found</option>
        {canReceive && <option value="received">New stock received</option>}
        {canReceive && <option value="both">Found + new stock</option>}
        {proposal.allowSkip && <option value="skip">No previous copies recovered</option>}
      </select></label>
      {change.found !== undefined && <QuantityInput label="Found" item={item.item} value={change.found} max={max}
        onChange={value => update({...change, found:value ?? 0})} />}
      {change.received !== undefined && <QuantityInput label="Received" item={item.item} value={change.received} max={Math.min(max,item.pull + item.verify)}
        onChange={value => update({...change, received:value ?? 0})} />}
    </div>
    {mode !== 'skip' && <label className="oi-field">Teams note (optional)
      <input type="text" aria-label={'Teams note for ' + item.item} value={note} maxLength={500}
        onChange={event => update({...change, note:event.currentTarget.value})} />
    </label>}
    <div className="oi-count-change">{qty(item.quantity - (change.found ?? 0))} remaining
      {!!change.received && ' · A shipment leaves the original copies unaccounted for.'}</div>
  </>
}

function Review({ state, busy, proposals, onBack, onConfirm, error, finish = false }: ReviewProps & {finish?: boolean}) {
  const [changes, setChanges] = useState(proposals)
  const [at] = useState(() => new Date().toISOString())
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const items = new Map(state.items.map(item => [item.id, item]))
  let previews: ReplyPreview[] = []
  let results: ReturnType<typeof previewItemChanges> | undefined
  let problem = ''
  const normalized = changes.filter(change => !finish || change.found !== undefined || change.received !== undefined)
    .map(change => {
      const result = {...change}
      delete result.allowSkip
      if (!result.received) delete result.received
      if (!result.found) delete result.found
      if (!change.note?.trim()) delete result.note
      else result.note = change.note.trim()
      return result
    })
  for (const [index, change] of changes.entries()) {
    const current = items.get(change.id)
    if (!current || current.version !== change.version) {
      problem = (current?.item ?? 'This item') + ' changed on another desk. Go back and review the current count.'
      break
    }
    const max = (proposals[index].found ?? 0) + (proposals[index].received ?? 0)
    if (finish && ((change.found ?? 0) + (change.received ?? 0) > max + .000001 ||
      (change.found ?? 1) <= 0 || (change.received ?? 1) <= 0)) {
      problem = 'Enter positive amounts totaling at most ' + qty(max) + ' for ' + current.item + '.'
      break
    }
  }
  if (!problem) {
    try {
      previews = previewUpdates(state, normalized, at)
      if (!finish) results = previewItemChanges(state, normalized, at)
    }
    catch (cause) { problem = cause instanceof Error ? cause.message : 'Review the quantities before saving.' }
  }

  async function confirm() {
    if (busy || saving || problem) return
    setSaving(true)
    try {
      const saved = await onConfirm(normalized, at)
      if (!saved) setSaveError('Updates could not be confirmed. Review your changes and try again.')
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : 'Unable to confirm these updates.')
    } finally { setSaving(false) }
  }

  const heading = finish ? 'Previously Missing Items' : 'Review Inventory Updates'
  const recovered = changes.filter(c => c.found || c.correct || c.adjusted)
  const closed = recovered.filter(c => (c.found ?? 0) + (c.correct ?? 0) + (c.adjusted ?? 0) >= (items.get(c.id)?.quantity ?? Infinity)).length
  const outcomes = [
    ['Resolved', closed],
    ['Partially resolved', recovered.length - closed],
    ['Stock received', changes.filter(c => c.received).length],
    ['Adjusted', changes.filter(c => c.adjusted).length],
    ['Already correct', changes.filter(c => c.correct).length],
    ['Corrections', changes.filter(c => c.reverseId).length],
    ['Notes', normalized.filter(c => c.note).length],
  ].filter(([, count]) => count)
  const warning = problem || error || saveError
  return <UpdateDialog title={heading} busy={saving} dismiss={onBack} footer={<>
    {warning && <p role="alert" className="oi-error">{warning}</p>}
    <button type="button" className="secondary-button" disabled={saving} onClick={onBack}>
      {finish ? 'Back to checklist' : 'Back'}</button>
    <button type="button" className="primary-button" disabled={busy || saving || !!problem || !changes.length} onClick={() => void confirm()}>
      <TextStateSwap>{saving ? 'Saving…' : finish ? 'Confirm & Finish' : 'Confirm Updates'}</TextStateSwap>
    </button>
  </>}>
    {finish && <p>Confirm how many previously missing copies turned up. Go back to correct anything still unchecked.</p>}
    <ul className="oi-outcomes">{outcomes.map(([label, count]) => <li key={label}>{label} <strong>{count}</strong></li>)}</ul>
    <fieldset className="oi-reviews" disabled={busy || saving}>
      {changes.map((change, index) => {
        const item = items.get(change.id)
        if (!item) return null
        return <section key={item.id}>
          <h3>{item.item}</h3>
          {finish ? <RecoveryEditor proposal={proposals[index]} item={item} change={change}
            update={edited => setChanges(changes.map((value, i) => i === index ? edited : value))} />
            : <>
              <ChangeLabel item={item} change={change} result={results?.get(item.id)} />
              {change.note?.trim() && <p className="oi-note">{change.note.trim()}</p>}
            </>}
        </section>
      })}
    </fieldset>
    {!problem && <ReplyGroups previews={previews} state={state} />}
  </UpdateDialog>
}

export function FinishReview(props: ReviewProps) {
  return <Review {...props} finish />
}

export default Review
