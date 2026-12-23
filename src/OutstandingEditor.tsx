import { useState } from 'react'
import { AnimatedCheckbox } from '@rrg/ui-motion'
import { formatChecklistTimestamp as timestamp } from './lib/checklist'
import { formatQuantity as qty } from './lib/restock'
import { adjustmentQuantity, previewUpdates, type OutstandingItem, type OutstandingState, type ItemChange } from './lib/outstanding.mjs'
import { QuantityInput, UpdateDialog } from './OutstandingReview'

type Outcome = 'found' | 'received' | 'adjusted' | 'correct'
const outcomes: [Outcome, string][] = [
  ['found', 'Found'],
  ['received', 'New stock received'],
  ['adjusted', 'Inventory adjusted'],
  ['correct', 'Inventory already correct'],
]

export type EditRequest = { change: ItemChange, noteOnly?: boolean }

export default function OutstandingEditor({ state, item, request, staged, onStage, onDismiss }: {
  state: OutstandingState
  item: OutstandingItem
  request: EditRequest
  staged: boolean
  onStage: (change: ItemChange) => void
  onDismiss: () => void
}) {
  const [entry, setEntry] = useState(request.change)
  const {noteOnly} = request
  const correction = item.history.find(event => event.id === entry.reverseId)
  const adjusting = entry.adjusted !== undefined
  const adjusted = adjusting ? adjustmentQuantity(item,entry.found) : 0
  const remaining = item.quantity - (entry.found ?? 0) - adjusted - (entry.correct ?? 0)
  const maxShipment = item.pull + item.verify
  const changed = item.version !== entry.version
  const change: ItemChange = {id:entry.id, version:item.version}
  if (entry.note?.trim()) change.note = entry.note.trim()
  if (noteOnly) {
    if (entry.share) change.share = true
  } else if (entry.reverseId) {
    change.reverseId = entry.reverseId
    change.restore = entry.restore
  } else {
    for (const [key] of outcomes) if (entry[key] !== undefined) change[key] = entry[key]
    if (adjusting) {
      change.adjusted = adjusted
      change.before = entry.before
      change.after = entry.after
    }
  }
  const selected = outcomes.filter(([key]) => entry[key] !== undefined)
  const incomplete = noteOnly || entry.reverseId ? !change.note : !selected.length
  let problem = ''
  if (entry.reverseId) {
    if (!correction?.restorable) problem = 'This update can no longer be reversed.'
    else if (!entry.restore || entry.restore < 0 || entry.restore > correction.restorable) problem = 'Check the quantity to restore.'
  } else if (selected.some(([key]) => key !== 'adjusted' && !(entry[key]! > 0))) problem = 'Enter a positive quantity for each outcome.'
  else if (adjusting && !adjusted) problem = 'All copies are marked found. Reduce the count or clear Inventory adjusted.'
  else if (adjusting && (entry.before === undefined || entry.after === undefined)) {
    problem = 'Enter both Grindless balances.'
  } else if (remaining < -.000001) problem = 'The total exceeds the outstanding quantity.'
  if (!problem && !incomplete) {
    try { previewUpdates(state, [change], new Date().toISOString()) }
    catch (cause) { problem = cause instanceof Error ? cause.message : 'Please review the quantities.' }
  }

  function toggle(key: Outcome, checked: boolean) {
    const next = {...entry}
    if (!checked) delete next[key]
    else if (key === 'adjusted') {
      delete next.correct
      next.adjusted = adjustmentQuantity(item,entry.found)
    } else if (key === 'correct') {
      delete next.adjusted
      next.correct = adjustmentQuantity(item,entry.found)
    } else {
      const limit = key === 'received' ? maxShipment - (entry.found ?? 0) : item.quantity - (entry.correct ?? 0)
      next[key] = Math.max(0, Number(limit.toFixed(2)))
    }
    setEntry(next)
  }

  const title = entry.reverseId ? (item.quantity ? 'Correct an update' : 'Reopen item')
    : noteOnly ? 'Add progress note' : 'Update item'
  const formId = 'oi-update-item'
  return <UpdateDialog title={title} compact busy={false} dismiss={onDismiss} footer={<>
    <button className="secondary-button" type="button" onClick={onDismiss}>Cancel</button>
    <button className="primary-button" type="submit" form={formId} disabled={incomplete || !!problem}>
      {staged ? 'Update draft' : 'Add'}</button>
  </>}>
    <h3>{item.item}</h3>
    <p className="oi-count-change">{qty(item.quantity)} outstanding · {qty(item.pull)} to pull
      {item.verify > 0 && ' · ' + qty(item.verify) + ' to verify'} · Listed stock {item.stock === null ? 'unknown' : qty(item.stock)}</p>
    {changed && <p className="oi-error" role="alert">This product changed on another desk. Check the current counts before keeping this draft.</p>}
    <form id={formId} className="oi-editor" onSubmit={event => {
      event.preventDefault()
      if (!incomplete && !problem) onStage(change)
    }}>
      {entry.reverseId ? <>
        {correction && <p>{timestamp(correction.at)} · {correction.label}</p>}
        <QuantityInput label={correction?.shipment ? 'Copies to restore' : 'Restore to outstanding'} item={item.item}
          value={entry.restore} max={correction?.restorable} onChange={restore => setEntry({...entry, restore})} />
        <p className="oi-muted">This correction leaves Grindless unchanged.</p>
      </> : !noteOnly && <>
        <fieldset className="oi-choices">
          <legend>Outcomes</legend>
          {outcomes.map(([key, label]) => {
            if (key === 'received' && maxShipment <= 0 && entry[key] === undefined) return null
            const active = entry[key] !== undefined
            return <div key={key} className={active ? 'oi-active' : ''}>
              <label className="oi-check">
                <AnimatedCheckbox checked={active} onChange={event => toggle(key, event.currentTarget.checked)} />
                {label}
              </label>
              {active && key !== 'adjusted' && <QuantityInput label="Copies" item={label} value={entry[key]}
                max={key === 'received' ? maxShipment : item.quantity} onChange={value => setEntry({...entry, [key]:value ?? 0})} />}
              {active && key === 'adjusted' && <div className="oi-fields">
                <QuantityInput label="Grindless before" item={item.item} min={null} value={entry.before} onChange={before => setEntry({...entry, before})} />
                <QuantityInput label="Grindless after" item={item.item} min={null} value={entry.after} onChange={after => setEntry({...entry, after})} />
                <small>Confirming marks inventory correct and resolves the remaining copies.</small>
              </div>}
              {active && key === 'received' && !adjusting && <small>Fill the shelf and keep the original copies open.</small>}
              {active && key === 'correct' && <small>The physical count agrees with Grindless.</small>}
            </div>
          })}
        </fieldset>
        {remaining >= -.000001 && <p className="oi-remaining">
          <span>Outstanding after this update</span> <strong>{qty(Math.max(0,remaining))}</strong>
        </p>}
      </>}
      <label className="oi-field">{entry.reverseId ? 'Reason for correction' : noteOnly ? 'Progress note' : 'Teams note (optional)'}
        <textarea rows={3} maxLength={500} required={!!entry.reverseId || noteOnly} value={entry.note ?? ''}
          onChange={event => setEntry({...entry,note:event.currentTarget.value})} />
      </label>
      {noteOnly && <label className="oi-check"><AnimatedCheckbox checked={!!entry.share}
        onChange={event => setEntry({...entry, share:event.currentTarget.checked})} />Share update in Teams</label>}
      {problem && <p role="alert" className="oi-error">{problem}</p>}
    </form>
  </UpdateDialog>
}
