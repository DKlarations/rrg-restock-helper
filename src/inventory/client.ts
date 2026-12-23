import { openDB } from 'idb'
import { createInventory, replay, validateEvent } from './model.mjs'
import type { Action, InvEvent, Presence, Product } from './types'

export type Session = 'practice' | 'official'
export type Auth = {
  session: Session
  token: string
  initials: string
  manager: boolean
  device: string
  otherDevice?: string
}
type Sync = { epoch: string; size: number; revision: number; events: InvEvent[]; devices?: Presence[] }
type Cached = { epoch: string; products: Product[] }

export class RequestError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
async function request<T>(body: object): Promise<T> {
  const response = await fetch('/api/inventory', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(30000),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result)
    throw new RequestError(response.status, result?.error || 'Inventory service unavailable.')
  return result
}
function deviceFor(session: Session, code: string) {
  const key =
    'inventory.device.' + session + '.' + code.match(/^[A-Z]{2,3}/)?.[0] + (/[A-Z]$/.test(code) ? '.manager' : '')
  const device = localStorage.getItem(key) || crypto.randomUUID()
  localStorage.setItem(key, device)
  return device
}

export async function login(value: string): Promise<Auth> {
  const code = value.trim().toUpperCase()
  // Keep each mode's existing device history, location, and offline queue.
  const device = deviceFor('official', code)
  const practiceDevice = deviceFor('practice', code)
  const result = await request<Pick<Auth, 'initials' | 'manager' | 'token'>>({
    action: 'login',
    login: code,
    session: 'official',
    device,
    practiceDevice,
  })
  return { ...result, device, otherDevice: practiceDevice, session: 'official' }
}

const cache = () =>
  openDB('restockulator-inventory-v1', 1, {
    upgrade(db) {
      db.createObjectStore('catalog')
      db.createObjectStore('pages')
      db.createObjectStore('outbox', { autoIncrement: true })
    },
  })
const range = (key: string) => IDBKeyRange.bound([key, 0], [key, Number.MAX_SAFE_INTEGER])
type Entry = { key: string; event: InvEvent; sequence: number }
export const message = (e: unknown) => (e instanceof Error ? e.message : 'Inventory request failed.')

// One ordered write queue per device. The server cursor advances only after the
// event page and the removal of acknowledged local entries commit together.
export class InventoryClient {
  auth: Auth
  state = createInventory([])
  products: Product[] = []
  devices: Presence[] = []
  online = false
  ready = false
  busy = false
  expired = false
  stopped = false
  conflict = ''
  blockedEdit?: Extract<InvEvent, { type: 'edit' }>
  error = ''
  progress = ''
  epoch = ''
  revision = 0
  outbox: Entry[] = []
  notify: () => void
  private db = cache()
  private writes: Promise<unknown> = Promise.resolve()
  private network: Promise<unknown> = Promise.resolve()
  private timer?: number
  private key: string
  private get base() {
    const { token, session, device } = this.auth
    return { token, session, device, epoch: this.epoch || undefined }
  }
  private get namespace() {
    return this.key + '|' + this.epoch
  }

