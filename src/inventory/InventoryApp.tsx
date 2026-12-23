import { useEffect, useReducer, useState } from 'react'
import { SlidingTabs, TextStateSwap } from '@rrg/ui-motion'
import {
  ArrowRight,
  Check,
  CheckCheck,
  CloudOff,
  Eye,
  EyeOff,
  FlaskConical,
  LogOut,
  MapPin,
  RefreshCw,
  ScanBarcode,
} from 'lucide-react'
import { InventoryClient, login, message, type Auth } from './client'
import { stages } from './model.mjs'
import { registerOffline } from './offline'
import { prepareScannerAudio } from './audio'
import { Activity } from './Activity'
import { Management } from './Management'
import { productivity } from './review'
import { Scanner, Settings } from './Scanner'
import './inventory.css'

const authKey = 'rrg.inventory.signin'
void registerOffline()

function SignIn({ enter }: { enter: (a: Auth) => void }) {
  const [error, warn] = useState('')
  const [busy, wait] = useState(false)
  const [visible, reveal] = useState(false)
  return (
    <div className="inv-login">
      <form
        className="inv-panel inv-stack"
        onSubmit={async (e) => {
          e.preventDefault()
          wait(true)
          warn('')
          const code = String(new FormData(e.currentTarget).get('login'))
          try {
            enter(await login(code))
          } catch (error) {
            warn(message(error))
            wait(false)
          }
        }}
      >
        <div className="inv-row spread">
          <h1>Inventory sign in</h1>
          <ScanBarcode size={28} />
        </div>
        <label>
          Employee or management login
          <span className="inv-login-code">
            <input
              autoFocus
              required
              name="login"
              type={visible ? 'text' : 'password'}
              spellCheck={false}
              autoCapitalize="characters"
              autoComplete="off"
              placeholder="Enter login"
            />
            <button
              type="button"
              className="inv-link"
              aria-label={visible ? 'Hide login' : 'Show login'}
              onClick={() => reveal(!visible)}
            >
              {visible ? <EyeOff /> : <Eye />}
            </button>
          </span>
        </label>
        {error && (
          <div role="alert" className="inv-error">
            {error}
          </div>
        )}
        <button className="inv-btn primary" disabled={busy}>
          <TextStateSwap>{busy ? 'Signing in…' : 'Sign in'}</TextStateSwap>
          <ArrowRight />
        </button>
        <a className="inv-link" href="/">
          Back to Restockulator
        </a>
      </form>
    </div>
  )
}

type SessionActions = { enter: (auth: Auth) => void; exit: () => void }

function InventoryMode({ client, enter }: { client: InventoryClient; enter: SessionActions['enter'] }) {
  const { auth } = client
  const { session, device, otherDevice } = auth
  let blocked = ''
  if (!client.online) blocked = 'Reconnect to switch modes.'
  else if (client.conflict || client.outbox.length || client.busy) blocked = 'Sync pending changes before switching modes.'
  else if (client.state.devices[device]?.status === 'active') blocked = 'Select Finish device before switching modes.'
  else if (!otherDevice) blocked = 'Sign out and back in once to switch modes.'

  return (
    <section className="inv-panel inv-row spread inv-mode">
      <div>
        <h2>Inventory mode</h2>
        <p className="inv-muted" id="inventory-mode-info">
          {blocked || 'Practice counts stay separate from official inventory.'}
        </p>
      </div>
      <SlidingTabs
        className="inv-tabs"
        value={session}
        role="group"
        aria-label="Inventory session"
        aria-describedby="inventory-mode-info"
      >
        {(['official', 'practice'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            data-motion-tab={mode}
            disabled={!!blocked && session !== mode}
            aria-pressed={session === mode}
            onClick={() => {
              if (!blocked && otherDevice && mode !== session)
                enter({ ...auth, session: mode, device: otherDevice, otherDevice: device })
            }}
          >
            {mode === 'practice' ? 'Practice' : 'Official inventory'}
          </button>
        ))}
      </SlidingTabs>
    </section>
  )
}

