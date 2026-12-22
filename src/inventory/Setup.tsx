import { useEffect, useState } from 'react'
import { AnimatedCheckbox } from '@rrg/ui-motion'
import { FileCheck2, FileUp, ArrowRight, Check, X } from 'lucide-react'
import { clearDraft, draftDB } from './drafts'
import { parseCatalog, resolveCatalog } from './catalog'
import type { CatalogDraft, OrphanDecision, Resolution } from './catalog'
import { message, type InventoryClient } from './client'

type Draft = {
  data: CatalogDraft
  sources: string[]
  pairs: Record<number, Resolution>
  singles: Record<string, OrphanDecision>
}
export function Setup({ client: c }: { client: InventoryClient }) {
  const key = c.auth.session + '|' + c.epoch
  const [draft, setDraft] = useState<Draft>()
  const [files, setFiles] = useState<(File | undefined)[]>([])
  const [processing, working] = useState(false)
  const busy = processing || c.busy
  const [error, warn] = useState('')
  const [query, search] = useState('')
  const [unresolvedOnly, filterIssues] = useState(false)
  const [review, showReview] = useState(false)
  const [ready, loaded] = useState(false)
  const [page, go] = useState(0)
  useEffect(() => {
    let live = true
    void draftDB()
      .then(async (db) => {
        const result = await db.get('drafts', key)
        const decisions = await db.get('drafts', key + '-decisions')
        db.close()
        if (live && result) setDraft({ ...result, ...decisions })
      })
      .catch((e) => warn(message(e)))
      .finally(() => loaded(true))
    return () => {
      live = false
    }
  }, [key])
  async function save(next: Draft, initial = false) {
    const db = await draftDB()
    const tx = db.transaction('drafts', 'readwrite')
    if (initial) await tx.store.put({ data: next.data, sources: next.sources }, key)
    await tx.store.put({ pairs: next.pairs, singles: next.singles }, key + '-decisions')
    await tx.done
    db.close()
  }
  async function read() {
    if (busy || !files[0] || !files[1]) return
    working(true)
    warn('')
    try {
      const next = {
        data: parseCatalog(await files[0].text(), await files[1].text()),
        sources: files.map((f) => f!.name),
        pairs: {},
        singles: {},
      }
      await save(next, true)
      setDraft(next)
    } catch (e) {
      warn(message(e))
    } finally {
      working(false)
    }
  }
  if (!ready) return <section className="inv-panel">Checking for a saved import…</section>
  if (!draft)
    return (
      <section className="inv-panel">
        <p className="inv-kicker">Setup</p>
        <h2>Load the full store inventory</h2>
        <p className="inv-muted">
          Use both Grindless exports from the same stock snapshot. Sales and receiving should stay paused throughout
          the count.
        </p>
        <div className="inv-files">
          {['InventoryReport', 'ReorderList'].map((name, i) => (
            <label className={'inv-file' + (files[i] ? ' ready' : '')} key={name}>
              {files[i] ? <FileCheck2 /> : <FileUp />}
              <strong>{name}</strong>
              <span>{i ? 'Product IDs, SKUs and barcodes' : 'Expected quantities, cost and price'}</span>
              <input
                type="file"
                accept=".csv"
                aria-label={name}
                disabled={busy}
                onChange={(e) => {
                  const f = files.slice()
                  f[i] = e.target.files?.[0]
                  setFiles(f)
                }}
              />
            </label>
          ))}
        </div>
        {error && (
          <p className="inv-error" role="alert">
            {error}
          </p>
        )}
        <button className="inv-btn primary" disabled={busy || !files[0] || !files[1]} onClick={read}>
          {busy ? 'Checking files…' : 'Compare files'} <ArrowRight />
        </button>
      </section>
    )
  const { data, pairs, singles } = draft
  const taken = new Set(Object.values(pairs).map((r) => r.id))
  const open = data.reorder.filter((p) => !taken.has(p.id))
  const byId = new Map(data.reorder.map((p) => [p.id, p]))
  const issues = [...data.inventory, ...open]
  function resolved(item: (typeof issues)[number]) {
    if (!('row' in item)) return !!singles[item.id]
    const pair = pairs[item.row]
    if (!pair) return false
    if (pair.id === null) return true
    const product = byId.get(pair.id)
    return !!product && (item.expected === product.expected || !!pair.source)
  }
  const pending = issues.filter((item) => !resolved(item))
  const remaining = pending.length
  const exclusions =
    Object.values(pairs).filter((p) => !p.id).length + open.filter((p) => singles[p.id]?.action === 'exclude').length
  const choices = data.reorder.filter(
    (p) => !query || [p.name, p.id, p.category, p.sku].join(' ').toLowerCase().includes(query.toLowerCase()),
  )
  const rows = unresolvedOnly ? pending : issues
  const pages = Math.max(1, Math.ceil(rows.length / 12))
  const current = Math.min(page, pages - 1)
  function change(next: Draft) {
    if (busy) return
    showReview(false)
    setDraft(next)
    void save(next).catch((e) => warn('Could not save this draft. ' + message(e)))
  }
  async function upload() {
    if (!draft || busy) return
    working(true)
    warn('')
    try {
      const products = resolveCatalog(
        data,
        Object.values(pairs),
        open.map((p) => singles[p.id]),
      )
      await c.upload(products)
      await clearDraft(key)
    } catch (e) {
      warn(message(e))
    } finally {
      working(false)
    }
  }
  return (
    <section className="inv-panel">
      <div className="inv-row spread">
        <div>
          <p className="inv-kicker">Import issues</p>
          <h2>{data.products.length.toLocaleString()} automatic matches</h2>
        </div>
        <button
          className="inv-btn"
          disabled={busy}
          onClick={async () => {
            if (!window.confirm('Discard these two files and their review decisions on this device?')) return
            working(true)
            try {
              await clearDraft(key)
              setDraft(undefined)
              setFiles([])
              showReview(false)
              go(0)
              filterIssues(false)
              search('')
              warn('')
            } catch (e) {
              warn(message(e))
            } finally {
              working(false)
            }
          }}
        >
          Replace files
        </button>
      </div>
      <p className="inv-muted">
        {draft.sources.join(' · ')} · {data.excludedInventory} inventory and {data.excluded} reorder non-stock rows
        skipped. This draft stays on this device until saved.
      </p>
      {issues.length > 0 && (
        <>
          <p>
            {data.inventory.length} inventory rows need review. Pair each with one ProductID, choose the balance if it
            differs, then review the {open.length} remaining ReorderList entries. Exclude only entries outside
            physical inventory.
          </p>
          <div className="inv-row spread">
            <input
              type="search"
              placeholder="Filter ProductID choices"
              value={query}
              disabled={busy}
              onChange={(e) => search(e.target.value)}
            />
            <label className="inv-row">
              <AnimatedCheckbox
                checked={unresolvedOnly}
                disabled={busy}
                onChange={(e) => {
                  filterIssues(e.target.checked)
                  go(0)
                }}
              />{' '}
              Unresolved only
            </label>
            <strong>
              {remaining} {remaining === 1 ? 'decision' : 'decisions'} left
            </strong>
          </div>
          <div className="inv-issues">
            {rows.slice(current * 12, current * 12 + 12).map((item) => {
              if ('row' in item) {
                const picked = pairs[item.row]
                const product = picked?.id ? byId.get(picked.id) : undefined
                const opts = choices
                  .filter((p) => p.hh === item.hh && !taken.has(p.id))
                  .sort((a, b) => Number(item.candidateIds.includes(b.id)) - Number(item.candidateIds.includes(a.id)))
                return (
                  <div className="inv-issue" key={item.row}>
                    <div>
                      <strong>
                        {resolved(item) && <Check />} {item.name}
                      </strong>
                      <small>
                        {item.category} · Row {item.row} · Balance {item.expected} · ${item.price.toFixed(2)}
                      </small>
                    </div>
                    <select
                      aria-label={'Match row ' + item.row}
                      disabled={busy}
                      value={picked ? (picked.id ?? 'exclude') : ''}
                      onChange={(e) => {
                        const id = e.target.value
                        const copy = { ...pairs },
                          rest = { ...singles }
                        if (!id) delete copy[item.row]
                        else {
                          const p = byId.get(id)
                          copy[item.row] = { row: item.row, id: p?.id ?? null }
                          if (p) delete rest[p.id]
                        }
                        change({ ...draft, pairs: copy, singles: rest })
                      }}
                    >
                      <option value="">Choose ProductID…</option>
                      <option value="exclude">Exclude this inventory row</option>
                      {[...(product ? [product] : []), ...opts].map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.id} · {p.name} · {p.category} · {p.sku} · Stock {p.expected} · ${p.price.toFixed(2)}
                        </option>
                      ))}
                    </select>
                    {product && product.expected !== item.expected && (
                      <select
                        aria-label="Stock source"
                        disabled={busy}
                        value={picked.source ?? ''}
                        onChange={(e) =>
                          change({
                            ...draft,
                            pairs: {
                              ...pairs,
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
              return (
                <div className="inv-issue" key={'r' + item.id}>
                  <div>
                    <strong>
                      {resolved(item) && <Check />} {item.name}
                    </strong>
                    <small>
                      {item.category} · ID {item.id} · In Stock {item.expected}
                    </small>
                  </div>
                  <select
                    aria-label={'Unpaired ID ' + item.id}
                    disabled={busy}
                    value={singles[item.id]?.action ?? ''}
                    onChange={(e) => {
                      const copy = { ...singles }
                      if (!e.target.value) delete copy[item.id]
                      else copy[item.id] = { id: item.id, action: e.target.value as OrphanDecision['action'] }
                      change({ ...draft, singles: copy })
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
          {pages > 1 && (
            <div className="inv-row">
              <button className="inv-btn" disabled={busy || !current} onClick={() => go(current - 1)}>
                Previous
              </button>
              Page {current + 1} of {pages}
              <button className="inv-btn" disabled={busy || current + 1 === pages} onClick={() => go(current + 1)}>
                Next
              </button>
            </div>
          )}
        </>
      )}
      {error && (
        <p className="inv-error" role="alert">
          {error}
        </p>
      )}
      <div className="inv-row spread inv-actions">
        <span>{exclusions} manual exclusions</span>
        {!review ? (
          <button
            className="inv-btn primary"
            disabled={busy || remaining > 0}
            onClick={() => {
              try {
                resolveCatalog(
                  data,
                  Object.values(pairs),
                  open.map((p) => singles[p.id]),
                )
                warn('')
                showReview(true)
              } catch (e) {
                warn(message(e))
              }
            }}
          >
            Review catalog
          </button>
        ) : (
          <>
            <strong>
              Save{' '}
              {(
                data.products.length +
                data.reorder.length -
                open.filter((p) => singles[p.id]?.action === 'exclude').length
              ).toLocaleString()}{' '}
              ProductIDs for this session?
            </strong>
            <button className="inv-btn" onClick={() => showReview(false)} disabled={busy}>
              <X />
              Cancel
            </button>
            <button className="inv-btn primary" onClick={upload} disabled={busy || !c.online}>
              Save catalog
            </button>
          </>
        )}
      </div>
    </section>
  )
}
