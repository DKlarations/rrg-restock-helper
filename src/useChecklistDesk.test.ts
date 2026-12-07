// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DeskConflict, loadDesk, saveDesk } from './lib/checklistStorage'
import { DEFAULT_SETTINGS } from './lib/restock'
import type { ChecklistResult, ChecklistRun } from './lib/checklistTypes'
import useChecklistDesk from './useChecklistDesk'

vi.mock('./lib/checklistStorage', () => ({
  DeskConflict: class extends Error {}, loadDesk:vi.fn(), saveDesk:vi.fn(),
}))

const found: ChecklistResult = {status:'found',count:2,note:''}
const missing: ChecklistResult = {status:'miss',count:0,note:''}
let shared: {revision:number; runs:ChecklistRun[]}
function write(revision: number, runs: ChecklistRun[]) {
  if (revision !== shared.revision) throw new DeskConflict()
  shared = {revision:revision+1,runs:structuredClone(runs)}
  return structuredClone(shared)
}
function otherDevice(updates: Partial<ChecklistRun>) {
  write(shared.revision, [{...shared.runs[0],...updates}])
}
beforeEach(() => {
  vi.resetAllMocks()
  shared = {revision:1,runs:[{id:'run',kind:'regular',printedAt:'2026-12-03T15:00:00Z',parts:1,
    rows:['Azul','Catan'].map(item => ({id:item,key:item,item,categoryLabel:'Board Games',categories:['Board Games'],
      currentStock:8,qtyToPull:2,qtySold:2,firstSeen:1,isMiscOrSingle:false,section:'regular',age:0,
      unchecked:false,detail:'',note:'',part:1})), handoffNotes:[], results:{},note:'',closed:false,
    consumed:false,settings:DEFAULT_SETTINGS,inventoryFileName:'inventory.csv',salesFileNames:['sales.csv'],
    repeatContext:null,repeatErrors:[]}]}
  vi.mocked(loadDesk).mockImplementation(async () => structuredClone(shared))
  vi.mocked(saveDesk).mockImplementation(async (revision,runs) => write(revision,runs))
})
afterEach(cleanup)

async function open() {
  const {result} = renderHook(useChecklistDesk)
  await waitFor(() => expect(result.current.ready).toBe(true))
  return result
}

it('rebases row outcomes without overwriting an item note, another row or the remote handoff', async () => {
  const desk = await open()
  otherDevice({note:'Receiving cart upstairs',results:{Catan:missing,Azul:{status:'',count:null,note:'Check display'}}})
  act(() => desk.current.updateResult('run','Azul',found))
  await waitFor(() => expect(desk.current.saving).toBe(false))
  expect(shared.runs[0].results).toEqual({Azul:{...found,note:'Check display',autoUnchecked:undefined},Catan:missing})
  expect(shared.runs[0].note).toBe('Receiving cart upstairs')
  expect(desk.current.error).toBe('')
})

it('keeps a local same-field draft visible and the remote result intact until explicit discard succeeds', async () => {
  const desk = await open()
  otherDevice({results:{Azul:missing}})
  act(() => desk.current.updateResult('run','Azul',found))
  await waitFor(() => expect(desk.current.conflicted).toBe(true))
  expect(shared.runs[0].results.Azul.status).toBe('miss')
  expect(desk.current.runs[0].results.Azul.status).toBe('found')
  vi.mocked(loadDesk).mockRejectedValueOnce(new Error('Server offline'))
  await act(() => desk.current.retry())
  expect(desk.current.conflicted).toBe(true)
  expect(desk.current.runs[0].results.Azul.status).toBe('found')
  await act(() => desk.current.retry())
  expect(desk.current.conflicted).toBe(false)
  expect(desk.current.runs[0].results.Azul.status).toBe('miss')
  expect(shared.revision).toBe(2)
})

it('flushes queued edits before finishing and refuses to finish while a save fails', async () => {
  const desk = await open()
  act(() => desk.current.updateNote('run','Checked upstairs'))
  vi.mocked(saveDesk).mockRejectedValueOnce(new Error('Server offline'))
  const finish = vi.fn((runs: ChecklistRun[]) => runs.map(run => ({...run,closed:true})))
  let completed = true
  await act(async () => { completed = await desk.current.transact(finish) })
  expect(completed).toBe(false)
  expect(finish).not.toHaveBeenCalled()
  expect(desk.current.runs[0].note).toBe('Checked upstairs')
  expect(shared.runs[0].closed).toBe(false)
  await act(async () => { completed = await desk.current.transact(finish) })
  expect(completed).toBe(true)
  expect(finish.mock.calls[0][0][0].note).toBe('Checked upstairs')
  expect(shared.runs[0]).toMatchObject({note:'Checked upstairs',closed:true})
})