function Desk({ client: c, enter, exit }: { client: InventoryClient } & SessionActions) {
  const { session, device, initials, manager } = c.auth
  const s = c.state
  const counting = s.stage === 'Counting'
  const practice = session === 'practice'
  const [tab, choose] = useState(counting ? 'Scan inventory' : manager ? 'Management' : 'My activity')
  const locationKey = 'rrg.count.location.' + session + '.' + c.epoch + '.' + device
  const [location, setLocation] = useState(() => localStorage.getItem(locationKey) || '')
  const active = s.devices[device]?.status === 'active'
  const retired = s.devices[device]?.status === 'retired'
  const stale = c.blockedEdit
  const stats = productivity(s).get(initials)
  const tabs = [
    ...(counting ? ['Scan inventory'] : []),
    'My activity',
    'Settings',
    ...(manager ? ['Management'] : []),
  ]
  const props = {
    state: s,
    products: c.products,
    initials,
    device,
    location: s.locations.includes(location) ? location : '',
    online: c.online,
    pending: c.outbox.length,
    submit: c.submit,
    practice,
    manager,
  }
  const logout = async () => {
    if (c.outbox.length || c.busy) return
    if (active && !(await c.submit({ type: 'finish' }))) return
    exit()
  }
  return (
    <>
      <div className="inv-timeline" aria-label="Inventory progress">
        {stages.slice(stages.indexOf(s.stage)).map((name, i) => (
          <div key={name} aria-current={i === 0 ? 'step' : undefined}>
            {i === 0 && name === 'Completed' ? <Check /> : <i />}
            {name}
          </div>
        ))}
      </div>
      <div className="inv-row spread inv-identity">
        <div className="inv-row">
          <strong className={practice ? 'inv-sandbox' : 'inv-live'}>
            {practice && <FlaskConical />}
            {practice ? 'Practice' : 'Official'}
          </strong>
          <strong>{initials}</strong>
          {counting && (
            <label className="inv-row">
              <MapPin />
              <select
                aria-label="Counting location"
                value={props.location}
                onChange={(e) => {
                  localStorage.setItem(locationKey, e.target.value)
                  setLocation(e.target.value)
                  e.target.blur()
                  requestAnimationFrame(() =>
                    document.querySelector<HTMLInputElement>('.inv-scanner .scan-input input')?.focus(),
                  )
                }}
              >
                <option value="">Choose location…</option>
                {s.locations.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="inv-row">
          <button className={'inv-link ' + (c.online ? 'inv-gain' : 'inv-loss')} onClick={() => void c.poll()}>
            {c.online ? <CheckCheck /> : <CloudOff />}
            {c.online ? 'Connected' : 'Offline'} · {c.outbox.length} pending
          </button>
          {active && (
            <button
              className="inv-btn"
              disabled={!c.online || !!c.outbox.length || c.busy}
              onClick={() => c.submit({ type: 'finish' })}
            >
              Finish device
            </button>
          )}
          <button className="inv-btn" disabled={!!c.outbox.length || c.busy} onClick={logout}>
            <LogOut />
            Sign out
          </button>
        </div>
      </div>
      <SlidingTabs value={tab} className="inv-tabs inv-tools" role="group" aria-label="Inventory tools">
        {tabs.map((name) => (
          <button key={name} data-motion-tab={name} aria-pressed={tab === name} onClick={() => choose(name)}>
            {name}
          </button>
        ))}
      </SlidingTabs>
      {!c.online && (
        <div className="inv-warning" role="status">
          Offline · {c.outbox.length} pending on this device. Other employees’ counts may have changed. Keep this
          browser’s data until synchronization finishes.
        </div>
      )}
      {c.conflict && (
        <div className="inv-error" role="alert">
          {c.conflict} Pending scans are saved on this device. Review with a manager before continuing.
          {stale ? (
            <div className="inv-row">
              <span>
                {s.products.get(s.scans[stale.target]?.product)?.name} · Local edit {stale.previous} →{' '}
                {stale.quantity}. Current quantity {s.quantities[stale.target]}.
              </span>
              <button
                className="inv-btn"
                disabled={!c.online}
                onClick={() => {
                  if (window.confirm('Discard only this unsent edit? Other pending scans will be preserved.'))
                    void c.keepServerQuantity(stale.id)
                }}
              >
                Keep synchronized quantity
              </button>
            </div>
          ) : (
            <button
              className="inv-btn"
              onClick={() => {
                c.conflict = ''
                void c.poll()
              }}
            >
              Retry sync
            </button>
          )}
          <button
            className="inv-btn"
            onClick={() => {
              const a = document.createElement('a')
              a.href = URL.createObjectURL(
                new Blob(
                  [
                    JSON.stringify(
                      c.outbox.map((x) => x.event),
                      null,
                      2,
                    ),
                  ],
                  { type: 'application/json' },
                ),
              )
              a.download = session + '-pending-scans.json'
              a.click()
              setTimeout(() => URL.revokeObjectURL(a.href), 30000)
            }}
          >
            Save pending record
          </button>
          <button className="inv-btn" onClick={exit}>
            Sign out
          </button>
        </div>
      )}
      {tab === 'Scan inventory' && (
        <>
          <div className="inv-personal">
            <span>
              <b>{stats?.today ?? 0}</b> units today
            </span>
            <span>
              <b>{stats?.unique.size ?? 0}</b> unique products
            </span>
          </div>
          {retired ? (
            <div className="inv-warning">This device has been retired. Contact a manager.</div>
          ) : active && !c.conflict ? (
            <Scanner {...props} />
          ) : (
            <section className={'inv-panel inv-row spread' + (props.location ? '' : ' inv-await-location')}>
              <div role="status">
                <h2>{props.location ? 'Ready to scan' : 'Location required'}</h2>
                <span className="inv-muted">
                  {props.location
                    ? 'Finish this device before reconciliation.'
                    : 'Choose a location above before scanning.'}
                </span>
              </div>
              <button
                className="inv-btn primary"
                disabled={!props.location || !c.online || c.busy || !!c.conflict}
                onClick={() => {
                  prepareScannerAudio()
                  void c.submit({ type: 'join' })
                }}
              >
                <ScanBarcode />
                Start scanning
              </button>
            </section>
          )}
        </>
      )}
      {tab === 'Settings' && (
        <>
          <InventoryMode client={c} enter={enter} />
          <Settings {...props} />
        </>
      )}
      {tab === 'My activity' && (
        <section className="inv-panel">
          {!counting && (
            <p className="inv-muted">
              {s.stage === 'Setup' ? 'Waiting for management to start the count.' : 'Scanning is closed.'}
            </p>
          )}
          <Activity client={c} by={initials} />
        </section>
      )}
      {tab === 'Management' && manager && <Management client={c} />}
    </>
  )
}

function Connection({ auth, enter, exit }: { auth: Auth } & SessionActions) {
  const [client, connect] = useState<InventoryClient>()
  const [error, warn] = useState('')
  const [, refresh] = useReducer((n) => n + 1, 0)
  useEffect(() => {
    let live = true
    let release = () => {}
    const closed = new Promise<void>((resolve) => {
      release = resolve
    })
    async function run() {
      if (!live) return
      const c = new InventoryClient(auth, () => {
        if (live) refresh()
      })
      connect(c)
      const online = () => void c.poll()
      const offline = () => {
        c.online = false
        c.notify()
      }
      window.addEventListener('online', online)
      window.addEventListener('offline', offline)
      void c.start().catch((e) => warn(message(e)))
      await closed
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
      c.stop()
    }
    // StrictMode can mount and release the first effect before its lock callback.
    queueMicrotask(() => {
      if (!live) return
      if (navigator.locks)
        void navigator.locks
          .request('rrg-inventory-' + auth.device, { ifAvailable: true }, async (lock) => {
            if (!live) return
            if (!lock) warn('Inventory is already open for these initials on this device. Close the other tab first.')
            else await run()
          })
          .catch((e) => warn(message(e)))
      else void run()
    })
    return () => {
      live = false
      release()
    }
  }, [auth])
  const c = client
  if (error || c?.expired)
    return (
      <section className="inv-panel inv-stack">
        <p role="alert">{error || 'Sign in again to resume. Pending scans remain saved on this device.'}</p>
        <button className="inv-btn" onClick={exit}>
          Back to sign in
        </button>
      </section>
    )
  return (
    <>
      {c?.progress && <div className="inv-success">{c.progress}</div>}
      {c?.error && (
        <div className="inv-error inv-row spread" role="alert">
          {c.error}
          <button
            className="inv-link"
            onClick={() => {
              c.error = ''
              refresh()
            }}
          >
            Dismiss
          </button>
        </div>
      )}
      {c?.ready && c.epoch ? (
        <Desk key={c.epoch + c.state.stage} client={c} enter={enter} exit={exit} />
      ) : (
        <section className="inv-panel inv-row spread">
          Connecting to {auth.session} inventory…
          <button className="inv-btn" onClick={() => void c?.poll()}>
            <RefreshCw />
            Retry
          </button>
          <button className="inv-btn" onClick={exit}>
            Sign out
          </button>
        </section>
      )}
    </>
  )
}

export default function InventoryApp() {
  const [auth, setAuth] = useState<Auth | null>(() => JSON.parse(sessionStorage.getItem(authKey) || 'null'))
  function enter(next: Auth) {
    sessionStorage.setItem(authKey, JSON.stringify(next))
    setAuth(next)
  }
  useEffect(() => {
    document.title = 'Inventory · Restockulator'
  }, [])
  return (
    <main className="inventory">
      {auth ? (
        <Connection
          key={auth.session}
          auth={auth}
          enter={enter}
          exit={() => {
            sessionStorage.removeItem(authKey)
            setAuth(null)
          }}
        />
      ) : (
        <SignIn enter={enter} />
      )}
    </main>
  )
}
