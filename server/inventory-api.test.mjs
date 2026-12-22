import { createServer } from 'node:http'
import { randomInt, randomUUID } from 'node:crypto'
import { mkdtemp, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inventoryHandler } from './inventory-api.mjs'
import { openLocalInventory } from './inventory-local.mjs'
import { redisInventory } from './inventory-redis.mjs'
import { createSessionHandler } from './inventory-session.mjs'

const item = {
  id: '001',
  name: 'Azul',
  category: 'Games',
  sku: '01',
  price: 29.99,
  cost: 13.3,
  expected: 2,
  hh: false,
  codes: ['009', 'https://example.org/012'],
  reserved: 1,
}
const scan = { type: 'scan', product: '001', location: 'Upstairs', quantity: 1 }
const event = (auth, action) => ({
  id: randomUUID(),
  by: auth.initials,
  device: auth.device,
  at: Date.now(),
  ...action,
})

describe('shared physical inventory', () => {
  let folder, store, env, server, url, pin, session, manager, staff, epoch
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'restockulator-count-'))
    store = await openLocalInventory(folder)
    pin = String(randomInt(100000, 1000000))
    env = { RESTOCKULATOR_INVENTORY_PIN: pin }
    session = 'official'
    epoch = undefined
    // Independent handlers model two Vercel instances with separate caches.
    const handlers = [0, 1].map(() => inventoryHandler(() => store, env))
    server = createServer((req, res) => handlers[req.url.endsWith('2') ? 1 : 0](req, res))
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    url = 'http://127.0.0.1:' + server.address().port + '/api/inventory'
    manager = await login('DK' + pin + 'DK')
    staff = await login('XYZ' + pin)
    epoch = (await sync(staff)).epoch
  })
  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve))
    store.close()
    await unlink(join(folder, 'inventory.sqlite'))
    await rmdir(folder)
  })
  async function post(auth, data, status = 200, alternate = false) {
    const response = await fetch(url + (alternate ? '?instance=2' : ''), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session, epoch, ...auth, ...data }),
    })
    expect(response.headers.get('cache-control')).toContain('no-store')
    const body = await response.json()
    expect(response.status, body.error).toBe(status)
    return body
  }
  async function login(login, status = 200) {
    const device = randomUUID()
    return { device, ...(await post({ device }, { action: 'login', login }, status)) }
  }
  const sync = (auth, since = 0, events = [], status = 200, alternate = false) =>
    post(auth, { action: 'sync', since, events }, status, alternate)
  const stage = (name, since, status = 200) =>
    sync(manager, since, [event(manager, { type: 'stage', stage: name })], status)
  const upload = (products = [item], extra = {}, status = 200) =>
    post(
      manager,
      { action: 'upload', offset: 0, products, total: products.length, uploadId: randomUUID(), ...extra },
      status,
    )
  async function start() {
    await upload()
    epoch = (await post(staff, { action: 'sync', epoch: undefined })).epoch
    await stage('Counting', 0)
    await sync(staff, 1, [event(staff, { type: 'join' })])
  }

  it('requires server credentials, protects identities and rate-limits failed login attempts', async () => {
    expect(manager.manager).toBe(true)
    expect(staff.manager).toBe(false)
    expect((await login('dk' + pin)).manager).toBe(false)
    await login('ABC' + pin + 'ABC', 401)
    await login('dk' + pin + 'jm', 401)
    await sync({ ...staff, device: manager.device }, 0, [], 401)
    await sync({ ...staff, manager: true }, 0, [event(staff, { type: 'stage', stage: 'Counting' })], 403)
    await sync(staff, 0, [event(staff, { ...scan, by: 'DK' })], 403)
    for (let i = 0; i < 10; i++) await login('AA0000000', 401)
    await login('AA' + pin, 429)
    env.RESTOCKULATOR_INVENTORY_PIN = '0' + pin
    await sync(staff, 0, [], 401)
    delete env.RESTOCKULATOR_INVENTORY_PIN
    await sync(staff, 0, [], 503)
  })

  it('binds each mode to its own device for one sign-in and preserves staff permissions', async () => {
    const device = randomUUID()
    const practiceDevice = randomUUID()
    const login = { action: 'login', login: 'ABC' + pin, device }
    await post({}, { ...login, practiceDevice: 'invalid device' }, 400)
    const auth = await post({}, { ...login, practiceDevice })
    const official = { ...auth, device }
    const practice = { ...auth, session: 'practice', device: practiceDevice }
    expect((await sync(official)).devices).toContainEqual(expect.objectContaining({ device, by: 'ABC' }))
    expect((await sync(practice)).devices).toContainEqual(expect.objectContaining({ device: practiceDevice, by: 'ABC' }))
    await sync({ ...practice, device, practiceDevice: device }, 0, [], 401)
    await sync({ ...official, device: practiceDevice }, 0, [], 401)
    await post({ ...practice, manager: true }, { action: 'upload' }, 403)
    await sync(official)
  })

  it('stages an immutable catalog invisibly, isolates practice and masks staff costs even on cache hits', async () => {
    const uploadId = randomUUID()
    const other = { ...item, id: '002', name: '[HH] Azul', hh: true }
    await post(staff, { action: 'upload', offset: 0, products: [item], total: 1, uploadId }, 403)
    await upload([item], { total: 2, uploadId })
    await upload([item], { total: 2, uploadId }) // lost response
    expect(await sync(staff)).toMatchObject({ size: 0, revision: 0 })
    await sync(staff, 0, [event(staff, scan)], 400)
    await upload([item, item], {}, 400)
    await upload([other], { total: 2, uploadId, offset: 1 })
    await upload([other], { total: 2, uploadId, offset: 1 })
    await sync(staff, 0, [], 409)
    epoch = (await post(staff, { action: 'sync', epoch: undefined })).epoch
    await upload([other], {}, 409)
    const first = await post(staff, { action: 'catalog', offset: 0 })
    expect(first.products).toEqual([{ ...item, cost: 0 }])
    expect((await post(manager, { action: 'catalog', offset: 0 })).products).toEqual([item])
    expect((await post(staff, { action: 'catalog', offset: 1 })).products).toEqual([{ ...other, cost: 0 }])
    expect(await post(manager, { action: 'sync', session: 'practice', epoch: undefined })).toMatchObject({
      size: 0,
      revision: 0,
    })
  })

  it('commits competing scans exactly once, validates against authoritative counts, and replays after restart', async () => {
    await start()
    const second = await login('QR' + pin)
    await sync(second, 0, [event(second, { type: 'join' })])
    const a = event(staff, scan),
      b = event(second, { ...scan, location: 'Downstairs' })
    await Promise.all([sync(staff, 3, [a]), sync(second, 3, [b], 200, true)])
    const retry = await sync(staff, 3, [a])
    expect(retry.revision).toBe(5)
    expect(retry.events).toHaveLength(2)
    expect(retry.events).toEqual(expect.arrayContaining([a, b]))
    await sync(staff, 3, [{ ...a, quantity: 3 }], 409)
    await sync(staff, 5, [event(staff, scan), event(staff, { ...scan, quantity: -1 })], 400)
    await sync(second, 5, [event(second, { type: 'edit', target: a.id, previous: 1, quantity: 2 })], 400)
    await sync(staff, 5, [event(staff, { type: 'edit', target: a.id, previous: 2, quantity: 1 })], 400)
    await sync(staff, 5, [event(staff, { type: 'edit', target: a.id, previous: 1, quantity: 2 })])
    await stage('Reconciliation', 5, 409)
    await stage('Reconciliation', 6, 400)
    store.close()
    store = await openLocalInventory(folder)
    expect((await sync(manager, 5)).events).toHaveLength(1)
    await sync(second, 6, [event(second, { type: 'finish' })], 200, true)
    await sync(staff, 7, [event(staff, { type: 'finish' })])
    await stage('Reconciliation', 8)
    await stage('Final Review', 9, 400)
    await sync(manager, 9, [event(manager, { type: 'approve', ids: ['001'], zero: false })])
    await stage('Final Review', 10)
    await stage('Completed', 11)
    await sync(staff, 12, [event(staff, scan)], 400)
    expect((await sync(manager)).revision).toBe(12)
  })

  it('fences reset by matching manager re-entry, epoch and revision and rejects offline stale writes', async () => {
    await start()
    const reset = { action: 'reset', since: 2, login: 'DK' + pin + 'DK' }
    await post(staff, reset, 403)
    await post(manager, { ...reset, login: 'JM' + pin + 'JM' }, 403)
    await post(manager, { ...reset, since: 1 }, 409)
    await post(manager, reset)
    await sync(staff, 2, [event(staff, scan)], 409, true)
    await post(manager, { action: 'catalog', offset: 0 }, 409)
    const next = await post(staff, { action: 'sync', epoch: undefined })
    expect(next.epoch).not.toBe(epoch)
    expect(next).toMatchObject({ size: 0, revision: 0, events: [] })
    expect(next.devices).toHaveLength(1)
  })

  it('rebases simultaneous batches across independent server instances without losing scans', async () => {
    await start()
    const workers = Array.from({ length: 8 }, (_, i) => ({
      manager: false,
      initials: 'A' + String.fromCharCode(65 + i),
      device: randomUUID(),
    }))
    const batches = workers.map((worker) => [event(worker, { type: 'join' }), event(worker, scan)])
    const saves = await Promise.all(
      workers.map((worker, i) =>
        createSessionHandler()(
          store,
          {
            action: 'sync',
            session,
            epoch,
            since: 2,
            events: batches[i],
          },
          worker,
        ),
      ),
    )
    expect(new Set(saves.map((save) => save.revision)).size).toBe(workers.length)
    const { events } = await sync(manager, 2)
    expect(events).toHaveLength(workers.length * 2)
    expect(events).toEqual(expect.arrayContaining(batches.flat()))
    await post(staff, { action: 'sync', since: 2, events: [event(staff, { type: 'finish' })], pending: 1 }, 400)
  })

  it('paginates catch-up by cursor and reports pending counts after acknowledgement', async () => {
    await start()
    for (let batch = 0; batch < 4; batch++) {
      const events = Array.from({ length: 100 }, () => event(staff, scan))
      await post(staff, { action: 'sync', since: 2 + 100 * batch, events, pending: 101 })
    }
    const first = await sync(manager)
    expect(first).toMatchObject({ revision: 402 })
    expect(first.events).toHaveLength(400)
    expect(first.devices.find((d) => d.device === staff.device)).toMatchObject({ pending: 1, by: staff.initials })
    expect((await sync(manager, 400)).events).toHaveLength(2)
  })
})

it('isolates Upstash inventory keys, compares revisions and never sends credentials to redirects', async () => {
  const request = vi.fn(async () => Response.json({ result: 1 }))
  const token = randomUUID()
  const store = redisInventory(
    { KV_REST_API_URL: 'https://redis.example.invalid', KV_REST_API_TOKEN: token },
    request,
  )
  expect(await store.commit('official', null, 'next', { source: 'stage', sourceMeta: 'complete' })).toBe(true)
  const options = request.mock.calls[0][1]
  expect(options.redirect).toBe('error')
  expect(options.headers.Authorization).toBe('Bearer ' + token)
  expect(options.body).not.toContain(token)
  expect(JSON.parse(options.body)).toEqual([
    'EVAL',
    expect.stringContaining('RENAME'),
    2,
    'restockulator:{inventory-v1}:official',
    'restockulator:{inventory-v1}:stage',
    '',
    'next',
    '',
    'complete',
    '0',
  ])
  request.mockImplementationOnce(async () => Response.json({ result: 0 }))
  expect(await store.commit('practice', 'old', 'new')).toBe(false)
})