it('recognizes saved keystrokes after a lost response and keeps later edits', async () => {
  const desk = await open()
  vi.mocked(saveDesk).mockImplementationOnce(async (revision,runs) => {
    write(revision,runs)
    throw new Error('Connection closed before the acknowledgement')
  })
  act(() => { desk.current.updateNote('run','A'); desk.current.updateNote('run','AB') })
  await waitFor(() => expect(desk.current.error).toMatch(/Connection closed/))
  expect(shared.runs[0].note).toBe('AB')
  otherDevice({results:{Catan:missing}})
  act(() => desk.current.updateNote('run','ABC'))
  await act(() => desk.current.retry())
  expect(desk.current.error).toBe('')
  expect(desk.current.conflicted).toBe(false)
  expect(desk.current.runs[0].note).toBe('ABC')
  expect(desk.current.runs[0].results.Catan.status).toBe('miss')
  expect(shared.runs[0].note).toBe('ABC')
})

it('flushes local notes then atomically rebases a bulk mark over a competing result', async () => {
  const desk = await open()
  act(() => desk.current.updateResult('run','Azul',{status:'',count:null,note:'Check upstairs'}))
  let raced = false
  vi.mocked(saveDesk).mockImplementation(async (revision, runs) => {
    if (runs[0].lastBulkFound && !raced) {
      raced = true
      otherDevice({results:{...shared.runs[0].results,Catan:missing}})
    }
    return write(revision, runs)
  })
  await act(async () => { expect(await desk.current.markRemainingFound('run',1)).toBe(true) })
  const batch = shared.runs[0].lastBulkFound?.[1]
  expect(batch).toBeTruthy()
  expect(shared.runs[0].results).toEqual({
    Azul:{status:'found',count:2,note:'Check upstairs',bulkFoundId:batch}, Catan:missing,
  })
  const revision = shared.revision
  await act(async () => { expect(await desk.current.markRemainingFound('run',1)).toBe(false) })
  expect(shared.revision).toBe(revision)
})

it('recognizes a committed bulk write and undo after lost replies, including notes added after marking', async () => {
  const desk = await open()
  const loseReply = async (revision: number, runs: ChecklistRun[]) => {
    write(revision, runs)
    throw new Error('Response lost')
  }
  vi.mocked(saveDesk).mockImplementationOnce(loseReply)
  await act(async () => { expect(await desk.current.markRemainingFound('run',1)).toBe(true) })
  expect(shared.revision).toBe(2)
  expect(desk.current.error).toBe('')
  cleanup()
  const reopened = await open()
  act(() => {
    // A human explicitly confirms Azul and only adds a note on Catan.
    reopened.current.updateResult('run','Azul',found)
    reopened.current.updateResult('run','Catan',{...reopened.current.runs[0].results.Catan,note:'New shelf note'})
  })
  await waitFor(() => expect(reopened.current.saving).toBe(false))
  expect(shared.runs[0].results.Azul.bulkFoundId).toBeUndefined()
  expect(shared.runs[0].results.Catan.bulkFoundId).toBeTruthy()
  vi.mocked(saveDesk).mockImplementationOnce(loseReply)
  await act(async () => { expect(await reopened.current.undoBulkFound('run',1)).toBe(true) })
  expect(shared.runs[0].results).toEqual({Azul:found,Catan:{status:'',count:null,note:'New shelf note'}})
  expect(reopened.current.error).toBe('')
  expect(shared.revision).toBe(4)
})

it('never expands a displayed bulk selection or undoes a newer bulk action from another computer', async () => {
  shared.runs[0].results.Catan = missing
  const desk = await open()
  otherDevice({results:{}})
  await act(async () => { expect(await desk.current.markRemainingFound('run',1)).toBe(true) })
  expect(Object.keys(shared.runs[0].results)).toEqual(['Azul'])
  otherDevice({lastBulkFound:{1:'newer'},results:{
    ...shared.runs[0].results,Catan:{...found,bulkFoundId:'newer'},
  }})
  const revision = shared.revision
  await act(async () => { expect(await desk.current.undoBulkFound('run',1)).toBe(false) })
  expect(shared.runs[0].results.Catan.bulkFoundId).toBe('newer')
  expect(shared.revision).toBe(revision)
})
