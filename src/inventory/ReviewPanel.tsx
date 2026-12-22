import { useMemo, useState } from 'react'
import { AnimatedCheckbox } from '@rrg/ui-motion'
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { Activity } from './Activity'
import { money } from './review'
import { summarize } from './reports'
import type { InventoryClient } from './client'
import type { CountRow } from './types'

function Details({ row: r, client: c, close }: { row: CountRow; client: InventoryClient; close: () => void }) {
  const p = r.product
  const [location, setLocation] = useState(p.hh ? 'Hidey Hole' : c.state.locations.find((l) => l !== 'Hidey Hole')!)
  const previous = r.counts[location] ?? 0
  const [correction, setCorrection] = useState<{ value: number; previous: number }>()
  return (
    <section className="inv-focus inv-stack">
      <div className="inv-row spread">
        <h3>{p.name}</h3>
        <button className="inv-btn" onClick={close}>
          <X />
          Close details
        </button>
      </div>
      <span>
        {p.category} · ID {p.id} · SKU {p.sku || '—'} · Reserved {p.reserved} · Cost {money(p.cost)} · Retail{' '}
        {money(p.price)}
      </span>
      <div className="inv-row">
        {c.state.locations
          .filter((l) => (l === 'Hidey Hole') === p.hh)
          .map((l) => (
            <button
              key={l}
              className={'inv-btn' + (l === location ? ' primary' : '')}
              onClick={() => {
                setLocation(l)
                setCorrection(undefined)
              }}
            >
              {l} · {r.counts[l] ?? 0}
            </button>
          ))}
      </div>
      {['Counting', 'Reconciliation'].includes(c.state.stage) && (
        <form
          className="inv-row"
          key={location + previous}
          onSubmit={async (e) => {
            e.preventDefault()
            const value = Number(new FormData(e.currentTarget).get('qty'))
            if (!correction || correction.previous !== previous || correction.value !== value) {
              setCorrection({ value, previous })
              return
            }
            if (await c.submit({ type: 'correct', product: p.id, location, previous, quantity: value }))
              setCorrection(undefined)
          }}
        >
          <label>
            Correct count for {location}{' '}
            <input
              type="number"
              min={0}
              max={999999}
              required
              name="qty"
              defaultValue={previous}
              onChange={() => setCorrection(undefined)}
            />
          </label>
          <button className="inv-btn" disabled={c.busy || !c.online}>
            {correction && correction.previous === previous
              ? 'Confirm ' + previous + ' → ' + correction.value
              : 'Correct count'}
          </button>
        </form>
      )}
      <Activity client={c} product={p.id} />
    </section>
  )
}

