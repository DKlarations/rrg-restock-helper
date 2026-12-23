import { useMemo, useState } from 'react'
import { Pencil, Undo2, X } from 'lucide-react'
import { AnimatedCheckbox } from '@rrg/ui-motion'
import { historyOf, localTime, productivity } from './review'
import type { InventoryClient } from './client'
import type { InventoryState } from './types'

type ActivityClient = Pick<InventoryClient, 'state' | 'auth' | 'devices' | 'busy' | 'submit'>

export function Activity({
  client: c,
  by,
  product,
  device,
}: {
  client: ActivityClient
  by?: string
  product?: string
  device?: string
}) {
  const s = c.state
  const [query, search] = useState('')
  const [limit, show] = useState(40)
  const [editing, edit] = useState<{ id: string; previous: number }>()
  const entries = useMemo(
    () => historyOf(s, by, product).filter((r) => !device || r.event.device === device),
    [s, by, product, device],
  )
  const hits = entries.filter(
    (r) =>
      !query ||
      [r.event.by, r.id, s.products.get(r.id)?.name, r.location]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  return (
    <div className="inv-history">
      <div className="inv-row spread">
        <h3>
          {by ? by + ' · ' : ''}Activity ({hits.length.toLocaleString()})
        </h3>
        <input type="search" placeholder="Search activity" value={query} onChange={(e) => search(e.target.value)} />
      </div>
      {hits.slice(0, limit).map(({ event, scan, id, location, quantity, description }) => {
        const original = event.type === 'scan'
        return (
          <div className="inv-log" key={event.id}>
            <div>
              <strong>
                {event.by} · {description}
              </strong>
              <small>{localTime(event.at)}</small>
            </div>
            <div>
              {s.products.get(id)?.name}
              <small>
                {location} · {id}
                {scan?.code ? ' · ' + scan.code : ''}
              </small>
            </div>
            {event.type === 'edit' && quantity === 0 ? (
              <strong className="inv-undo">
                <Undo2 size={17} aria-hidden="true" />
                {event.previous
                  ? 'Undid ' + event.previous.toLocaleString() + (event.previous === 1 ? ' unit' : ' units')
                  : 'Scan undone'}
              </strong>
            ) : (
              <strong>
                {original ? '+' : 'previous' in event && event.previous !== undefined ? event.previous + ' → ' : ''}
                {quantity}
                {original && quantity !== s.quantities[event.id] && <small>Now {s.quantities[event.id]}</small>}
              </strong>
            )}
            {original &&
              s.stage === 'Counting' &&
              (c.auth.manager || (event.by === c.auth.initials && s.devices[c.auth.device]?.status === 'active')) &&
              (editing?.id === event.id ? (
                <form
                  className="inv-row"
                  onSubmit={async (e) => {
                    e.preventDefault()
                    const value = Number(new FormData(e.currentTarget).get('quantity'))
                    if (
                      await c.submit({ type: 'edit', target: event.id, quantity: value, previous: editing.previous })
                    )
                      edit(undefined)
                  }}
                >
                  <input
                    type="number"
                    min="0"
                    max="999999"
                    aria-label="Correct scan"
                    name="quantity"
                    required
                    defaultValue={s.quantities[event.id]}
                  />
                  <button className="inv-btn primary">Save</button>
                  <button className="inv-btn" type="button" onClick={() => edit(undefined)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <button className="inv-btn" onClick={() => edit({ id: event.id, previous: s.quantities[event.id] })}>
                  <Pencil /> Edit scan
                </button>
              ))}
          </div>
        )
      })}
      {hits.length > limit && (
        <button className="inv-btn" onClick={() => show(limit + 40)}>
          Show more activity
        </button>
      )}
    </div>
  )
}

// Keep the original join order, including finished or retired devices, so
// reconnecting or changing status never renumbers an employee's other devices.
function deviceLabels(devices: InventoryState['devices']) {
  const groups = new Map<string, string[]>()
  for (const [id, { by }] of Object.entries(devices)) {
    const ids = groups.get(by)
    if (ids) ids.push(id)
    else groups.set(by, [id])
  }
  const labels = new Map<string, string>()
  for (const [by, ids] of groups) {
    ids.forEach((id, i) => labels.set(id, ids.length === 1 ? by : by + ' · Device ' + (i + 1)))
  }
  return labels
}

function Retire({
  client: c,
  device,
  label,
  cancel,
}: {
  client: ActivityClient
  device: string
  label: string
  cancel: () => void
}) {
  const [reviewed, review] = useState(false)
  const d = c.state.devices[device]
  if (!d) return null
  return (
    <section className="inv-warning">
      <h3>Retire {label}?</h3>
      <p>
        Only retire a permanently unavailable device. Any scans it has yet to send will be lost. Review the last
        synchronized activity and recount the affected stock first.
      </p>
      <Activity client={c} by={d.by} device={device} />
      <form
        className="inv-stack"
        onSubmit={async (e) => {
          e.preventDefault()
          const note = String(new FormData(e.currentTarget).get('note')).trim()
          if (reviewed && (await c.submit({ type: 'retire', target: device, note }))) cancel()
        }}
      >
        <label>
          What you recounted and found
          <input name="note" required maxLength={500} placeholder="Record the recovered count or correction" />
        </label>
        <label className="inv-row">
          <AnimatedCheckbox checked={reviewed} onChange={(e) => review(e.target.checked)} /> I reviewed the activity,
          verified the recount and accept the loss of unsent scans.
        </label>
        <div className="inv-row">
          <button className="inv-btn" type="button" onClick={cancel}>
            Cancel
          </button>
          <button className="inv-btn danger" disabled={!reviewed || c.busy}>
            Retire device
          </button>
        </div>
      </form>
    </section>
  )
}

export function Employees({ client: c, onFilter }: { client: ActivityClient; onFilter: (by: string) => void }) {
  const s = c.state
  const [person, select] = useState('')
  const [target, retire] = useState('')
  const stats = useMemo(() => productivity(s), [s])
  const labels = deviceLabels(s.devices)
  const targetLabel = labels.get(target)
  return (
    <div className="inv-stack">
      <div className="inv-table">
        <table>
          <thead>
            <tr>
              {['Employee', 'Last location', 'Units', 'Products', 'Last scan', 'Status', 'Pending', ''].map(
                (col) => (
                  <th key={col}>{col}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {Object.entries(s.devices).map(([id, d]) => {
              const label = labels.get(id)
              const p = c.devices.find((r) => r.device === id)
              const row = stats.get(d.by)
              const status =
                d.status !== 'active'
                  ? d.status
                  : !p || Date.now() - p.at > 30000
                    ? 'Offline'
                    : !row || Date.now() - row.last > 300000
                      ? 'Idle'
                      : 'Active'
              return (
                <tr key={id}>
                  <td>
                    <button className="inv-link" onClick={() => select(d.by)}>
                      {label}
                    </button>
                  </td>
                  <td>{row?.location || '—'}</td>
                  <td>{row?.units || 0}</td>
                  <td>{row?.unique.size || 0}</td>
                  <td>{row ? localTime(row.last) : '—'}</td>
                  <td>{status}</td>
                  <td>{p?.pending ?? '—'}</td>
                  <td>
                    {d.status === 'active' && id !== c.auth.device && (
                      <button className="inv-btn" aria-label={'Retire… ' + label} onClick={() => retire(id)}>
                        Retire…
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <small>Totals include all devices for each employee. Pending counts reflect the last connection.</small>
      {!Object.keys(s.devices).length && <p>No one has started counting yet.</p>}
      {targetLabel && <Retire key={target} client={c} device={target} label={targetLabel} cancel={() => retire('')} />}
      {person && (
        <>
          <div className="inv-row">
            <button className="inv-btn" onClick={() => onFilter(person)}>
              View {person} discrepancies
            </button>
            <button className="inv-btn" onClick={() => select('')}>
              <X />
              Close
            </button>
          </div>
          <Activity client={c} by={person} />
        </>
      )}
    </div>
  )
}
