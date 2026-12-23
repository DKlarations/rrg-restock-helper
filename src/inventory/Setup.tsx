import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, FileCheck2, FileUp, ArrowRight } from 'lucide-react'
import { clearDraft, loadDraft, saveDraft } from './drafts'
import { parseCatalog } from './catalog'
import { differentDates, isLikelyFilteredReorder, prepareDraft, type Draft } from './catalogReview'
import { ImportReview } from './ImportReview'
import { message, type InventoryClient } from './client'

type FilteredImport = { draft: Draft; saved: boolean }

function FilteredReorderNotice({ draft: { data }, saved }: FilteredImport) {
  const inventoryRows = data.products.length + data.inventory.length
  const productIds = data.products.length + data.reorder.length
  return (
    <div role="alert">
      <h3>
        <AlertTriangle size={18} /> ReorderList looks filtered
      </h3>
      <p>
        ReorderList has <strong>{productIds.toLocaleString()}</strong> countable {productIds === 1 ? 'ProductID' : 'ProductIDs'}{' '}
        for <strong>{inventoryRows.toLocaleString()}</strong> inventory rows.
      </p>
      <p>
        In Grindless, open <strong>Tasks → Reorder List</strong>, check <strong>Show All</strong>, clear all
        filters and select <strong>Download</strong>.
      </p>
      <p>
        {saved
          ? 'Replace both files to start over, or resume your saved review.'
          : 'Your InventoryReport will stay selected. Choose the new ReorderList to compare again.'}
      </p>
    </div>
  )
}

export function Setup({ client: c }: { client: InventoryClient }) {
  const key = c.auth.session + '|' + c.epoch
  const [draft, setDraft] = useState<Draft>()
  const [filtered, setFiltered] = useState<FilteredImport>()
  const reorderInput = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<(File | undefined)[]>([])
  const [processing, working] = useState(false)
  const busy = processing || c.busy
  const [error, warn] = useState('')
  const [ready, loaded] = useState(false)
  useEffect(() => {
    let live = true
    void loadDraft(key)
      .then((saved) => {
        if (!live) return
        if (saved && isLikelyFilteredReorder(saved.data)) setFiltered({ draft: saved, saved: true })
        else setDraft(saved)
      })
      .catch((e) => {
        if (live) warn(message(e))
      })
      .finally(() => {
        if (live) loaded(true)
      })
    return () => {
      live = false
    }
  }, [key])

  async function read([inventory, reorder]: typeof files) {
    if (busy || !inventory || !reorder) return
    working(true)
    warn('')
    try {
      const next = prepareDraft({
        data: parseCatalog(await inventory.text(), await reorder.text()),
        sources: [inventory.name, reorder.name],
        pairs: {},
        singles: {},
      })
      if (isLikelyFilteredReorder(next.data)) {
        setFiltered({ draft: next, saved: false })
        return
      }
      await saveDraft(key, next, true)
      setDraft(next)
    } catch (e) {
      warn(message(e))
    } finally {
      working(false)
    }
  }

  async function reviewAnyway() {
    if (busy || !filtered) return
    working(true)
    warn('')
    try {
      if (!filtered.saved) await saveDraft(key, filtered.draft, true)
      setDraft(filtered.draft)
      setFiltered(undefined)
    } catch (e) {
      warn(message(e))
    } finally {
      working(false)
    }
  }

  function change(next: Draft) {
    if (busy) return
    setDraft(next)
    void saveDraft(key, next).catch((e) => warn('Could not save this draft. ' + message(e)))
  }

  async function replace() {
    if (busy || !window.confirm('Discard these two files and their review decisions on this device?')) return
    working(true)
    try {
      await clearDraft(key)
      setDraft(undefined)
      setFiltered(undefined)
      setFiles([])
      warn('')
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
        <h2>{filtered?.saved ? 'Check the saved import' : 'Load the full store inventory'}</h2>
        {filtered?.saved ? (
          <small>{filtered.draft.sources.join(' · ')}</small>
        ) : (
          <>
            <p className="inv-muted">
              Use both Grindless exports from the same stock snapshot. Sales and receiving should stay paused
              throughout the count.
            </p>
            <div className="inv-files">
              {['InventoryReport', 'ReorderList'].map((name, i) => {
                const reorder = name === 'ReorderList'
                const flagged = reorder && filtered
                return (
                  <label className={'inv-file' + (flagged ? ' flagged' : files[i] ? ' ready' : '')} key={name}>
                    {flagged ? <AlertTriangle /> : files[i] ? <FileCheck2 /> : <FileUp />}
                    <strong>{name}</strong>
                    <span>
                      {reorder ? (
                        <>Check <b>Show All</b> in Grindless before downloading.</>
                      ) : 'Expected quantities, cost and price'}
                    </span>
                    <input
                      ref={reorder ? reorderInput : undefined}
                      type="file"
                      accept=".csv"
                      aria-label={name}
                      disabled={busy}
                      onChange={(e) => {
                        const file = e.target.files?.[0]
                        if (!file) return
                        const next = files.slice()
                        next[i] = file
                        setFiles(next)
                        warn('')
                        setFiltered(undefined)
                        if (flagged) void read(next)
                      }}
                    />
                  </label>
                )
              })}
            </div>
          </>
        )}
        {filtered ? (
          <div className="inv-warning inv-filtered">
            <FilteredReorderNotice {...filtered} />
            <div className="inv-row">
              <button
                className="inv-btn primary"
                disabled={busy}
                onClick={filtered.saved ? replace : () => reorderInput.current?.click()}
              >
                <FileUp /> {filtered.saved ? 'Replace files' : 'Replace ReorderList'}
              </button>
              <button className="inv-btn" disabled={busy} onClick={reviewAnyway}>
                {filtered.saved ? 'Resume review' : 'Review anyway'}
              </button>
            </div>
          </div>
        ) : files[0] && files[1] && differentDates([files[0].name, files[1].name]) && (
          <p className="inv-warning" role="status">
            The file dates differ. Export both full reports together to reduce the number of items to review.
          </p>
        )}
        {error && (
          <p className="inv-error" role="alert">
            {error}
          </p>
        )}
        {!filtered && (
          <button
            className="inv-btn primary inv-compare"
            disabled={busy || !files[0] || !files[1]}
            onClick={() => read(files)}
          >
            {busy ? 'Checking files…' : 'Compare files'} <ArrowRight />
          </button>
        )}
      </section>
    )
  return (
    <ImportReview
      draft={draft}
      change={change}
      replace={replace}
      busy={busy}
      error={error}
      online={c.online}
      upload={async (products) => {
        working(true)
        warn('')
        try {
          await c.upload(products)
          await clearDraft(key)
        } catch (e) {
          warn(message(e))
        } finally {
          working(false)
        }
      }}
    />
  )
}
