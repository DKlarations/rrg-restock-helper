import { isDeepStrictEqual } from 'node:util'
import { validId, validUpdate } from './checklist-data.mjs'
import { inventoryMissDays } from './restock-inventory-review.mjs'
import { deliverRestockTeams, prepareRestockTeams, teamsNotice } from './restock-teams-delivery.mjs'

// Legacy private desks use SHA-256 hex identifiers. Never reuse one as the public desk.
const desk = 'public-shared-v1'
const byteLimit = 4 * 1024 * 1024
const conflict = 'Another computer changed this checklist. Reload the shared desk before saving.'
export const emptyManifest = () => ({ revision: 0, entries: [] })

export class ChecklistError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

async function readBody(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
    throw new ChecklistError(415, 'Send checklist updates as JSON.')
  }
  if (Number(req.headers['content-length']) > byteLimit) throw new ChecklistError(413, 'This checklist update exceeds 4 MB.')
  let raw
  if (req.body !== undefined) {
    raw = typeof req.body === 'string' || Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body)
    if (Buffer.byteLength(raw) > byteLimit) throw new ChecklistError(413, 'This checklist update exceeds 4 MB.')
  } else {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.byteLength
      if (size > byteLimit) throw new ChecklistError(413, 'This checklist update exceeds 4 MB.')
      chunks.push(buffer)
    }
    raw = Buffer.concat(chunks)
  }
  try { return JSON.parse(raw.toString()) }
  catch { throw new ChecklistError(400, 'Invalid checklist JSON.') }
}

async function finishDelivery(store, body, prior, webhookUrl) {
  const id = body.finishRunId
  if (!id) return null
  const run = body.changes.find(change => change.id === id)
  if (!prior.has(id) || !run?.closed || run.consumed) {
    throw new ChecklistError(400, 'Finish requires an existing open checklist.')
  }
  async function readRun(runId) {
    const stored = await store.run(desk, runId)
    if (stored?.version !== prior.get(runId)) throw new ChecklistError(409, conflict)
    return stored.run
  }
  const original = await readRun(id)
  if (original.closed || original.consumed || original.printedAt !== run.printedAt ||
    original.kind !== run.kind || !isDeepStrictEqual(original.rows, run.rows)) {
    throw new ChecklistError(400, 'Finish requires the open checklist with its original printed lines.')
  }
  if (!run.rows.length || !run.rows.every(row => Object.hasOwn(run.results, row.id)
    && run.results[row.id].status && !run.results[row.id].autoUnchecked)) {
    throw new ChecklistError(400, 'Every checklist line needs a recorded result before finishing.')
  }
  const missDays = await inventoryMissDays(run, [...prior.keys()], readRun)
  return prepareRestockTeams(run, new Date(), webhookUrl, missDays)
}

export function checklistHandler(getStore, {env = process.env, request = fetch} = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      // A tab running the old client may have private checklist edits queued.
      if (/^Bearer [a-f0-9]{64}$/i.test(req.headers.authorization ?? '')) {
        throw new ChecklistError(410, 'Refresh Restockulator to use the shared checklist at the regular URL.')
      }
      if (!['GET', 'PUT'].includes(req.method)) {
        res.setHeader('Allow', 'GET, PUT')
        throw new ChecklistError(405, 'Unsupported checklist action.')
      }
      const store = await getStore()
      const url = new URL(req.url, 'http://localhost')
      if (req.method === 'GET') {
        if (!url.searchParams.has('run')) {
          res.end(JSON.stringify(await store.manifest(desk)))
          return
        }
        const id = url.searchParams.get('run')
        if (!validId(id)) throw new ChecklistError(400, 'Invalid checklist identifier.')
        const stored = await store.run(desk, id)
        if (!stored || String(stored.version) !== url.searchParams.get('version')) throw new ChecklistError(409, conflict)
        res.end(JSON.stringify(stored.run))
        return
      }
      const body = await readBody(req)
      if (!validUpdate(body)) throw new ChecklistError(400, 'This checklist update contains unsupported or missing fields.')
      const before = await store.manifest(desk)
      if (before.revision !== body.revision) throw new ChecklistError(409, conflict)
      const prior = new Map(before.entries.map(entry => [entry.id, entry.version]))
      const ids = new Set(body.ids)
      const changed = new Set(body.changes.map(run => run.id))
      if (body.changes.some(run => !ids.has(run.id)) || body.ids.some(id => !prior.has(id) && !changed.has(id))) {
        throw new ChecklistError(400, 'The checklist update is incomplete.')
      }
      const revision = before.revision + 1
      const next = {revision, entries: body.ids.map(id => ({id, version: changed.has(id) ? revision : prior.get(id)}))}
      const removed = before.entries.filter(entry => !ids.has(entry.id)).map(entry => entry.id)
      const id = body.finishRunId
      const delivery = await finishDelivery(store, body, prior, env.RESTOCKULATOR_TEAMS_WEBHOOK_URL)
      const reservation = delivery ? {id, receipt:delivery.receipt} : null
      const committed = await store.commit(desk, before.revision, next, body.changes, removed, reservation)
      if (!committed) throw new ChecklistError(409, conflict)
      let notice
      if (delivery && committed.reserved) {
        notice = await deliverRestockTeams(store, desk, id, delivery, request)
      } else if (delivery) {
        // A reopened run retains its first reservation, even across queue clears.
        try { notice = teamsNotice(await store.teamsReceipt(desk, id)) }
        catch { notice = teamsNotice(null) }
      }
      res.end(JSON.stringify({...next, teamsNotice:notice}))
    } catch (error) {
      res.statusCode = error instanceof ChecklistError ? error.status : 503
      res.end(JSON.stringify({error: error instanceof ChecklistError ? error.message : 'Shared checklist storage is unavailable. Check the server storage configuration and try again.'}))
    }
  }
}
