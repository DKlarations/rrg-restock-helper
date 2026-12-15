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

it('sends the finish action once after all results are saved and keeps a Teams warning separate from a save failure', async () => {
  const desk = await open()
  act(() => desk.current.updateResult('run','Azul',missing))
  await act(async () => { expect(await desk.current.finishChecklist('run')).toBe(false) })
  expect(saveDesk).toHaveBeenCalledTimes(1)
  expect(vi.mocked(saveDesk).mock.calls[0][2]).toBeUndefined()
  expect(shared.runs[0].closed).toBe(false)

  const notice = 'Checklist finished. Verify the Teams workflow.'
  vi.mocked(saveDesk).mockImplementation(async (revision,runs,finishRunId) => ({
    ...write(revision,runs), teamsNotice:finishRunId ? notice : undefined,
  }))
  act(() => desk.current.updateResult('run','Catan',found))
  await act(async () => { expect(await desk.current.finishChecklist('run')).toBe(true) })
  expect(vi.mocked(saveDesk).mock.calls.map(call => call[2])).toEqual([undefined,undefined,'run'])
  expect(shared.runs[0]).toMatchObject({closed:true,results:{Azul:missing,Catan:found}})
  expect(desk.current.error).toBe('')
  expect(desk.current.teamsNotice).toEqual({runId:'run', text:notice})
  await act(async () => { expect(await desk.current.finishChecklist('run')).toBe(false) })
  expect(saveDesk).toHaveBeenCalledTimes(3)
})

it.each(['undo','clear'])('refuses to %s when another computer adds a newer report during confirmation', async action => {
  const desk = await open()
  act(() => desk.current.updateNote('run', 'Wrong report'))
  const confirmed = desk.current.runs[0]
  const additional: ChecklistRun = {...confirmed, id:'additional', kind:'additional', note:'Keep this report'}
  vi.mocked(saveDesk).mockImplementation(async (revision, runs) => {
    if (!runs.length && !shared.runs.some(run => run.id === additional.id)) {
      write(shared.revision, [...shared.runs, additional])
    }
    return write(revision, runs)
  })
  await act(async () => {
    expect(await (action === 'undo' ? desk.current.undoNewest(confirmed) : desk.current.clearReports([confirmed]))).toBe(false)
  })
  expect(shared.runs).toEqual([confirmed, additional])
  expect(desk.current.runs).toEqual([confirmed, additional])
  expect(desk.current.error).toMatch(/changed/)
})

it('requires a fresh confirmation when another computer edits the target during deletion', async () => {
  const desk = await open()
  const confirmed = desk.current.runs[0]
  vi.mocked(saveDesk).mockImplementationOnce(async (revision, runs) => {
    otherDevice({results:{Catan:missing}})
    return write(revision, runs)
  })
  await act(async () => { expect(await desk.current.undoNewest(confirmed)).toBe(false) })
  expect(desk.current.error).toMatch(/report changed/)
  expect(desk.current.runs[0].results.Catan).toEqual(missing)
  expect(shared.revision).toBe(2)
  await act(async () => { expect(await desk.current.undoNewest(desk.current.runs[0])).toBe(true) })
  expect(shared.runs).toEqual([])
})

it.each(['undo','clear'])('recognizes a committed %s after a lost reply and leaves newly created reports intact', async action => {
  const desk = await open()
  const confirmed = desk.current.runs[0]
  const subsequent = {...confirmed, id:'subsequent'}
  vi.mocked(saveDesk).mockImplementationOnce(async (revision, runs) => {
    write(revision, runs)
    write(shared.revision, [subsequent])
    throw new Error('Response lost')
  })
  await act(async () => {
    expect(await (action === 'undo' ? desk.current.undoNewest(confirmed) : desk.current.clearReports([confirmed]))).toBe(true)
  })
  expect(desk.current.runs).toEqual([subsequent])
  expect(desk.current.error).toBe('')
  expect(saveDesk).toHaveBeenCalledTimes(1)
})

