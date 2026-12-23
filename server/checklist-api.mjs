import { createHash } from 'node:crypto'
import { validId, validUpdate } from './checklist-data.mjs'
import { deliverRestockTeams, teamsNotice } from './restock-teams-delivery.mjs'
import { desk, loadLedger, publicView, updateLedger, workerContext } from './outstanding-desk.mjs'
import { teamsAction, teamsEnabled } from './outstanding-teams.mjs'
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
      const url = new URL(req.url, 'http://localhost')
      if (req.method === 'POST' && url.searchParams.has('teams')) {
        const data = await teamsAction(workerContext(await getStore(),env), url.searchParams.get('teams'), await readBody(req), req.headers)
        res.end(JSON.stringify(data))
        return
      }
      if (!['GET', 'PUT'].includes(req.method)) {
        res.setHeader('Allow', 'GET, PUT')
        throw new ChecklistError(405, 'Unsupported checklist action.')
      }
      const store = await getStore()
      const withItems = req.headers['x-restock-outstanding'] === '1'
      if (req.method === 'GET') {
        if (!url.searchParams.has('run')) {
          const manifest = await store.manifest(desk)
          const outstanding = withItems ? publicView((await loadLedger(store,manifest)).state) : undefined
          res.end(JSON.stringify({...manifest,outstanding}))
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
      // A retry can arrive after a successful write lost its HTTP response.
      // A reused ID alone is insufficient evidence of the same staff intent.
      const requestKey = body.submission && createHash('sha256').update(JSON.stringify(body)).digest('hex')
      const persisted = requestKey ? await store.outstanding(desk) : null
      if (requestKey) {
        const saved = persisted?.state
        if (saved?.submissions.includes(body.submission.id)) {
          if (!saved.requests?.includes(requestKey)) throw new ChecklistError(409, conflict)
          res.end(JSON.stringify({...before,replayed:true,outstanding:withItems ? publicView(saved) : undefined}))
          return
        }
      }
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
      const ledger = persisted ?? await loadLedger(store,before)
      const modifies = !ledger.revision || id || body.submission ||
        body.changes.some(run => !prior.has(run.id) || run.closed || run.consumed || ledger.state.processed.includes(run.id))
      const delivery = modifies ? await updateLedger(store,ledger,prior,body,env) : undefined
      if (requestKey) {
        ledger.state.requests ??= []
        ledger.state.requests.push(requestKey)
      }
      const legacy = delivery && !teamsEnabled(env)
      const reservation = legacy ? {id, receipt:delivery.receipt} : null
      const committed = await store.commit(desk, before.revision, next, body.changes, removed, reservation, modifies ? ledger : null)
      if (!committed) throw new ChecklistError(409, conflict)
      let notice
      if (legacy && committed.reserved) {
        notice = await deliverRestockTeams(store, desk, id, delivery, request)
      } else if (legacy) {
        // A reopened run retains its first reservation, even across queue clears.
        try { notice = teamsNotice(await store.teamsReceipt(desk, id)) }
        catch { notice = teamsNotice(null) }
      }
      if (body.submission?.previews.length && !teamsEnabled(env)) {
        notice = [notice,'Updates saved. Teams follow-ups are not configured.'].filter(Boolean).join(' ')
      }
      const outstanding = withItems ? publicView(ledger.state) : undefined
      res.end(JSON.stringify({...next, teamsNotice:notice,outstanding}))
    } catch (error) {
      const expected = error instanceof ChecklistError || [400,404,409].includes(error?.status)
      res.statusCode = expected ? error.status : 503
      res.end(JSON.stringify({error: expected ? error.message : 'Shared checklist storage is unavailable. Check the server storage configuration and try again.'}))
    }
  }
}
