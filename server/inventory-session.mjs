import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { applyEvent, createInventory, replay } from '../src/inventory/model.mjs'

export class InventoryError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function check(ok, message, status = 400) {
  if (!ok) throw new InventoryError(status, message)
}
const current = (ok) =>
  check(ok, 'The inventory changed on another device. Sync and review before trying again.', 409)
const identifier = (s) => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(s)
const amount = (n) => Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER
const index = (n) => Number.isSafeInteger(n) && n >= 0
const empty = (epoch) => ({ epoch, size: 0, revision: 0 })
const pack = (data) => deflateRawSync(JSON.stringify(data), { level: 1 }).toString('base64')
const unpack = (data) => JSON.parse(inflateRawSync(Buffer.from(data, 'base64')).toString())

const eventFields = {
  stage: ['stage'],
  locations: ['locations'],
  join: [],
  finish: [],
  retire: ['target', 'note'],
  area: ['name', 'status'],
  scan: ['product', 'location', 'quantity', 'code', 'learn'],
  edit: ['target', 'quantity', 'previous'],
  correct: ['product', 'location', 'quantity', 'previous'],
  approve: ['ids', 'zero'],
}
const controls = new Set(['stage', 'locations', 'retire', 'correct', 'approve'])
function validEvent(event, auth) {
  check(
    event &&
      identifier(event.id) &&
      index(event.at) &&
      event.at <= 8.64e15 &&
      typeof event.type === 'string' &&
      Object.hasOwn(eventFields, event.type),
    'Check the inventory action.',
  )
  check(
    auth.initials === event.by && auth.device === event.device,
    'Sync with the original employee and device.',
    403,
  )
  check(!controls.has(event.type) || auth.manager, 'Management access required.', 403)
  const fields = ['id', 'at', 'type', 'device', 'by', ...eventFields[event.type]]
  check(
    Object.keys(event).every((key) => fields.includes(key)) &&
      (event.learn === undefined || typeof event.learn === 'boolean') &&
      (event.target === undefined || identifier(event.target)) &&
      Buffer.byteLength(JSON.stringify(event)) <= (event.type === 'approve' ? 64 : 6) * 1024,
    'Invalid or oversized inventory action.',
  )
}

function product(row) {
  const { id, name, category, price, cost, expected, hh, sku, codes, reserved } = row ?? {}
  const text = (value) => typeof value === 'string' && value.length <= 8192
  check(
    text(id) &&
      /^\d{1,64}$/.test(id) &&
      text(name) &&
      name.trim() &&
      text(category) &&
      text(sku) &&
      [price, cost, expected, reserved].every(amount) &&
      typeof hh === 'boolean' &&
      Array.isArray(codes) &&
      codes.length <= 1024 &&
      codes.every((code) => text(code) && code.trim()),
    'Invalid product information. Check the imported catalog.',
  )
  return { id, name, category, price, cost, expected, hh, sku, codes, reserved }
}

async function readMeta(store, key) {
  const [raw] = await store.read(key, ['meta'])
  return { raw, meta: raw ? JSON.parse(raw) : empty('empty') }
}

async function catalogPage(store, key, meta, offset) {
  const [data] = await store.read(key, [meta.epoch + ':part:' + offset])
  current(data)
  return unpack(data)
}

function snapshot(epoch, products) {
  return { epoch, state: createInventory(products), ids: new Map() }
}
async function loadCatalog(store, key, meta) {
  const products = []
  for (let i = 0; i < meta.offsets.length; i += 6) {
    const pages = await Promise.all(
      meta.offsets.slice(i, i + 6).map((offset) => catalogPage(store, key, meta, offset)),
    )
    for (const rows of pages) products.push(...rows)
  }
  const result = snapshot(meta.epoch, products)
  check(result.state.products.size === meta.size, 'The catalog contains duplicate ProductIDs or missing rows.')
  return result
}