type SortKey = 'name' | 'expected' | 'total' | 'difference' | 'cost' | 'price' | 'status'
const columns: [SortKey, string][] = [
  ['name', 'Product'],
  ['expected', 'Expected'],
  ['total', 'Counted'],
  ['difference', 'Δ Units'],
  ['cost', 'Δ Cost'],
  ['price', 'Δ Retail'],
  ['status', 'Status'],
]
function value(r: CountRow, k: SortKey) {
  if (k === 'cost' || k === 'price') return r.product[k] * r.difference
  if (k === 'name' || k === 'expected') return r.product[k]
  return r[k]
}
const filters = [
  'All discrepancies',
  'Needs approval',
  'Missing',
  'Shortage',
  'Excess',
  'Previously negative',
  'Negative with stock',
  'Unexpected',
  'Approved',
  'Match',
  'All products',
]
function includes(r: CountRow, filter: string) {
  if (filter === 'All products') return true
  if (filter === 'All discrepancies') return !!r.difference
  if (filter === 'Negative with stock') return r.product.expected < 0 && r.total > 0
  if (filter === 'Approved') return r.approved
  if (filter === 'Needs approval') return r.difference !== 0 && !r.approved
  return filter === r.status
}
type Preview = { rows: CountRow[]; zero: boolean; revision: number; scope: 'selected' | 'filtered' }
export function Review({
  client: c,
  rows,
  all,
  initials,
}: {
  client: InventoryClient
  rows: CountRow[]
  all: boolean
  initials: string
}) {
  const [query, search] = useState('')
  const [filter, choose] = useState(all ? 'All products' : 'All discrepancies')
  const [by, employee] = useState(initials)
  const [location, setLocation] = useState('')
  const [category, selectCategory] = useState('')
  const [sort, order] = useState<SortKey>('name')
  const [direction, reverse] = useState(1)
  const [offset, page] = useState(0)
  const [detail, show] = useState('')
  const [selected, select] = useState(new Set<string>())
  const [preview, confirm] = useState<Preview>()
  const [progress, setProgress] = useState<number | null>(null)
  const approving = progress !== null
  const [result, report] = useState('')
  const categories = useMemo(() => [...new Set(rows.map((r) => r.product.category))].sort(), [rows])
  const people = useMemo(() => [...new Set(rows.flatMap((r) => r.employees))].sort(), [rows])
  const terms = useMemo(() => query.trim().toLowerCase().split(/\s+/), [query])
  const aliases = c.state.aliases
  const learned = useMemo(() => {
    const codes = new Map<string, string[]>()
    for (const [code, ids] of Object.entries(aliases)) {
      for (const id of ids) {
        const entries = codes.get(id)
        if (entries) entries.push(code)
        else codes.set(id, [code])
      }
    }
    return codes
  }, [aliases])
  const filtered = useMemo(
    () =>
      rows
        .filter((r) => {
          const p = r.product
          if (!includes(r, filter) || (by && !r.employees.includes(by)) || (location && !(location in r.counts)))
            return false
          if (category && p.category !== category && !p.category.startsWith(category + ' >> ')) return false
          if (!query) return true
          const text = [p.name, p.category, p.sku, p.id, ...p.codes, ...(learned.get(p.id) ?? [])]
            .join(' ')
            .toLowerCase()
          return terms.every((t) => text.includes(t))
        })
        .sort((a, b) => {
          const left = value(a, sort),
            right = value(b, sort)
          return (
            (typeof left === 'number' && typeof right === 'number'
              ? left - right
              : String(left).localeCompare(String(right))) * direction
          )
        }),
    [rows, filter, by, location, category, query, terms, learned, sort, direction],
  )
  const canApprove = c.state.stage === 'Reconciliation'
  const start = Math.min(offset, Math.max(0, Math.floor((filtered.length - 1) / 30) * 30))
  const details = detail && rows.find((r) => r.product.id === detail)
  const eligible = filtered.filter(
    (r) => r.difference && !r.approved && (!selected.size || selected.has(r.product.id)),
  )
  const impact = preview && summarize(preview.rows)
  function reset() {
    if (approving) return
    page(0)
    select(new Set())
    confirm(undefined)
    show('')
    report('')
  }
  async function approve() {
    if (!preview || approving || c.busy || preview.revision !== c.revision) return
    setProgress(0)
    const pending = new Set(selected)
    let done = 0
    try {
      let expectedRevision = preview.revision
      for (let i = 0; i < preview.rows.length; i += 1000) {
        if (c.revision !== expectedRevision) {
          c.error = 'Review the latest changes before approving the remaining products.'
          c.notify()
          break
        }
        const ids = preview.rows.slice(i, i + 1000).map((r) => r.product.id)
        if (!(await c.submit({ type: 'approve', ids, zero: preview.zero }))) break
        for (const id of ids) pending.delete(id)
        done += ids.length
        setProgress(done)
        expectedRevision++
      }
    } finally {
      // Keep unsaved batches and the other confirmation group selected if a request fails.
      select(pending)
      report(
        'Saved ' +
          done.toLocaleString() +
          ' of ' +
          preview.rows.length.toLocaleString() +
          ' ' +
          preview.scope +
          (preview.rows.length === 1 ? ' product.' : ' products.'),
      )
      confirm(undefined)
      setProgress(null)
    }
  }
  return (
    <div className="inv-stack">
      <div className="inv-filters" onChange={reset}>
        <input
          disabled={approving}
          aria-label="Search products"
          type="search"
          placeholder="Name, SKU, ID or barcode"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select
          disabled={approving}
          aria-label="Review status"
          value={filter}
          onChange={(e) => choose(e.target.value)}
        >
          {filters.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <select
          disabled={approving}
          aria-label="Category"
          value={category}
          onChange={(e) => selectCategory(e.target.value)}
        >
          <option value="">All categories</option>
          {categories.filter(Boolean).map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <select
          disabled={approving}
          aria-label="Employee filter"
          value={by}
          onChange={(e) => employee(e.target.value)}
        >
          <option value="">All employees</option>
          {people.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <select
          disabled={approving}
          aria-label="Location filter"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
        >
          <option value="">All locations</option>
          {c.state.locations.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
      </div>
      <div className="inv-row spread">
        <strong>
          {filtered.length.toLocaleString()} products{selected.size ? ' · ' + selected.size + ' selected' : ''}
        </strong>
        {canApprove && (
          <div className="inv-row">
            {selected.size > 0 && (
              <button className="inv-btn" disabled={approving} onClick={reset}>
                Clear selection
              </button>
            )}
            {[false, true].map((zero) => {
              const batch = eligible.filter((r) => (r.status === 'Missing') === zero)
              return (
                <button
                  key={String(zero)}
                  className="inv-btn"
                  disabled={!batch.length || approving}
                  onClick={() => {
                    report('')
                    confirm({
                      rows: batch,
                      zero,
                      revision: c.revision,
                      scope: selected.size ? 'selected' : 'filtered',
                    })
                  }}
                >
                  {zero ? 'Confirm zero stock' : 'Approve'} · {batch.length} {selected.size ? 'selected' : 'filtered'}
                </button>
              )
            })}
          </div>
        )}
      </div>
      {result && <strong role="status">{result}</strong>}
      {preview && impact && (
        <section className="inv-warning">
          <h3>
            {preview.zero ? 'Confirm zero stock for ' : 'Approve '}
            {preview.rows.length.toLocaleString()} {preview.scope}{' '}
            {preview.rows.length === 1 ? 'product' : 'products'}?
          </h3>
          <p>
            <strong>
              {preview.scope === 'selected' ? 'Only selected products' : 'All filtered products'} awaiting approval
              across all pages.
            </strong>
            {preview.zero
              ? ' This sets missing products to zero.'
              : ' Missing products require separate confirmation.'}
          </p>
          <p>
            {impact.added} added · {impact.removed} removed · Net cost {money(impact.cost.net)} · Net retail{' '}
            {money(impact.retail.net)} · Gross cost change {money(impact.cost.gross)}
          </p>
          {approving && (
            <strong role="status">
              Saved {progress.toLocaleString()} of {preview.rows.length.toLocaleString()} {preview.scope} products…
            </strong>
          )}
          {preview.revision !== c.revision && !approving && <p>The count changed. Refresh your selection first.</p>}
          <div className="inv-row">
            <button disabled={approving} className="inv-btn" onClick={() => confirm(undefined)}>
              Cancel
            </button>
            <button
              className="inv-btn primary"
              disabled={approving || c.busy || !c.online || preview.revision !== c.revision}
              onClick={approve}
            >
              {approving ? 'Saving…' : preview.zero ? 'Confirm zero stock' : 'Confirm approval'}
            </button>
          </div>
        </section>
      )}
      {details && (
        <div inert={approving}>
          <Details key={details.product.id} row={details} client={c} close={() => show('')} />
        </div>
      )}
      <div className="inv-table">
        <table>
          <thead>
            <tr>
              {canApprove && <th>Pick</th>}
              {columns.map(([key, name]) => (
                <th key={key} aria-sort={sort === key ? (direction > 0 ? 'ascending' : 'descending') : 'none'}>
                  <button
                    disabled={approving}
                    onClick={() => {
                      reverse(sort === key ? -direction : 1)
                      order(key)
                      page(0)
                    }}
                  >
                    {name}
                    {sort === key && (direction > 0 ? <ArrowUp /> : <ArrowDown />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.slice(start, start + 30).map((r) => {
              const p = r.product
              return (
                <tr key={p.id}>
                  {canApprove && (
                    <td>
                      {r.difference !== 0 && !r.approved && (
                        <AnimatedCheckbox
                          disabled={approving}
                          aria-label={'Select ' + p.name + ' ' + p.id}
                          checked={selected.has(p.id)}
                          onChange={(e) => {
                            const copy = new Set(selected)
                            if (e.target.checked) copy.add(p.id)
                            else copy.delete(p.id)
                            select(copy)
                            confirm(undefined)
                            report('')
                          }}
                        />
                      )}
                    </td>
                  )}
                  <td>
                    <button
                      disabled={approving}
                      className="inv-link"
                      onClick={(e) => {
                        show(p.id)
                        e.currentTarget.closest('.inv-table')?.parentElement?.scrollIntoView({ block: 'start' })
                      }}
                    >
                      {p.name}
                    </button>
                    <small>
                      {p.id} · {p.category}
                    </small>
                    <small>
                      {Object.entries(r.counts)
                        .map(([name, n]) => name + ' ' + n)
                        .join(' · ')}{' '}
                      {r.employees.join(', ')}
                    </small>
                  </td>
                  <td>{p.expected}</td>
                  <td>{r.total}</td>
                  <td className={r.difference < 0 ? 'inv-loss' : 'inv-gain'}>
                    {r.difference > 0 ? '+' : ''}
                    {r.difference}
                  </td>
                  <td>{money(r.difference * p.cost)}</td>
                  <td>{money(r.difference * p.price)}</td>
                  <td>
                    {r.status}
                    {r.approved && (
                      <small className="inv-gain">
                        <Check /> Approved
                      </small>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="inv-row">
        <button className="inv-btn" disabled={approving || !start} onClick={() => page(start - 30)}>
          <ChevronLeft />
          Previous
        </button>
        {filtered.length ? start + 1 : 0}–{Math.min(start + 30, filtered.length)} of {filtered.length}
        <button
          className="inv-btn"
          disabled={approving || start + 30 >= filtered.length}
          onClick={() => page(start + 30)}
        >
          Next
          <ChevronRight />
        </button>
      </div>
    </div>
  )
}
