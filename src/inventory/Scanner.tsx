import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatedCheckbox, PanelReveal, TextStateSwap } from '@rrg/ui-motion'
import { AlertTriangle, Check, Edit3, ScanBarcode, Search, Undo2, Volume2, X } from 'lucide-react'
import { literal, lookup } from './catalog'
import { countingLocations } from './model.mjs'
import { cueKeys, cueLabel, maxDuplicateMs, playCue, prepareScannerAudio, saveScannerPreferences, scannerPreferences } from './audio'
import { countCue, locationWarning, recentScans, scannerIndex } from './scannerLookup'
import type { Product, Scan, ScannerProps } from './types'
import './scanner.css'

const price = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const time = new Intl.DateTimeFormat('en-US', { timeStyle: 'medium', timeZone: 'America/Chicago' })

function ProductDetails({ item }: { item: Product }) {
  return (
    <span className="scan-product">
      <strong>{item.name}</strong>
      <small>
        {item.category} · {price.format(item.price)}
      </small>
      <small>
        SKU {item.sku || '—'} · Product ID {item.id}
      </small>
    </span>
  )
}

function CodeField({
  onRead,
  test = false,
  disabled = false,
}: {
  onRead: (raw: string, suffix: string) => void
  test?: boolean
  disabled?: boolean
}) {
  const field = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (disabled || test) return
    const focus = () => field.current?.focus({ preventScroll: true })
    focus()
    // A tap on the surrounding page can leave a keyboard scanner typing into the body.
    const restore = () => {
      if (document.activeElement === document.body) focus()
    }
    const start = (e: KeyboardEvent) => {
      // Recover the first character after a toolbar click without stealing keys
      // from a text field, a select, or a keyboard-activated button.
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.key.length !== 1 ||
        e.key === ' ' ||
        !field.current
      )
        return
      const target = document.activeElement
      if (target !== document.body && !(target instanceof HTMLButtonElement)) return
      if (document.querySelector('dialog[open], [role="dialog"]')) return
      e.preventDefault()
      focus()
      field.current.value += e.key
    }
    window.addEventListener('focus', restore)
    document.addEventListener('click', restore)
    document.addEventListener('keydown', start)
    return () => {
      window.removeEventListener('focus', restore)
      document.removeEventListener('click', restore)
      document.removeEventListener('keydown', start)
    }
  }, [disabled, test])

  function read(suffix: string) {
    const input = field.current
    if (!input || disabled) return
    const raw = input.value
    input.value = ''
    input.focus()
    if (raw.trim()) onRead(raw, suffix)
  }

  return (
    <form
      className="scan-input"
      onSubmit={(e) => {
        e.preventDefault()
        read('None')
      }}
    >
      <label>
        <ScanBarcode aria-hidden="true" size={23} />
        <input
          ref={field}
          disabled={disabled}
          type="text"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-label={test ? 'Test scanner code' : 'Scan barcode or QR code'}
          placeholder={test ? 'Scan a test code' : 'Scan or type a code'}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return
            if ((e.key === 'Enter' || e.key === 'Tab') && e.currentTarget.value) {
              e.preventDefault()
              read(e.key)
            }
          }}
        />
      </label>
      <button className="inv-btn primary" type="submit" disabled={disabled}>
        {test ? 'Check' : 'Add'}
      </button>
    </form>
  )
}

type Picker = { code: string; matches: Product[] }
function ProductPicker({
  picker,
  products,
  location,
  locations,
  choose,
  cancel,
}: {
  picker: Picker
  products: Product[]
  location: string
  locations: string[]
  choose: (p: Product) => void
  cancel: () => void
}) {
  const { code, matches } = picker
  const shared = matches.length > 0
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(25)
  const search = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    ;(search.current ?? heading.current)?.focus()
  }, [shared])

  const fields = useMemo(
    () =>
      shared ? [] : products.map((p) => [p.name, p.category, p.sku, p.id, ...p.codes].join(' ').toLocaleLowerCase()),
    [products, shared],
  )
  const results = useMemo(() => {
    if (shared) return matches
    if (!query.trim()) return []
    const terms = query.toLocaleLowerCase().trim().split(/\s+/)
    return products.filter((_, i) => terms.every((term) => fields[i].includes(term)))
  }, [shared, query, products, fields, matches])

  return (
    <PanelReveal
      open
      animateOnMount
      className={'scan-picker ' + (shared ? 'shared' : code ? 'unknown' : '')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') cancel()
      }}
    >
      <div className="scan-bar">
        <h2 ref={heading} tabIndex={-1}>
          {matches.length > 1 ? 'Shared code' : shared ? 'New match' : code ? 'Unknown code' : 'Search products'}
        </h2>
        <button className="inv-btn" type="button" onClick={cancel}>
          <X size={16} /> Cancel
        </button>
      </div>
      {code && (
        <p className="scan-code">
          <code>{code}</code> ·{' '}
          {shared
            ? 'Choose which product to count.'
            : 'Choose a product to count one and link this code for everyone.'}
        </p>
      )}
      {!shared && (
        <input
          type="search"
          ref={search}
          value={query}
          aria-label="Search products"
          placeholder="Name, SKU, code or product ID"
          autoComplete="off"
          onChange={(e) => {
            setQuery(e.currentTarget.value)
            setLimit(25)
          }}
        />
      )}
      {!results.length && query.trim() && <p role="status">No matching products.</p>}
      <div className="scan-results">
        {results.slice(0, limit).map((product) => {
          const warning = locationWarning(product, location, locations)
          return (
            <button
              key={product.id}
              className="inv-btn"
              type="button"
              disabled={!!warning}
              onClick={() => choose(product)}
            >
              <ProductDetails item={product} />
              <span>{warning || (code && !shared ? 'Link & add 1' : 'Add 1')}</span>
            </button>
          )
        })}
        {results.length > limit && (
          <button type="button" className="inv-btn" onClick={() => setLimit(limit + 25)}>
            Show more ({results.length - limit} left)
          </button>
        )}
      </div>
    </PanelReveal>
  )
}