it('clears a whole queue only after confirming every report at its current state', async () => {
  shared.runs.push({...shared.runs[0], id:'extra', kind:'additional'})
  const desk = await open()
  const confirmed = desk.current.runs
  write(shared.revision, [{...shared.runs[0], note:'Changed by another worker'}, shared.runs[1]])
  await act(async () => { expect(await desk.current.clearReports(confirmed)).toBe(false) })
  expect(desk.current.runs).toEqual(shared.runs)
  expect(shared.runs).toHaveLength(2)
  await act(async () => { expect(await desk.current.clearReports(desk.current.runs)).toBe(true) })
  expect(shared.runs).toEqual([])
})

it.each(['row', 'handoff'])('keeps an unsaved %s edit visible when another computer deletes the report', async edit => {
  const desk = await open()
  write(shared.revision, [])
  act(() => {
    if (edit === 'row') desk.current.updateResult('run','Azul',found)
    else desk.current.updateNote('run','Check upstairs')
  })
  await waitFor(() => expect(desk.current.conflicted).toBe(true))
  expect(desk.current.error).toMatch(/deleted this checklist/)
  const draft = desk.current.runs[0]
  if (edit === 'row') expect(draft.results.Azul.status).toBe('found')
  else expect(draft.note).toBe('Check upstairs')
  expect(shared).toEqual({revision:2,runs:[]})
  await act(() => desk.current.retry())
  expect(desk.current.runs).toEqual([])
  expect(desk.current.error).toBe('')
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

it('rebases bulk Confirmed out over concurrent results while keeping its original selection and the checklist open', async () => {
  const run = shared.runs[0]
  const verify = { ...run.rows[0], section:'verify' as const }
  run.parts = 2
  run.rows = [verify, { ...verify, id:'Catan', part:2 }, { ...verify, id:'Already answered' }]
  run.results['Already answered'] = { status:'recheck', count:null, note:'' }
  const desk = await open()
  const foundStock: ChecklistResult = {status:'verify-found',count:2,note:'Shelf B'}
  vi.mocked(saveDesk).mockImplementationOnce(async (revision, runs) => {
    otherDevice({results:{Catan:foundStock,Azul:{status:'',count:null,note:'Shelf A'}}})
    return write(revision, runs)
  })
  await act(async () => { expect(await desk.current.markRemainingVerifyOut('run')).toBe(true) })
  const batch = shared.runs[0].lastBulkConfirmedOut
  expect(batch).toBeTruthy()
  expect(shared.runs[0].results).toEqual({
    Azul:{status:'out',count:0,note:'Shelf A',bulkConfirmedOutId:batch}, Catan:foundStock,
  })
  expect(shared.runs[0].closed).toBe(false)
  expect(vi.mocked(saveDesk).mock.calls.map(call => call[2])).toEqual([undefined,undefined])
})

it('recognizes lost bulk Confirmed out and undo replies and preserves a subsequent manual confirmation', async () => {
  const run = shared.runs[0]
  run.parts = 2
  run.rows = run.rows.map((row, index) => ({...row,section:'verify',part:index+1}))
  const desk = await open()
  const loseReply = async (revision: number, runs: ChecklistRun[]) => {
    write(revision, runs)
    throw new Error('Response lost')
  }
  vi.mocked(saveDesk).mockImplementationOnce(loseReply)
  await act(async () => { expect(await desk.current.markRemainingVerifyOut('run')).toBe(true) })
  cleanup()
  const reopened = await open()
  const out: ChecklistResult = {status:'out',count:0,note:''}
  act(() => {
    reopened.current.updateResult('run','Azul',out)
    reopened.current.updateResult('run','Catan',{...reopened.current.runs[0].results.Catan,note:'Moved shelf'})
  })
  await waitFor(() => expect(reopened.current.saving).toBe(false))
  vi.mocked(saveDesk).mockImplementationOnce(loseReply)
  await act(async () => { expect(await reopened.current.undoBulkVerifyOut('run')).toBe(true) })
  expect(shared.runs[0].results).toEqual({Azul:out,Catan:{status:'',count:null,note:'Moved shelf'}})
  expect(shared.runs[0].lastBulkConfirmedOut).toBeUndefined()
  expect(reopened.current.error).toBe('')
  expect(shared.revision).toBe(4)
})
