import { useState } from 'react'
import { AnimatedCheckbox } from '@rrg/ui-motion'
import { Check } from 'lucide-react'
import type { InventoryCandidate, OrphanDecision, Resolution } from './catalog'
import type { Draft, Review } from './catalogReview'
import type { Product } from './types'

type Props = { draft: Draft; review: Review; busy: boolean; change: (next: Draft) => void }
const pageSize = 12
const choiceLimit = 30

function matches(p: Product, term: string) {
  return [p.id, p.sku, p.name, p.category, ...p.codes].some((v) => v.toLowerCase().includes(term))
}

function InventoryRow({ item, draft, review, busy, change }: Props & { item: InventoryCandidate }) {
  const [text, search] = useState('')
  const picked = draft.pairs[item.row]
  const product = picked?.id ? review.byId.get(picked.id) : undefined
  const term = text.trim().toLowerCase()
  const choices = new Map<string, Product>()
  function offer(p?: Product) {
    if (p && p.hh === item.hh && !review.taken.has(p.id) && (!term || matches(p, term))) choices.set(p.id, p)
  }
  // Keep the selected ID and exact suggestions accessible without mounting
  // thousands of options on every row. Search always considers the full list.
  if (product) choices.set(product.id, product)
  for (const id of item.candidateIds) {
    if (choices.size > choiceLimit) break
    offer(review.byId.get(id))
  }
  for (const p of review.open) {
    if (choices.size > choiceLimit) break
    offer(p)
  }
  const needSource = product && product.expected !== item.expected
  const complete = picked && (!needSource || picked.source)
  function select(id: string) {
    const pairs = { ...draft.pairs }
    const singles = { ...draft.singles }
    if (!id) delete pairs[item.row]
    else {
      pairs[item.row] = { row: item.row, id: id === 'exclude' ? null : id }
      delete singles[id]
    }
    search('')
    change({ ...draft, pairs, singles, undo: undefined })
  }
  return (
    <div className="inv-issue">
      <div>
        <strong>
          {complete && <Check />} {item.name}
        </strong>
        <small>
          Row {item.row} · Balance {item.expected} · ${item.price.toFixed(2)} · {item.category}
        </small>
        {product && product.category !== item.category && (
          <small>ReorderList category · {product.category}</small>
        )}
      </div>
      <div className="inv-match">
        {!product && (text || review.open.length > choiceLimit) && (
          <input
            type="search"
            value={text}
            disabled={busy}
            aria-label={'Find ProductID for row ' + item.row}
            placeholder="Search name, SKU, ID or barcode"
            onChange={(e) => search(e.target.value)}
          />
        )}
        <select
          aria-label={'Match row ' + item.row}
          disabled={busy}
          value={picked ? (picked.id ?? 'exclude') : ''}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">{product ? 'Clear match' : 'Choose ProductID…'}</option>
          {[...choices.values()].slice(0, choiceLimit).map((p) => (
            <option key={p.id} value={p.id}>
              {p.id} · {p.name} · {p.category} · {p.sku} · Stock {p.expected} · ${p.price.toFixed(2)}
            </option>
          ))}
          <option value="exclude">Exclude this inventory row</option>
        </select>
        {!product && choices.size > choiceLimit && (
          <small>First {choiceLimit} shown. Search to narrow the list.</small>
        )}
        {!product && term && !choices.size && <small>No matching IDs available.</small>}
        {product && (
          <small>
            ID {product.id} · In Stock {product.expected}
            {product.sku && ' · ' + product.sku}
          </small>
        )}
      </div>
      {product && needSource && (
        <select
          aria-label="Stock source"
          disabled={busy}
          value={picked.source ?? ''}
          onChange={(e) =>
            change({
              ...draft,
              undo: undefined,
              pairs: {
                ...draft.pairs,
                [item.row]: { ...picked, source: e.target.value as Resolution['source'] },
              },
            })
          }
        >
          <option value="">Choose quantity…</option>
          <option value="inventory">Balance {item.expected}</option>
          <option value="reorder">In Stock {product.expected}</option>
        </select>
      )}
    </div>
  )
}

export function ImportRows(props: Props) {
  const { draft, review, busy, change } = props
  const [unresolvedOnly, filter] = useState(true)
  const [page, go] = useState(0)
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()
  const { quantities, manual, pendingIds, open, byId } = review
  // Pairing removes the corresponding ID. Only ask about leftover IDs once
  // the inventory rows have been reviewed.
  const pending = quantities.length || manual.length ? [...quantities, ...manual] : pendingIds
  const rows = unresolvedOnly ? pending : [...draft.data.inventory, ...open]
  const filtered = !term
    ? rows
    : rows.filter((item) => {
        if (!('row' in item)) return matches(item, term)
        const id = draft.pairs[item.row]?.id
        const p = id && byId.get(id)
        return (
          (p && matches(p, term)) ||
          [item.name, item.category, String(item.row)].some((s) => s.toLowerCase().includes(term))
        )
      })
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const current = Math.min(page, pages - 1)
  return (
    <div>
      <div className="inv-row spread">
        <label className="inv-row">
          <AnimatedCheckbox
            checked={unresolvedOnly}
            disabled={busy}
            onChange={(e) => {
              filter(e.target.checked)
              go(0)
            }}
          />
          Unresolved only
        </label>
        {rows.length > 0 && (
          <input
            type="search"
            aria-label="Search review rows"
            placeholder="Search review rows"
            value={query}
            disabled={busy}
            onChange={(e) => {
              search(e.target.value)
              go(0)
            }}
          />
        )}
      </div>
      {rows.length > 0 && (
        <div className="inv-issues">
          {!filtered.length && (
            <p className="inv-muted">No matching rows. Clear the search to see all rows.</p>
          )}
          {filtered.slice(current * pageSize, (current + 1) * pageSize).map((item) => {
            if ('row' in item) return <InventoryRow key={'i' + item.row} item={item} {...props} />
            return (
              <div className="inv-issue" key={'r' + item.id}>
                <div>
                  <strong>
                    {draft.singles[item.id] && <Check />} {item.name}
                  </strong>
                  <small>
                    {item.category} · ID {item.id} · In Stock {item.expected}
                  </small>
                </div>
                <select
                  aria-label={'Unpaired ID ' + item.id}
                  disabled={busy}
                  value={draft.singles[item.id]?.action ?? ''}
                  onChange={(e) => {
                    const singles = { ...draft.singles }
                    if (!e.target.value) delete singles[item.id]
                    else
                      singles[item.id] = { id: item.id, action: e.target.value as OrphanDecision['action'] }
                    change({ ...draft, singles, undo: undefined })
                  }}
                >
                  <option value="">Review unpaired product…</option>
                  <option value="include">Use In Stock ({item.expected})</option>
                  <option value="exclude">Exclude this product</option>
                </select>
              </div>
            )
          })}
        </div>
      )}
      {pages > 1 && (
        <div className="inv-row">
          <button className="inv-btn" disabled={busy || !current} onClick={() => go(current - 1)}>
            Previous
          </button>
          Page {current + 1} of {pages}
          <button
            className="inv-btn"
            disabled={busy || current + 1 === pages}
            onClick={() => go(current + 1)}
          >
            Next
          </button>
        </div>
      )}
    </div>
  )
}
