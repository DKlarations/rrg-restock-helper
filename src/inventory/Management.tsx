import { useEffect, useMemo, useRef, useState } from 'react'
import { SlidingTabs, TextStateSwap } from '@rrg/ui-motion'
import { ArrowRight, CheckCircle2, ChevronLeft, Download, Lock, ShieldAlert, X } from 'lucide-react'
import { blockers, stages } from './model.mjs'
import { Employees } from './Activity'
import { Review } from './ReviewPanel'
import { Setup } from './Setup'
import { clearDraft } from './drafts'
import { countRows, money } from './review'
import { downloadReport, summarize, type ReportKind } from './reports'
import { message, type InventoryClient } from './client'
import type { CountRow, Stage } from './types'

function StageControls({ client: c }: { client: InventoryClient }) {
  const s = c.state
  const [prompt, ask] = useState<{ stage: Stage; revision: number }>()
  const index = stages.indexOf(s.stage)
  const next = stages[index + 1],
    back = stages[index - 1]
  const b = blockers(s)
  if (s.stage === 'Completed')
    return (
      <div className="inv-success inv-row">
        <Lock /> Completed · Read-only inventory
      </div>
    )
  const blocked =
    !c.products.length || !c.online || c.busy || !!c.outbox.length || !!b.open || (index >= 2 && !!b.discrepancies)
  return (
    <section className="inv-panel">
      <div className="inv-row spread">
        <strong>{s.stage}</strong>
        {index === 0 && <span>{s.products.size.toLocaleString()} products saved</span>}
        {index > 0 && (
          <span>
            {b.open} counting devices open · {b.discrepancies} unresolved · {b.zeroes} missing
          </span>
        )}
        <div className="inv-row">
          {back && (
            <button
              className="inv-btn"
              disabled={c.busy || !!b.open || !c.online}
              onClick={() => ask({ stage: back, revision: c.revision })}
            >
              <ChevronLeft />
              Reopen {back}
            </button>
          )}
          <button
            className="inv-btn primary"
            disabled={blocked}
            onClick={() => ask({ stage: next, revision: c.revision })}
          >
            {index === 0 ? 'Start counting' : next === 'Completed' ? 'Lock and complete' : 'Start ' + next}
            <ArrowRight />
          </button>
        </div>
      </div>
      {b.open > 0 && (
        <small>Each active workstation must sync and finish counting. Review unavailable devices in Employees.</small>
      )}
      {s.stage === 'Final Review' && (
        <div className="inv-row inv-actions inv-gain">
          <CheckCircle2 size={17} /> {s.products.size.toLocaleString()} ProductIDs verified
          <CheckCircle2 size={17} /> {s.approved.size.toLocaleString()} discrepancies approved
          <CheckCircle2 size={17} /> All devices finished or retired
        </div>
      )}
      {prompt && (
        <div className="inv-warning">
          <h3>
            {prompt.stage === 'Completed'
              ? 'Lock this inventory and release the final reports?'
              : 'Move to ' + prompt.stage + '?'}
          </h3>
          <p>
            {prompt.stage === 'Completed'
              ? 'This count will remain read-only until the protected reset.'
              : prompt.stage === 'Reconciliation'
                ? 'Ordinary scanning will stop for everyone. Review missing stock before confirming any zeroes.'
                : 'This changes the active stage for every device.'}
          </p>
          {prompt.revision !== c.revision && <p>Inventory changed. Review it again before proceeding.</p>}
          <div className="inv-row">
            <button className="inv-btn" onClick={() => ask(undefined)}>
              Cancel
            </button>
            <button
              className="inv-btn primary"
              disabled={prompt.revision !== c.revision || c.busy || !c.online}
              onClick={async () => {
                if (await c.submit({ type: 'stage', stage: prompt.stage })) ask(undefined)
              }}
            >
              Confirm {prompt.stage}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

function Dashboard({ rows, client: c }: { rows: CountRow[]; client: InventoryClient }) {
  const a = useMemo(() => summarize(rows), [rows])
  const positive = rows.filter((r) => r.product.expected > 0)
  const active = new Set(
    c.devices
      .filter((d) => Date.now() - d.at < 30000 && c.state.devices[d.device]?.status === 'active')
      .map((d) => d.by),
  )
  const metrics = [
    ['Expected units', positive.reduce((n, r) => n + r.product.expected, 0)],
    ['Counted', a.counted],
    ['Products found', a.seen],
    ['Active staff', active.size],
    ['Matching', a.matches],
    ['Missing', a.missing],
    ['Shortages', a.shortages],
    ['Excess', a.excess],
    ['Unexpected', a.unexpected],
    ['Previously negative', a.negative],
    ['Needs review', a.open],
    ['New barcodes', Object.keys(c.state.aliases).length],
  ] as const
  return (
    <div className="inv-stack">
      <div className="inv-metrics">
        {metrics.map(([name, value]) => (
          <div key={name}>
            <small>{name}</small>
            <strong>{value.toLocaleString()}</strong>
          </div>
        ))}
      </div>
      <div className="inv-table">
        <table>
          <thead>
            <tr>
              <th>Value</th>
              <th>Expected</th>
              <th>Counted</th>
              <th>Increase</th>
              <th>Decrease</th>
              <th>Net</th>
            </tr>
          </thead>
          <tbody>
            {(['cost', 'retail'] as const).map((key) => (
              <tr key={key}>
                <td>{key === 'cost' ? 'Cost' : 'Retail'}</td>
                {[a[key].expected, a[key].counted, a[key].added, a[key].removed, a[key].net].map((v, i) => (
                  <td key={i}>{money(v)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small>
        Expected units include positive balances. Value changes use signed balances.{' '}
        {positive.filter((r) => !r.product.cost).length} positive-stock products have zero recorded cost. Uncounted
        stock is provisional until verified.
      </small>
    </div>
  )
}

function Locations({ client: c }: { client: InventoryClient }) {
  const s = c.state
  const [name, change] = useState('')
  return (
    <section className="inv-panel">
      <h2>Counting locations</h2>
      <div className="inv-row">
        {s.locations.map((l) => (
          <span className="inv-chip" key={l}>
            {l}
            {l !== 'Hidey Hole' &&
              s.locations.length > 2 &&
              !s.events.some((e) => 'location' in e && e.location === l) && (
                <button
                  className="inv-link"
                  aria-label={'Remove ' + l}
                  onClick={() => c.submit({ type: 'locations', locations: s.locations.filter((x) => x !== l) })}
                >
                  <X />
                </button>
              )}
          </span>
        ))}
      </div>
      <form
        className="inv-row inv-actions"
        onSubmit={async (e) => {
          e.preventDefault()
          if (await c.submit({ type: 'locations', locations: [...s.locations, name.trim()] })) change('')
        }}
      >
        <input
          placeholder="New location"
          value={name}
          maxLength={40}
          onChange={(e) => change(e.target.value)}
          required
        />
        <button className="inv-btn" disabled={c.busy}>
          Add location
        </button>
      </form>
    </section>
  )
}

function Reports({ client: c, rows }: { client: InventoryClient; rows: CountRow[] }) {
  const [loading, setLoading] = useState('')
  const locked = c.state.stage === 'Completed'
  const practice = c.auth.session === 'practice'
  const [error, warn] = useState('')
  async function download(kind: ReportKind) {
    setLoading(kind)
    warn('')
    try {
      await downloadReport(kind, rows, c.state, practice)
    } catch (error) {
      warn(message(error))
    } finally {
      setLoading('')
    }
  }
  return (
    <div className="inv-stack">
      <h3>{locked ? 'Final inventory files' : 'Preliminary reports'}</h3>
      <p>
        {practice
          ? 'Practice files are labeled and cannot be used as the official upload.'
          : locked
            ? 'The CSV includes every verified ProductID and its final combined stock. Upload it only against the original frozen inventory.'
            : 'The complete Grindless CSV unlocks after final verification.'}
      </p>
      <div className="inv-row">
        {(['xlsx', 'pdf', 'csv'] as const).map((kind) => (
          <button
            className="inv-btn"
            key={kind}
            disabled={!!loading || (kind === 'csv' && !locked)}
            onClick={() => download(kind)}
          >
            <Download />
            <TextStateSwap>
              {loading === kind
                ? 'Preparing…'
                : kind === 'csv'
                  ? practice
                    ? 'Practice CSV'
                    : 'Grindless CSV'
                  : kind === 'pdf'
                    ? 'Summary PDF'
                    : 'Inventory results XLSX'}
            </TextStateSwap>
          </button>
        ))}
      </div>
      {error && (
        <div role="alert" className="inv-error">
          {error}
        </div>
      )}
    </div>
  )
}

function Danger({ client: c }: { client: InventoryClient }) {
  const [step, advance] = useState(0)
  const [{ revision, epoch }, freeze] = useState({ revision: 0, epoch: '' })
  const [phrase, type] = useState('')
  const [login, setLogin] = useState('')
  const [error, warn] = useState('')
  const [left, tick] = useState(5)
  const [resetting, setResetting] = useState(false)
  const cancelHold = useRef<() => void>(() => {})
  useEffect(() => () => cancelHold.current(), [])
  const changes = c.state.events.filter((e) => e.type === 'edit' || e.type === 'correct')
  const staff = new Set(c.state.events.map((e) => e.by))
  function stop() {
    cancelHold.current()
    tick(5)
  }
  function hold() {
    if (!login || resetting || left !== 5) return
    const start = performance.now()
    const timer = setInterval(() => {
      const n = Math.max(0, Math.ceil(5 - (performance.now() - start) / 1000))
      tick(n)
      if (n === 0) {
        stop()
        setResetting(true)
        const key = c.auth.session + '|' + epoch
        void c
          .reset(login, revision, epoch)
          .then(() => clearDraft(key))
          .then(() => window.location.reload())
          .catch((e) => {
            warn(message(e))
            setResetting(false)
            setLogin('')
          })
      }
    }, 80)
    cancelHold.current = () => clearInterval(timer)
  }
  return (
    <div className="inv-stack">
      <h3 className="inv-loss">
        <ShieldAlert /> Reset {c.auth.session} inventory
      </h3>
      {!step && (
        <div>
          <button
            className="inv-btn danger"
            onClick={() => {
              freeze({ revision: c.revision, epoch: c.epoch })
              advance(1)
            }}
          >
            Review reset…
          </button>
        </div>
      )}
      {step > 0 && (
        <div className="inv-warning inv-stack">
          <strong>
            Step {step} of 3 · Permanently delete this {c.auth.session} count on all devices
          </strong>
          <p>
            {c.products.length} products · {Object.keys(c.state.scans).length} scans · {staff.size} employees ·{' '}
            {changes.length} corrections. Pending scans will no longer sync.
          </p>
          {step === 2 && (
            <label>
              Type RESET INVENTORY
              <input autoComplete="off" value={phrase} onChange={(e) => type(e.target.value)} />
            </label>
          )}
          {step === 3 && (
            <label>
              Reenter your management login
              <input autoComplete="off" type="password" value={login} onChange={(e) => setLogin(e.target.value)} />
            </label>
          )}
          {error && <span role="alert">{error}</span>}
          {c.revision !== revision && <span>Inventory changed. Cancel and review the new totals.</span>}
          <div className="inv-row">
            <button
              className="inv-btn"
              disabled={resetting}
              onClick={() => {
                stop()
                advance(0)
                type('')
                setLogin('')
                warn('')
              }}
            >
              Cancel
            </button>
            {step < 3 ? (
              <button
                className="inv-btn danger"
                disabled={step === 2 && phrase !== 'RESET INVENTORY'}
                onClick={() => advance(step + 1)}
              >
                {step === 1 ? 'I understand the loss' : 'Verify phrase'}
              </button>
            ) : (
              <button
                className="inv-btn danger inv-hold"
                disabled={!login || resetting || revision !== c.revision || !c.online}
                onPointerDown={(e) => {
                  if (e.button === 0) {
                    e.currentTarget.setPointerCapture(e.pointerId)
                    hold()
                  }
                }}
                onPointerUp={stop}
                onPointerCancel={stop}
                onBlur={stop}
                onKeyDown={(e) => {
                  if (!e.repeat && (e.key === ' ' || e.key === 'Enter')) hold()
                }}
                onKeyUp={stop}
              >
                {resetting ? 'Resetting…' : 'Hold to reset · ' + left + 's'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function Management({ client: c }: { client: InventoryClient }) {
  const s = c.state
  const setup = s.stage === 'Setup'
  const items = setup
    ? ['Setup', 'Reset']
    : ['Dashboard', 'Employees', 'Discrepancies', 'Inventory', 'Exports', 'Reset']
  const [tab, choose] = useState(
    s.stage === 'Reconciliation' ? 'Discrepancies' : s.stage === 'Completed' ? 'Exports' : items[0],
  )
  const [by, filter] = useState('')
  const rows = useMemo(() => countRows(s), [s])
  return (
    <div className="inv-stack">
      <StageControls client={c} />
      <SlidingTabs className="inv-tabs secondary" value={tab} role="group" aria-label="Management tools">
        {items.map((item) => (
          <button
            key={item}
            data-motion-tab={item}
            aria-pressed={item === tab}
            onClick={() => {
              filter('')
              choose(item)
            }}
          >
            {item}
          </button>
        ))}
      </SlidingTabs>
      {setup && tab === 'Setup' ? (
        c.products.length ? (
          <Locations client={c} />
        ) : (
          <Setup client={c} />
        )
      ) : (
        <section className="inv-panel">
          {tab === 'Dashboard' && <Dashboard rows={rows} client={c} />}
          {tab === 'Employees' && (
            <Employees
              client={c}
              onFilter={(by) => {
                filter(by)
                choose('Discrepancies')
              }}
            />
          )}
          {(tab === 'Discrepancies' || tab === 'Inventory') && (
            <Review key={tab + by} client={c} rows={rows} all={tab === 'Inventory'} initials={by} />
          )}
          {tab === 'Exports' && <Reports client={c} rows={rows} />}
          {tab === 'Reset' && <Danger client={c} />}
        </section>
      )}
    </div>
  )
}