// Unfinished transfers expire and stay invisible to staff. The final chunk
// validates the whole catalog, then swaps it into place only if still empty.
async function upload(store, body, auth, raw, meta, cache) {
  const { session, uploadId, offset, total, products } = body
  check(
    identifier(uploadId) &&
      index(offset) &&
      index(total) &&
      total <= 250_000 &&
      Array.isArray(products) &&
      products.length &&
      products.length <= 500 &&
      offset + products.length <= total,
    'Send 1 to 500 products and the catalog size.',
  )
  const page = products.map(product)
  if (
    meta.size &&
    uploadId === meta.uploadId &&
    meta.previous === body.epoch &&
    meta.size === total &&
    offset + products.length === total &&
    meta.uploader === auth.device
  ) {
    current(isDeepStrictEqual(page, await catalogPage(store, session, meta, offset)))
    return { ok: true }
  }
  current(!meta.size && meta.epoch === body.epoch)
  const key = ['upload', session, meta.epoch, auth.device, uploadId].join(':')
  const stage = await readMeta(store, key)
  const next = stage.raw
    ? stage.meta
    : {
        ...empty(randomUUID()),
        total,
        uploadId,
        previous: meta.epoch,
        uploader: auth.device,
        offsets: [],
        expires: Date.now() + 3_600_000,
      }
  current(total === next.total && offset <= next.size)
  let sourceMeta = stage.raw
  if (offset === next.size) {
    check(next.offsets.length < 2048, 'Use larger product batches for this catalog.')
    next.offsets.push(offset)
    next.size += page.length
    sourceMeta = JSON.stringify(next)
    current(
      await store.commit(key, stage.raw, sourceMeta, {
        entries: [[next.epoch + ':part:' + offset, pack(page)]],
        expires: next.expires,
      }),
    )
  } else {
    current(isDeepStrictEqual(page, await catalogPage(store, key, next, offset)))
  }
  if (next.size === total) {
    const loaded = await loadCatalog(store, key, next)
    delete next.expires
    current(await store.commit(session, raw, JSON.stringify(next), { source: key, sourceMeta }))
    cache.set(session, loaded)
  }
  return { ok: true }
}

// Numbering is per epoch. A reset during a paginated read can never substitute
// a new session's products/events for the original ones.
async function eventBatch(store, session, meta, since) {
  const fields = Array.from(
    { length: Math.min(100, meta.revision - since) },
    (_, i) => meta.epoch + ':event:' + (since + i),
  )
  const values = await store.read(session, fields)
  current(values.length === fields.length && values.every(Boolean))
  return values
}

async function eventPage(store, session, meta, since) {
  const page = []
  let bytes = 0
  for (let i = since; i < Math.min(since + 400, meta.revision); i += 100) {
    const values = await eventBatch(store, session, meta, i)
    for (const value of values) {
      bytes += Buffer.byteLength(value)
      if (bytes > 2 * 1024 * 1024) return page
      page.push(JSON.parse(value))
    }
  }
  return page
}

function remember(data, event) {
  replay(data.state, event)
  data.ids.set(event.id, event)
}

async function loadState(store, session, meta, cache) {
  let data = cache.get(session)
  if (data?.epoch !== meta.epoch) data = await loadCatalog(store, session, meta)
  current(data.state.events.length <= meta.revision)
  while (data.state.events.length < meta.revision) {
    const start = data.state.events.length
    const batches = Math.min(8, Math.ceil((meta.revision - start) / 100))
    const pages = await Promise.all(
      Array.from({ length: batches }, (_, i) => eventBatch(store, session, meta, start + 100 * i)),
    )
    for (const page of pages) for (const value of page) remember(data, JSON.parse(value))
  }
  cache.set(session, data)
  return data
}

