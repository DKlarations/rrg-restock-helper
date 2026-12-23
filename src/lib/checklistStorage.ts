import type { ItemSubmission, OutstandingState } from './outstanding.mjs'
import type { ChecklistRun } from './checklistTypes'

type Manifest = { replayed?:boolean; outstanding?: OutstandingState; revision: number; entries: Array<{id: string; version: number}>; teamsNotice?: string }
type Desk = {outstanding?: OutstandingState; revision: number; runs: ChecklistRun[]; teamsNotice?: string}
type CachedRun = { version: number; json: string; run: ChecklistRun }

let seenRevision = -1
let known = new Map<string, CachedRun>()

export class DeskConflict extends Error {
  constructor() { super('Another computer updated the shared desk. Reload its latest checklists and reapply your change.') }
}

function clearLegacyFragment() {
  const fragment = new URLSearchParams(window.location.hash.slice(1))
  if (!fragment.has('desk')) return
  fragment.delete('desk')
  const url = new URL(window.location.href)
  url.hash = fragment.toString()
  window.history.replaceState(window.history.state, '', url)
}

async function request<T>(path = '', payload?: string): Promise<T> {
  let response: Response
  try {
    response = await fetch('/api/checklists' + path, {
      method:payload === undefined ? 'GET' : 'PUT', cache:'no-store', redirect:'error',
      headers:{'x-restock-outstanding':'1', ...(payload === undefined ? {} : {'Content-Type':'application/json'})},
      body:payload, signal:AbortSignal.timeout(20000),
    })
  } catch {
    throw new Error('Unable to reach the shared desk. Check the connection to the Restockulator server and reload the desk.')
  }
  if (response.status === 409) throw new DeskConflict()
  if (!/application\/json/i.test(response.headers.get('content-type') ?? '')) {
    throw new Error('The shared checklist API is unavailable. Run the app with its Vite server or configure the hosted checklist service.')
  }
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Shared checklist storage is unavailable. Check the server and try again.')
  return data as T
}

async function loadSnapshot(): Promise<Desk> {
  const manifest = await request<Manifest>()
  const next = new Map<string, CachedRun>()
  // Limit parallelism on first load. A returning tab fetches only changed runs.
  for (let offset = 0; offset < manifest.entries.length; offset += 6) {
    await Promise.all(manifest.entries.slice(offset, offset + 6).map(async entry => {
      let copy = known.get(entry.id)
      if (copy?.version !== entry.version) {
        const query = new URLSearchParams({run:entry.id, version:String(entry.version)})
        const run = await request<ChecklistRun>('?' + query)
        copy = { version:entry.version, json:JSON.stringify(run), run }
      }
      next.set(entry.id, copy)
    }))
  }
  if (seenRevision > manifest.revision) throw new DeskConflict()
  known = next
  seenRevision = manifest.revision
  return {outstanding:manifest.outstanding, revision:manifest.revision, runs:manifest.entries.map(entry => next.get(entry.id)!.run)}
}

export async function loadDesk(): Promise<Desk> {
  clearLegacyFragment()
  try { return await loadSnapshot() }
  catch (error) {
    if (!(error instanceof DeskConflict)) throw error
    return loadSnapshot()
  }
}

export async function saveDesk(revision: number, runs: ChecklistRun[], finishRunId?: string, submission?: ItemSubmission): Promise<Desk> {
  if (seenRevision !== revision && !(seenRevision === -1 && revision === 0)) throw new DeskConflict()
  const next = new Map<string, CachedRun>()
  const changes: ChecklistRun[] = []
  for (const run of runs) {
    const old = known.get(run.id)
    const json = JSON.stringify(run)
    if (old?.json === json) next.set(run.id, old)
    else {
      changes.push(run)
      next.set(run.id, {version:revision + 1, json, run})
    }
  }
  const manifest = await request<Manifest>('', JSON.stringify({revision, ids:runs.map(run => run.id), changes, finishRunId, submission}))
  if (manifest.replayed) return loadDesk()
  if (seenRevision > manifest.revision) throw new DeskConflict()
  seenRevision = manifest.revision
  known = next
  return {outstanding:manifest.outstanding, revision:manifest.revision, runs, teamsNotice:manifest.teamsNotice}
}
