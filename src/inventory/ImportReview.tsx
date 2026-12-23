import { useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, Check, ChevronDown, Undo2 } from 'lucide-react'
import MotionDetails from '../MotionDetails'
import type { Product } from './types'
import { message } from './client'
import {
  applyBulk,
  differentDates,
  inspectCatalog,
  reviewDraft,
  reviewedProducts,
  undoBulk,
  type Draft,
} from './catalogReview'
import { ImportRows } from './ImportRows'

type Props = {
  draft: Draft
  change: (next: Draft) => void
  replace: () => void
  upload: (products: Product[]) => void
  busy: boolean
  online: boolean
  error: string
}

const count = (n: number, word: string) => n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's')

function MatchSummary({ draft }: { draft: Draft }) {
  const { data, sources } = draft
  const { moved, duplicates } = data.matchSummary!
  const retained = duplicates.reduce((n, group) => n + group.ids.length, 0)
  return (
    <div className="inv-match-summary">
      <p className="inv-kicker">Import review</p>
      <h2>{data.products.length.toLocaleString()} automatic matches</h2>
      <small>{sources.join(' · ')}</small>
      <small>
        {count(data.excludedInventory, 'InventoryReport row')} and {count(data.excluded, 'ReorderList row')}{' '}
        skipped as non-stock.
        {moved > 0 && <> Matched {count(moved, 'category change')} by unique name and equal stock.</>}
      </small>
      {duplicates.length > 0 && (
        <MotionDetails
          className="inv-duplicates"
          summary={
            <>
              {count(retained, 'ProductID')} kept separate across{' '}
              {count(duplicates.length, 'duplicate name group')}{' '}
              <ChevronDown className="summary-chevron" size={16} />
            </>
          }
        >
          <small>
            Both files agree on every quantity, price and cost in each category. Each ID keeps its own stock
            and barcodes.
          </small>
          <div className="inv-table" tabIndex={0} aria-label="Duplicate names kept separate">
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Product IDs</th>
                </tr>
              </thead>
              <tbody>
                {duplicates.map((group) => (
                  <tr key={group.ids[0]}>
                    <td>
                      {group.name}
                      <small>{group.category}</small>
                    </td>
                    <td>{group.ids.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </MotionDetails>
      )}
    </div>
  )
}

export function ImportReview({ draft, change, replace, upload, busy, online, error }: Props) {
  const catalog = useMemo(() => inspectCatalog(draft.data), [draft.data])
  const review = useMemo(() => reviewDraft(draft, catalog), [draft, catalog])
  const { quantities, manual, pendingIds, include, remaining, excludedRows, excludedIds } = review
  const { data, undo } = draft
  const [confirm, setConfirm] = useState<Product[]>()
  const [issue, warn] = useState('')
  const dateMismatch = differentDates(draft.sources)
  const { changed, balance, stock } = review
  const excluded =
    excludedRows || excludedIds
      ? count(excludedRows, 'inventory row') +
        ' and ' +
        count(excludedIds, 'ProductID') +
        ' excluded manually'
      : 'No manual exclusions'
  const pending = [
    quantities.length && count(quantities.length, 'quantity choice'),
    manual.length && count(manual.length, 'inventory row') + ' to review',
    pendingIds.length && count(pendingIds.length, 'unpaired ID'),
  ]
    .filter(Boolean)
    .join(' · ')
  const bulkMessage =
    undo &&
    ('ids' in undo
      ? 'Included ' + count(undo.ids.length, 'ProductID') + ' using ReorderList stock.'
      : 'Used ' +
        (undo.source === 'inventory' ? 'InventoryReport balance' : 'ReorderList stock') +
        ' for ' +
        count(undo.rows.length, 'product') +
        '.')

  function update(next: Draft) {
    if (busy) return
    warn('')
    setConfirm(undefined)
    change(next)
  }

  return (
    <section className="inv-panel inv-stack inv-import">
      <div className="inv-row spread">
        <MatchSummary draft={draft} />
        <button className="inv-btn" disabled={busy} onClick={replace}>
          Replace files
        </button>
      </div>
      {(dateMismatch || catalog.manyDifferences) && (
        <div className="inv-warning" role="status">
          <strong>
            <AlertTriangle size={17} />{' '}
            {dateMismatch ? 'The file dates differ.' : 'Many products differ between files.'}
          </strong>{' '}
          Check that both exports cover the full store. Export them back-to-back and use Replace files to
          avoid extra review.
        </div>
      )}
      {!confirm && (
        <>
          {bulkMessage && (
            <div className="inv-row spread inv-success">
              <strong role="status">
                <Check size={17} /> {bulkMessage}
              </strong>
              <button className="inv-link" disabled={busy} onClick={() => update(undoBulk(draft))}>
                <Undo2 /> Undo bulk choice
              </button>
            </div>
          )}
          {quantities.length > 0 && (
            <div className="inv-focus inv-bulk">
              <h3>Choose expected stock for {count(quantities.length, 'matched product')}</h3>
              <p>
                {quantities.length === 1
                  ? 'The two files show different quantities.'
                  : 'Choose a source for the entire group across all pages, or choose per row below.'}
              </p>
              {changed > 0 && (
                <p className="inv-muted">
                  {count(changed, 'product')} also changed category. Each name occurs once in each file.
                </p>
              )}
              <div className="inv-row">
                <button
                  className="inv-btn primary"
                  aria-label="Use InventoryReport balance"
                  disabled={busy}
                  onClick={() => update(applyBulk(draft, 'inventory'))}
                >
                  Use InventoryReport balance
                  <span>· {count(balance, 'unit')}</span>
                </button>
                <button
                  className="inv-btn"
                  aria-label="Use ReorderList stock"
                  disabled={busy}
                  onClick={() => update(applyBulk(draft, 'reorder'))}
                >
                  Use ReorderList stock
                  <span>· {count(stock, 'unit')}</span>
                </button>
              </div>
            </div>
          )}
          {include.length > 0 && (
            <div className="inv-focus inv-bulk">
              <h3>{count(include.length, 'unique product')} found only in ReorderList</h3>
              <p>
                Include these IDs across all pages with their In Stock quantities, or review them individually
                below.
              </p>
              <div className="inv-row">
                <button
                  className="inv-btn primary"
                  disabled={busy}
                  onClick={() => update(applyBulk(draft, 'include'))}
                >
                  Include {count(include.length, 'ProductID')}
                </button>
                <span className="inv-muted">
                  {count(
                    include.reduce((n, p) => n + p.expected, 0),
                    'unit',
                  )}{' '}
                  in total
                </span>
              </div>
            </div>
          )}
          {!quantities.length && manual.length > 0 && (
            <p>
              Match each inventory row to a ProductID. Exclude a row only if it is outside the physical count.
            </p>
          )}
          <div className="inv-row spread">
            <div aria-live="polite">
              {remaining ? (
                <strong>{pending}</strong>
              ) : (
                <strong className="inv-gain">
                  <Check size={18} /> All rows accounted for
                </strong>
              )}
              <small>
                {excludedRows || excludedIds ? excluded + ' · ' : ''}This draft stays on this device until
                saved.
              </small>
            </div>
            <button
              className="inv-btn primary"
              disabled={busy || remaining > 0}
              onClick={() => {
                try {
                  setConfirm(reviewedProducts(draft))
                  warn('')
                } catch (e) {
                  warn(message(e))
                }
              }}
            >
              Review catalog <ArrowRight />
            </button>
          </div>
        </>
      )}
      {confirm && (
        <div className="inv-focus inv-bulk">
          <h3>Save {count(confirm.length, 'ProductID')} for this session?</h3>
          <p>
            {count(
              confirm.reduce((n, p) => n + p.expected, 0),
              'unit',
            )}{' '}
            expected across the store. {excluded}.
          </p>
          {(data.inventory.length > 0 || data.reorder.length > 0) && (
            <p className="inv-muted">
              {data.products.length.toLocaleString()} matched automatically ·{' '}
              {count(Object.values(draft.pairs).filter((p) => p.id !== null).length, 'reviewed pair')} ·{' '}
              {count(review.open.length - excludedIds, 'additional ReorderList ID')}
            </p>
          )}
          <div className="inv-row">
            <button className="inv-btn primary" onClick={() => upload(confirm)} disabled={busy || !online}>
              Save catalog
            </button>
            <button className="inv-btn" onClick={() => setConfirm(undefined)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {(error || issue) && (
        <p className="inv-error" role="alert">
          {error || issue}
        </p>
      )}
      {!confirm && (data.inventory.length > 0 || data.reorder.length > 0) && (
        <ImportRows draft={draft} review={review} busy={busy} change={update} />
      )}
    </section>
  )
}