// Only one writer at a time uses this process's mutable reducer. Other server
// instances are fenced by the durable CAS. Never keep a speculative mutation
// after a rejection, failed request, or conflicting write.
async function append(store, body, auth, cache) {
  const { session, since, events } = body
  for (const event of events) validEvent(event, auth)
  const started = Date.now()
  for (let attempt = 0; attempt < 12; attempt++) {
    // Stagger competing workers. A busy shop must not send otherwise valid
    // queued scans to manual conflict resolution merely due to contention.
    if (attempt) await wait(Math.random() * Math.min(300, 15 * 2 ** attempt))
    const { raw, meta } = await readMeta(store, session)
    current(meta.epoch === body.epoch && since <= meta.revision)
    check(meta.size, 'Upload the catalog before starting inventory.')
    const data = await loadState(store, session, meta, cache)
    const entries = []
    let committed = false
    try {
      for (const event of events) {
        if (data.ids.has(event.id)) {
          current(isDeepStrictEqual(data.ids.get(event.id), event))
          continue
        }
        if (controls.has(event.type)) current(since === meta.revision)
        if (['scan', 'area', 'finish'].includes(event.type) || (event.type === 'edit' && !auth.manager)) {
          check(data.state.devices[auth.device]?.by === auth.initials, 'Join the count on this device first.')
        }
        if (event.type === 'finish') check(!body.pending, 'Sync pending scans before checking out.')
        try {
          applyEvent(data.state, event, auth.manager)
        } catch (error) {
          throw new InventoryError(400, error.message)
        }
        data.ids.set(event.id, event)
        entries.push([meta.epoch + ':event:' + (meta.revision + entries.length), JSON.stringify(event)])
      }
      const next = { ...meta, revision: meta.revision + entries.length }
      committed = !entries.length || (await store.commit(session, raw, JSON.stringify(next), { entries }))
      if (committed) return next
    } finally {
      if (!committed) {
        // Restore only the known-good prefix. A contended worker then needs
        // just the missing events, never another full remote catalog download.
        const prior = snapshot(meta.epoch, [...data.state.products.values()])
        for (let i = 0; i < meta.revision; i++) remember(prior, data.state.events[i])
        cache.set(session, prior)
      }
    }
    if (Date.now() - started > 10_000) break
  }
  throw new InventoryError(503, 'Several devices are saving. Sync will retry.')
}

export function createSessionHandler() {
  const cache = new Map()
  const writers = new Map()
  async function write(store, body, auth) {
    if (body.action === 'sync') return append(store, body, auth, cache)
    const { raw, meta } = await readMeta(store, body.session)
    check(auth.manager, 'Management access required.', 403)
    if (body.action === 'upload') return upload(store, body, auth, raw, meta, cache)
    current(body.epoch === meta.epoch && body.since === meta.revision)
    current(await store.commit(body.session, raw, JSON.stringify(empty(randomUUID())), { clear: true }))
    cache.delete(body.session)
    return { ok: true }
  }

  return async function sessionHandler(store, body, auth) {
    const { action, session, epoch, offset, events = [], pending = 0 } = body
    check(['catalog', 'sync', 'upload', 'reset'].includes(action), 'Unrecognized inventory request.')
    check(Array.isArray(events) && events.length <= 100 && index(pending), 'Check the pending inventory actions.')
    const since = body.since ?? 0
    check(index(since), 'Check the inventory revision.')
    if (action === 'reset') check(index(body.since), 'Review the latest inventory before resetting.')
    let meta
    if (action === 'upload' || action === 'reset' || (action === 'sync' && events.length)) {
      const prior = writers.get(session) ?? Promise.resolve()
      const operation = prior.then(() => write(store, { ...body, since }, auth))
      writers.set(
        session,
        operation.then(
          () => {},
          () => {},
        ),
      )
      const result = await operation
      if (action !== 'sync') return result
      meta = result
    } else {
      meta = (await readMeta(store, session)).meta
      current(epoch === meta.epoch || (action === 'sync' && !epoch && !since))
    }
    if (action === 'catalog') {
      check(index(offset) && offset <= meta.size, 'Check the catalog offset.')
      if (offset === meta.size) return { products: [] }
      const start = meta.offsets.findLastIndex((value) => value <= offset)
      const offsets = meta.offsets.slice(start, start + (meta.size > 2000 ? 4 : 1))
      const pages = await Promise.all(offsets.map((n) => catalogPage(store, session, meta, n)))
      const products = pages[0].slice(offset - offsets[0])
      let bytes = Buffer.byteLength(JSON.stringify(products))
      for (const page of pages.slice(1)) {
        bytes += Buffer.byteLength(JSON.stringify(page))
        if (bytes > 2 * 1024 * 1024) break
        products.push(...page)
      }
      if (!auth.manager) for (const item of products) item.cost = 0
      return { products }
    }
    current(since <= meta.revision)
    const at = Date.now()
    const presence = { device: auth.device, by: auth.initials, at, pending: Math.max(0, pending - events.length) }
    const [updates, devices] = await Promise.all([
      eventPage(store, session, meta, since),
      store.presence(session + ':devices:' + meta.epoch, auth.device, JSON.stringify(presence)),
    ])
    return {
      epoch: meta.epoch,
      size: meta.size,
      revision: meta.revision,
      events: updates,
      devices: devices.map((value) => JSON.parse(value)).filter((d) => at - d.at < 86_400_000),
    }
  }
}