function QuantityEditor({
  scan,
  quantity,
  name,
  save,
  cancel,
}: {
  scan: Scan
  quantity: number
  name: string
  save: (value: number) => void
  cancel: () => void
}) {
  const [value, setValue] = useState(String(quantity))
  const field = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])
  const valid = /^\d{1,6}$/.test(value) && Number(value) > 0
  return (
    <PanelReveal open animateOnMount>
      <form
        className="scan-quantity"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) save(Number(value))
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') cancel()
        }}
      >
        <label>
          Replace +{quantity} for {name} · {scan.location}
          <input
            ref={field}
            aria-label="New quantity for last scan"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={value}
            onChange={(e) => setValue(e.currentTarget.value)}
          />
        </label>
        <button type="submit" className="inv-btn primary" disabled={!valid}>
          Save quantity
        </button>
        <button type="button" className="inv-btn" onClick={cancel}>
          Cancel
        </button>
        {!valid && <small>Enter a whole number from 1 to 999,999.</small>}
      </form>
    </PanelReveal>
  )
}

function LatestScan({ product, scan, state }: { product: Product; scan: Scan; state: ScannerProps['state'] }) {
  const total = state.totals[product.id] ?? 0
  const remaining = product.expected - total
  const counts = state.counts[product.id] ?? {}
  const result = countCue(total, product.expected)
  const status =
    result === 'over' ? Math.abs(remaining) + ' over expected' : result === 'reached' ? 'Expected count reached' : 'Added'
  return (
    <section className={'scan-latest ' + result} aria-label="Latest scan" role="status">
      <div className="scan-bar">
        <strong>
          {result === 'over' ? <AlertTriangle size={19} /> : <Check size={19} />}
          <TextStateSwap>{status}</TextStateSwap>
        </strong>
        <span>
          {scan.location} · +{state.quantities[scan.id]}
        </span>
      </div>
      <h2>{product.name}</h2>
      <div className="scan-category">
        {product.category} · SKU {product.sku || '—'} · {price.format(product.price)}
      </div>
      <dl className="scan-totals">
        <div>
          <dt>Total</dt>
          <dd>{total}</dd>
        </div>
        <div>
          <dt>Expected</dt>
          <dd>{product.expected}</dd>
        </div>
        <div>
          <dt>Remaining</dt>
          <dd>{Math.max(remaining, 0)}</dd>
        </div>
      </dl>
      <dl className="scan-locations">
        {countingLocations(state.locations, product).map((loc) => (
          <div key={loc}>
            <dt>{loc}</dt>
            <dd>{counts[loc] ?? 0}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

export function Scanner({ state, products, device, initials, location, submit, online }: ScannerProps) {
  const [prefs] = useState(scannerPreferences)
  const [pickerCode, setPicker] = useState<string | null>(null)
  const [editing, setEditing] = useState('')
  const originalQuantity = useRef(0)
  const [message, setMessage] = useState('')
  const [writing, setWriting] = useState(0)
  const previous = useRef<{ code: string; time: number } | null>(null)
  const wasOnline = useRef(online)
  const index = useMemo(() => scannerIndex(products, state.aliases), [products, state.aliases])
  // Another device may learn this code while the search is still open.
  const picker = useMemo(
    () =>
      pickerCode === null
        ? null
        : {
            code: pickerCode,
            matches: pickerCode ? lookup(index, pickerCode) : [],
          },
    [index, pickerCode],
  )
  const recent = recentScans(state, initials, device)
  const last = recent[0]
  const item = last && state.products.get(last.product)
  const canScan = !!location && state.stage === 'Counting'
  const canEdit = canScan && last && last.location === location && !writing && !picker
  const editor = editing && canEdit && editing === last.id && item

  useEffect(() => {
    if (!online && wasOnline.current) playCue(prefs, 'offline')
    wasOnline.current = online
  }, [online, prefs])

  useLayoutEffect(() => {
    setEditing('')
    previous.current = null
    setMessage('')
  }, [location])

  function cancel() {
    setPicker(null)
    setEditing('')
    previous.current = null
    setMessage('')
  }

  async function add(product: Product, code: string, learn = false) {
    const warning = locationWarning(product, location, state.locations)
    if (warning || !canScan) {
      setMessage(product.name + ' · ' + warning)
      playCue(prefs, 'shared')
      return
    }
    setPicker(null)
    setMessage('')
    setWriting((n) => n + 1)
    try {
      const saved = await submit({
        type: 'scan',
        product: product.id,
        location,
        quantity: 1,
        ...(code && { code }),
        ...(learn && { learn: true }),
      })
      if (saved) playCue(prefs, countCue(state.totals[product.id], product.expected))
      else setMessage('Could not record ' + product.name + '. Check the count before scanning again.')
    } catch {
      setMessage('Could not verify the count for ' + product.name + '. Check recent scans.')
    } finally {
      setWriting((n) => n - 1)
    }
  }

  function read(raw: string) {
    const code = literal(raw)
    if (!code || !canScan) return
    const now = performance.now()
    if (previous.current?.code === code && now - previous.current.time < prefs.duplicateMs) {
      setMessage('Rapid repeat ignored · ' + code)
      return
    }
    previous.current = { code, time: now }
    const matches = lookup(index, code)
    if (matches.length === 1) {
      void add(matches[0], code)
    } else {
      playCue(prefs, matches.length ? 'shared' : 'unknown')
      setMessage('')
      setPicker(code)
    }
  }

  async function edit(quantity: number) {
    if (!canEdit || !item || last.by !== initials || last.device !== device) return
    setWriting((n) => n + 1)
    setEditing('')
    previous.current = null
    setMessage('')
    try {
      const saved = await submit({
        type: 'edit',
        target: last.id,
        quantity,
        previous: editing ? originalQuantity.current : lastQuantity,
      })
      if (!saved) setMessage('Could not change the last scan. Check recent scans.')
      else if (!quantity) setMessage('Undid +' + lastQuantity + ' · ' + item.name)
      else playCue(prefs, countCue(state.totals[item.id], item.expected))
    } catch {
      setMessage('Could not verify the change. Check recent scans.')
    } finally {
      setWriting((n) => n - 1)
    }
  }

  const lastQuantity = last && state.quantities[last.id]
  return (
    <div className="inv-scanner" onKeyDownCapture={prepareScannerAudio} onClickCapture={prepareScannerAudio}>
      <section className="inv-panel scan-workspace" aria-label="Scanner">
        {picker ? (
          <ProductPicker
            picker={picker}
            products={products}
            location={location}
            locations={state.locations}
            cancel={cancel}
            choose={(product) => void add(product, picker.code, !!picker.code && !picker.matches.length)}
          />
        ) : editor ? (
          <QuantityEditor
            scan={last}
            quantity={lastQuantity}
            name={item.name}
            save={(value) => void edit(value)}
            cancel={cancel}
          />
        ) : (
          <div className="scan-controls">
            <CodeField key={location} onRead={read} disabled={!canScan} />
            <button
              className="inv-btn primary"
              type="button"
              disabled={!canScan}
              onClick={() => {
                setMessage('')
                setPicker('')
              }}
            >
              <Search size={17} /> Search
            </button>
          </div>
        )}
        {!location && <p className="scan-notice" role="status">Choose a location above before scanning.</p>}
        {message && (
          <p className="scan-notice" role="status">
            <TextStateSwap>{message}</TextStateSwap>
          </p>
        )}
        {item ? (
          <LatestScan product={item} scan={last} state={state} />
        ) : (
          <div className="scan-empty">No scans yet</div>
        )}
        <div className="scan-actions">
          <button
            type="button"
            disabled={!canEdit || !!editor}
            className="inv-btn"
            onClick={() => {
              setMessage('')
              originalQuantity.current = lastQuantity
              setEditing(last.id)
            }}
          >
            <Edit3 size={17} /> Change Quantity
          </button>
          <button
            type="button"
            disabled={!canEdit || !!editor}
            className="inv-btn scan-undo"
            onClick={() => void edit(0)}
          >
            <Undo2 size={17} />{' '}
            <span>
              Undo Last Scan
              {item && (
                <small>
                  +{lastQuantity} · {item.name}
                </small>
              )}
            </span>
          </button>
        </div>
        {item && last.location !== location && (
          <small className="inv-muted">Switch to {last.location} to change your last scan.</small>
        )}
      </section>
      <section className="inv-panel scan-history" aria-label="Recent scans">
        <h2>Recent scans</h2>
        {recent.length ? (
          <ol>
            {recent.map((scan) => (
              <li key={scan.id}>
                <strong>+{state.quantities[scan.id]}</strong>
                <span>
                  {state.products.get(scan.product)?.name ?? scan.product}
                  <small>
                    {scan.location} · {time.format(scan.at)}
                  </small>
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="inv-muted">Your last five scans will appear here.</p>
        )}
      </section>
    </div>
  )
}

export function Settings({ state, products }: ScannerProps) {
  const [prefs, setPrefs] = useState(scannerPreferences)
  const [ms, setMs] = useState(String(prefs.duplicateMs))
  const [failed, setFailed] = useState(false)
  const [test, setTest] = useState<{ raw: string; suffix: string } | null>(null)
  const index = useMemo(() => scannerIndex(products, state.aliases), [products, state.aliases])
  const matches = test && lookup(index, test.raw)
  const valid = (text: string) => /^\d+$/.test(text) && Number(text) <= maxDuplicateMs
  function update(next: typeof prefs) {
    setPrefs(next)
    setFailed(!saveScannerPreferences(next))
  }
  return (
    <div className="scan-settings">
      <section className="inv-panel scan-sounds" aria-label="Scanner sounds">
        <h2>Scanner sounds</h2>
        <div className="scan-sound scan-master">
          <label htmlFor="scan-master-volume">Master volume on this device</label>
          <div>
            <input
              id="scan-master-volume"
              type="range"
              min={0}
              max={100}
              value={prefs.masterVolume}
              onChange={(e) => update({ ...prefs, masterVolume: e.currentTarget.valueAsNumber })}
            />
            <span>{prefs.masterVolume}%</span>
          </div>
        </div>
        {cueKeys.map((cue) => {
          const { enabled, volume } = prefs.sounds[cue]
          const label = cueLabel(cue)
          function change(sound: (typeof prefs.sounds)[typeof cue]) {
            update({ ...prefs, sounds: { ...prefs.sounds, [cue]: sound } })
          }
          return (
            <div className="scan-sound" key={cue}>
              <label>
                <AnimatedCheckbox
                  checked={enabled}
                  onChange={(e) => change({ enabled: e.currentTarget.checked, volume })}
                />
                {label}
              </label>
              <div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={volume}
                  aria-label={label + ' volume'}
                  onChange={(e) => change({ enabled, volume: e.currentTarget.valueAsNumber })}
                />
                <span>{volume}%</span>
                <button
                  type="button"
                  className="inv-btn"
                  aria-label={'Preview ' + label}
                  title={'Preview ' + label}
                  onClick={() => playCue(prefs, cue, true)}
                >
                  <Volume2 size={17} /> Play
                </button>
              </div>
            </div>
          )
        })}
      </section>
      <div className="scan-tools">
        <section className="inv-panel">
          <h2>Duplicate scans</h2>
          <label className="scan-repeat">
            Ignore identical scans within
            <input
              type="number"
              min={0}
              max={maxDuplicateMs}
              step={1}
              value={ms}
              aria-label="Duplicate window in milliseconds"
              aria-invalid={!valid(ms)}
              onChange={(e) => {
                const value = e.currentTarget.value
                setMs(value)
                if (valid(value)) update({ ...prefs, duplicateMs: Number(value) })
              }}
            />{' '}
            ms
          </label>
          <small className="inv-muted">Applies to this device only. Default 50 ms. Set 0 to count every scan.</small>
          {!valid(ms) && <p role="alert">Enter a whole number from 0 to {maxDuplicateMs}.</p>}
        </section>
        <section className="inv-panel">
          <h2>Test Scanner</h2>
          <p className="inv-muted">Test a code without changing any counts.</p>
          <CodeField test onRead={(raw, suffix) => setTest({ raw, suffix })} />
          {test && matches && (
            <div className="scan-test" role="status">
              <p>
                Raw value <code>{JSON.stringify(test.raw)}</code>
              </p>
              <p>
                Suffix <strong>{test.suffix}</strong>
              </p>
              <p>
                {matches.length ? matches.length + (matches.length === 1 ? ' match' : ' matches') : 'Unknown code'}
              </p>
              {matches.map((item) => (
                <ProductDetails key={item.id} item={item} />
              ))}
            </div>
          )}
        </section>
      </div>
      {failed && <p role="alert">This browser could not save scanner settings.</p>}
    </div>
  )
}
