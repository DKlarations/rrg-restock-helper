// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChecklistRun } from './checklistTypes'

beforeEach(() => {
  vi.resetModules()
  window.localStorage.clear()
  window.history.replaceState({}, '', '/')
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('loads the regular shared desk without browser storage and drops an obsolete desk key from the URL', async () => {
  const previousKey = 'ab'.repeat(32)
  window.history.replaceState({}, '', '/?view=soft#desk=' + previousKey)
  const blocked = () => { throw new Error('Site storage blocked') }
  const readKey = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
  const writeKey = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
  const manifest = {revision:1, entries:[{id:'morning',version:1}]}
  const json = (value: unknown) => new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}})
  const network = vi.fn().mockResolvedValueOnce(json(manifest)).mockResolvedValueOnce(json({id:'morning'}))
  vi.stubGlobal('fetch',network)
  const {loadDesk} = await import('./checklistStorage')
  expect(await loadDesk()).toEqual({revision:1,runs:[{id:'morning'}]})
  expect(window.location.hash).toBe('')
  expect(window.location.search).toBe('?view=soft')
  expect(readKey).not.toHaveBeenCalled()
  expect(writeKey).not.toHaveBeenCalled()
  for (const [path,options] of network.mock.calls) {
    expect(path).not.toContain(previousKey)
    expect(new Headers(options.headers).has('Authorization')).toBe(false)
  }
})

it('preserves current page anchors and skips packet reads when another load sees the same version', async () => {
  window.history.replaceState({}, '', '/#paper-checklists')
  const manifest = {revision:1, entries:[{id:'morning',version:1}]}
  const json = (value: unknown) => new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}})
  const network = vi.fn().mockResolvedValueOnce(json(manifest))
    .mockResolvedValueOnce(json({id:'morning'})).mockResolvedValueOnce(json(manifest))
  vi.stubGlobal('fetch',network)
  const {loadDesk} = await import('./checklistStorage')
  const first = await loadDesk()
  expect(await loadDesk()).toEqual(first)
  expect(window.location.hash).toBe('#paper-checklists')
  expect(network.mock.calls.map(([url]) => url)).toEqual(['/api/checklists','/api/checklists?run=morning&version=1','/api/checklists'])
})

it('sends only changed packets and surfaces a conflicting save without overwriting another computer’s changes', async () => {
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}})
  const network = vi.fn().mockResolvedValueOnce(json({revision:1,entries:[{id:'old',version:1}]}))
    .mockResolvedValueOnce(json({id:'old'})).mockResolvedValueOnce(json({},409))
  vi.stubGlobal('fetch',network)
  const {loadDesk,saveDesk,DeskConflict} = await import('./checklistStorage')
  const desk = await loadDesk()
  const newRun = {id:'new'} as ChecklistRun
  await expect(saveDesk(1,[newRun,...desk.runs])).rejects.toBeInstanceOf(DeskConflict)
  expect(JSON.parse(network.mock.calls[2][1].body)).toEqual({revision:1,ids:['new','old'],changes:[newRun]})
  const headers = new Headers(network.mock.calls[2][1].headers)
  expect(headers.get('Content-Type')).toBe('application/json')
  expect(headers.has('Authorization')).toBe(false)
  expect(network).toHaveBeenCalledTimes(3)
})

it('sends the explicit finish action and reads a Teams advisory alongside the saved revision', async () => {
  const run = {id:'morning', closed:false} as ChecklistRun
  const teamsNotice = 'Checklist finished. Check the Restock workflow.'
  const json = (value: unknown) => new Response(JSON.stringify(value), {headers:{'Content-Type':'application/json'}})
  const network = vi.fn()
    .mockResolvedValueOnce(json({revision:1, entries:[{id:run.id, version:1}]}))
    .mockResolvedValueOnce(json(run))
    .mockResolvedValueOnce(json({revision:2, entries:[{id:run.id, version:2}], teamsNotice}))
  vi.stubGlobal('fetch', network)
  const {loadDesk, saveDesk} = await import('./checklistStorage')
  const desk = await loadDesk()
  const closed = {...desk.runs[0], closed:true}
  const saved = await saveDesk(desk.revision, [closed], closed.id)
  expect(JSON.parse(network.mock.calls[2][1].body)).toEqual({revision:1, ids:[closed.id], changes:[closed], finishRunId:closed.id})
  expect(saved).toEqual({revision:2, runs:[closed], teamsNotice})
})