  constructor(auth: Auth, notify: () => void) {
    this.auth = auth
    this.notify = notify
    this.key = [auth.session, auth.device, auth.manager ? 'manager' : 'staff'].join('|')
  }
  private serial<T>(fn: () => Promise<T>) {
    const next = this.writes.then(fn, fn)
    this.writes = next.catch(() => {})
    return next
  }
  private exclusive<T>(fn: () => Promise<T>) {
    const next = this.network.then(fn, fn)
    this.network = next.catch(() => {})
    return next
  }
  private async restore() {
    const db = await this.db
    const cached: Cached | undefined = await db.get('catalog', this.key)
    if (!cached) return
    this.epoch = cached.epoch
    this.products = cached.products
    this.state = createInventory(this.products)
    const pages: InvEvent[][] = await db.getAll('pages', range(this.namespace))
    for (const page of pages) for (const e of page) replay(this.state, e)
    this.revision = this.state.events.length
    const tx = db.transaction('outbox')
    const [list, keys] = await Promise.all([tx.store.getAll(), tx.store.getAllKeys()])
    this.outbox = list.flatMap((v, i) => (v.key === this.namespace ? [{ ...v, sequence: keys[i] }] : []))
    for (const { event } of this.outbox) this.optimistic(event)
  }
  private handle(error: unknown) {
    if (error instanceof RequestError && error.status < 500) {
      if (error.status === 401) this.expired = true
      this.error = message(error)
    } else {
      this.online = false
      if (
        !this.epoch ||
        !(error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError'))
      )
        this.error = message(error)
    }
    this.notify()
  }
  async start() {
    try {
      await this.restore()
      if (!this.stopped) await this.exclusive(() => this.sync(false))
    } catch (error) {
      this.handle(error)
    }
    this.ready = true
    this.notify()
    this.schedule()
  }
  stop() {
    this.stopped = true
    clearTimeout(this.timer)
    void Promise.allSettled([this.network, this.writes]).then(async () => (await this.db).close())
  }
  schedule = (delay = this.online ? 2500 : 4500) => {
    clearTimeout(this.timer)
    if (this.stopped || this.expired) return
    this.timer = window.setTimeout(() => void this.poll(), delay)
  }
  poll = async () => {
    if (!this.ready || this.stopped || this.expired) return
    clearTimeout(this.timer)
    try {
      await this.exclusive(() => this.sync(true))
    } catch (error) {
      this.handle(error)
    }
    this.schedule(this.outbox.length && this.online && !this.conflict ? 100 : undefined)
  }
  private async loadCatalog(info: Sync) {
    const products: Product[] = []
    while (products.length < info.size) {
      this.progress = 'Loading products · ' + products.length.toLocaleString() + ' / ' + info.size.toLocaleString()
      this.notify()
      const page = await request<{ products: Product[] }>({
        ...this.base,
        epoch: info.epoch,
        action: 'catalog',
        offset: products.length,
      })
      if (!page.products.length) throw new Error('Incomplete catalog. Reconnect to retry.')
      products.push(...page.products)
    }
    await this.serial(async () => {
      const db = await this.db
      const tx = db.transaction(['catalog', 'pages', 'outbox'], 'readwrite')
      if (this.epoch) await tx.objectStore('pages').delete(range(this.namespace))
      for (const entry of this.outbox) await tx.objectStore('outbox').delete(entry.sequence)
      await tx.objectStore('catalog').put({ epoch: info.epoch, products }, this.key)
      await tx.done
      this.products = products
      this.epoch = info.epoch
      this.progress = ''
      this.outbox = []
      this.conflict = ''
      this.blockedEdit = undefined
      this.revision = 0
      this.state = createInventory(products)
    })
  }
  private optimistic(event: InvEvent) {
    try {
      validateEvent(this.state, event, this.auth.manager)
      replay(this.state, event)
    } catch (error) {
      if (!this.conflict && event.type === 'edit' && this.state.devices[event.device]?.status === 'active') {
        this.blockedEdit = event
      }
      this.conflict ||= message(error)
    }
  }
  private rebase(incoming: InvEvent[]) {
    const log = this.state.events.slice(0, this.revision)
    this.state = createInventory(this.products)
    this.conflict = ''
    this.blockedEdit = undefined
    for (const event of log) replay(this.state, event)
    for (const event of incoming) replay(this.state, event)
    for (const entry of this.outbox) this.optimistic(entry.event)
  }
  // A manager may have corrected this exact scan while the employee was offline.
  // Resolve only the stale edit and retain all later scans for the next sync.
  async keepServerQuantity(id: string) {
    await this.exclusive(() =>
      this.serial(async () => {
        const entry = this.outbox.find((x) => x.event.id === id)
        if (this.blockedEdit?.id !== id || !entry || !this.online) return
        const db = await this.db
        await db.delete('outbox', entry.sequence)
        this.outbox = this.outbox.filter((x) => x !== entry)
        this.rebase([])
        this.notify()
        this.schedule(0)
      }),
    )
  }
  private async accept(info: Sync) {
    if (this.stopped) return
    if (this.epoch !== info.epoch || this.products.length !== info.size) await this.loadCatalog(info)
    if (info.devices) this.devices = info.devices
    if (info.events.length)
      await this.serial(async () => {
        const db = await this.db
        const ids = new Set(info.events.map((e) => e.id))
        const tx = db.transaction(['pages', 'outbox'], 'readwrite')
        await tx.objectStore('pages').put(info.events, [this.namespace, this.revision])
        for (const entry of this.outbox)
          if (ids.has(entry.event.id)) await tx.objectStore('outbox').delete(entry.sequence)
        await tx.done
        this.outbox = this.outbox.filter((x) => !ids.has(x.event.id))
        // Most pages are a straight append or the exact echo of local scans.
        // Rebase pending edits only when another employee interleaved an event.
        const interleaved = info.events.some((e, i) => {
          const optimistic = this.state.events[this.revision + i]
          return optimistic && optimistic.id !== e.id
        })
        if (interleaved || this.conflict) {
          this.rebase(info.events)
        } else {
          for (let i = 0; i < info.events.length; i++)
            if (this.revision + i >= this.state.events.length) replay(this.state, info.events[i])
        }
        this.revision += info.events.length
        this.state = { ...this.state }
      })
    this.online = true
    this.notify()
  }
  private async sync(push: boolean, command?: InvEvent, refresh = false) {
    if (this.stopped) return
    let events = command ? [command] : push && !this.conflict ? this.outbox.slice(0, 100).map((x) => x.event) : []
    do {
      let info: Sync
      try {
        info = await request<Sync>({
          ...this.base,
          action: 'sync',
          since: this.revision,
          events,
          pending: this.outbox.length,
          ...(refresh ? { since: 0, epoch: undefined } : {}),
        })
        refresh = false
      } catch (error) {
        if (!(error instanceof RequestError) || ![400, 409].includes(error.status)) throw error
        const latest = await request<Sync>({ ...this.base, action: 'sync', epoch: undefined, since: 0 })
        if (latest.epoch !== this.epoch) {
          this.error = this.epoch ? 'The inventory session changed. The new session is now loaded.' : ''
          info = latest
        } else {
          if (command) {
            await this.sync(false)
            throw error
          }
          if (!events.length) throw error
          await this.sync(false)
          if (this.outbox.length && events.some((e) => this.outbox.some((x) => x.event.id === e.id))) {
            this.conflict = message(error)
            this.notify()
          }
          return
        }
      }
      if (this.stopped) return
      await this.accept(info)
      if (this.revision >= info.revision) break
      if (!info.events.length) throw new Error('Missing inventory events. Reconnect to retry.')
      events = []
    } while (!this.stopped)
  }
  private event(action: Action): InvEvent {
    const { initials: by, device } = this.auth
    return {
      ...action,
      id: crypto.randomUUID(),
      device,
      by,
      at: Date.now(),
      ...(action.type === 'edit' ? { previous: action.previous ?? this.state.quantities[action.target] } : {}),
    }
  }
  submit = async (action: Action): Promise<boolean> => {
    if (this.busy || this.stopped || this.expired) return false
    this.error = ''
    try {
      const localEdit =
        action.type === 'edit' &&
        this.state.scans[action.target]?.device === this.auth.device &&
        this.state.devices[this.auth.device]?.status === 'active'
      if (action.type === 'scan' || localEdit) {
        return await this.serial(async () => {
          if (this.conflict) throw new Error('Resolve pending changes before scanning again.')
          const event = this.event(action)
          validateEvent(this.state, event, this.auth.manager)
          const db = await this.db
          const key = this.namespace
          const sequence = Number(await db.add('outbox', { key, event }))
          this.outbox.push({ key, event, sequence })
          replay(this.state, event)
          this.state = { ...this.state }
          this.notify()
          if (this.online && this.outbox.length === 1) this.schedule(80)
          return true
        })
      }
      const revision = this.revision
      const epoch = this.epoch
      this.busy = true
      this.notify()
      return await this.exclusive(async () => {
        await this.writes
        if (this.outbox.length) throw new Error('Wait until all pending scans sync.')
        if (
          this.epoch !== epoch ||
          (this.revision !== revision && ['approve', 'correct', 'edit', 'stage', 'retire', 'locations'].includes(action.type))
        )
          throw new Error('The count changed. Review the latest totals and try again.')
        const event = this.event(action)
        validateEvent(this.state, event, this.auth.manager)
        await this.sync(false, event)
        return this.epoch === epoch && this.state.events.some((e) => e.id === event.id)
      })
    } catch (error) {
      if (error instanceof RequestError || error instanceof TypeError) this.handle(error)
      else this.error = message(error)
      return false
    } finally {
      this.busy = false
      this.notify()
    }
  }
  async upload(products: Product[]) {
    const epoch = this.epoch
    return this.exclusive(async () => {
      if (this.epoch !== epoch || this.products.length)
        throw new Error('The inventory changed. Review the current setup.')
      this.busy = true
      const uploadId = crypto.randomUUID()
      try {
        for (let offset = 0; offset < products.length; offset += 500) {
          this.progress = 'Saving catalog · ' + offset.toLocaleString() + ' / ' + products.length.toLocaleString()
          this.notify()
          await request({
            ...this.base,
            action: 'upload',
            uploadId,
            offset,
            total: products.length,
            products: products.slice(offset, offset + 500),
          })
        }
        await this.sync(false, undefined, true)
        this.error = ''
      } finally {
        this.busy = false
        this.progress = ''
        this.notify()
      }
    })
  }
  async reset(login: string, since: number, epoch: string) {
    await this.exclusive(async () => {
      if (this.epoch !== epoch || this.revision !== since)
        throw new Error('The inventory changed. Cancel and review the new totals.')
      await request({ ...this.base, action: 'reset', login: login.trim().toUpperCase(), since, epoch })
      await this.sync(false, undefined, true)
    })
  }
}
