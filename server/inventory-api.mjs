import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { InventoryError, check, createSessionHandler } from './inventory-session.mjs'

const limit = 2 * 1024 * 1024
const managers = new Set(['DK', 'JM', 'CS', 'RG'])
const validDevice = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value)
const hash = (value) => createHash('sha256').update(value).digest()
const tokenKey = (pin, token) => 'login:' + hash(pin + ':' + token).toString('hex')

async function requestBody(req) {
  check(/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''), 'Send inventory data as JSON.', 415)
  const size = (n) => check(!(n > limit), 'Send a smaller inventory update.', 413)
  size(Number(req.headers['content-length']))
  let raw = req.body
  if (raw === undefined) {
    const parts = []
    let length = 0
    for await (const chunk of req) {
      const bytes = Buffer.from(chunk)
      size((length += bytes.length))
      parts.push(bytes)
    }
    raw = Buffer.concat(parts)
  } else if (typeof raw !== 'string' && !Buffer.isBuffer(raw)) raw = JSON.stringify(raw)
  size(Buffer.byteLength(raw))
  try {
    return JSON.parse(raw.toString())
  } catch {
    throw new InventoryError(400, 'Invalid inventory JSON.')
  }
}

async function verifyLogin(req, body, store, pin, env, prior) {
  const login = typeof body.login === 'string' ? body.login.trim().toUpperCase() : ''
  const [, initials, digits, suffix] = /^([A-Z]{2,3})(\d+)([A-Z]{2,3})?$/.exec(login) ?? []
  const manager = suffix === initials && managers.has(initials)
  const valid =
    timingSafeEqual(hash(pin), hash(digits ?? '')) &&
    (!suffix || manager) &&
    (!prior || (manager && prior.initials === initials))
  // Trust only the Vercel-set address on hosted requests. Devices at one shop
  // often share an IP, so successful logins do not consume failed attempts.
  const ip = (env.VERCEL && req.headers['x-vercel-forwarded-for']) || req.socket?.remoteAddress || 'local'
  const bucket = 'attempt:' + hash(ip).toString('hex')
  check(await store.attempt(bucket, !valid, 12), 'Too many attempts. Wait one minute before signing in again.', 429)
  check(valid, 'Check the inventory login and try again.', prior ? 403 : 401)
  return { initials, manager }
}

export function inventoryHandler(getStore, env = process.env) {
  const session = createSessionHandler()
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')
        throw new InventoryError(405, 'Use POST for inventory actions.')
      }
      const body = await requestBody(req)
      check(
        body && ['practice', 'official'].includes(body.session) && validDevice(body.device),
        'Check the inventory session and device.',
      )
      const pin = env.RESTOCKULATOR_INVENTORY_PIN?.trim() ?? ''
      check(/^\d+$/.test(pin), 'Set RESTOCKULATOR_INVENTORY_PIN on the inventory server before signing in.', 503)
      const store = await getStore()
      if (body.action === 'login') {
        const { device, practiceDevice } = body
        check(practiceDevice === undefined || validDevice(practiceDevice), 'Check the practice device.')
        const user = await verifyLogin(req, body, store, pin, env)
        const token = randomBytes(32).toString('hex')
        await store.set(tokenKey(pin, token), JSON.stringify({ ...user, device, practiceDevice }), 86_400)
        res.end(JSON.stringify({ token, ...user }))
        return
      }
      const auth =
        typeof body.token === 'string' && /^[0-9a-f]{64}$/.test(body.token)
          ? JSON.parse(await store.value(tokenKey(pin, body.token)))
          : null
      // Older sign-ins have only one device. Never take the binding from a sync request.
      const device = body.session === 'practice' ? auth?.practiceDevice ?? auth?.device : auth?.device
      check(device === body.device, 'Sign in again on this device.', 401)
      if (body.action === 'reset') {
        check(auth.manager, 'Management access required.', 403)
        await verifyLogin(req, body, store, pin, env, auth)
      }
      res.end(JSON.stringify(await session(store, body, { ...auth, device })))
    } catch (error) {
      res.statusCode = error instanceof InventoryError ? error.status : 503
      res.end(
        JSON.stringify({
          error:
            error instanceof InventoryError
              ? error.message
              : 'Inventory storage is unavailable. Check your connection and try syncing again.',
        }),
      )
    }
  }
}
