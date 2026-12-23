import { useEffect, useState } from 'react'
import { FileCheck2, FileUp, ArrowRight } from 'lucide-react'
import { clearDraft, loadDraft, saveDraft } from './drafts'
import { parseCatalog } from './catalog'
import { differentDates, prepareDraft, type Draft } from './catalogReview'
import { ImportReview } from './ImportReview'
import { message, type InventoryClient } from './client'

export function Setup({ client: c }: { client: InventoryClient }) {
  const key = c.auth.session + '|' + c.epoch
  const [draft, setDraft] = useState<Draft>()
  const [files, setFiles] = useState<(File | undefined)[]>([])
  const [processing, working] = useState(false)
  const busy = processing || c.busy
  const [error, warn] = useState('')
  const [ready, loaded] = useState(false)
  useEffect(() => {
    let live = true
    void loadDraft(key)
      .then((saved) => {
        if (live) setDraft(saved)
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

  async function read() {
    if (busy || !files[0] || !files[1]) return
    working(true)
    warn('')
    try {
      const next = prepareDraft({
        data: parseCatalog(await files[0].text(), await files[1].text()),
        sources: files.map((f) => f!.name),
        pairs: {},
        singles: {},
      })
      await saveDraft(key, next, true)
      setDraft(next)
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
        <h2>Load the full store inventory</h2>
        <p className="inv-muted">
          Use both Grindless exports from the same stock snapshot. Sales and receiving should stay paused
          throughout the count.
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
        {files[0] && files[1] && differentDates([files[0].name, files[1].name]) && (
          <p className="inv-warning" role="status">
            The file dates differ. Export both full reports together to reduce the number of items to review.
          </p>
        )}
        {error && (
          <p className="inv-error" role="alert">
            {error}
          </p>
        )}
        <button
          className="inv-btn primary inv-compare"
          disabled={busy || !files[0] || !files[1]}
          onClick={read}
        >
          {busy ? 'Checking files…' : 'Compare files'} <ArrowRight />
        </button>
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
