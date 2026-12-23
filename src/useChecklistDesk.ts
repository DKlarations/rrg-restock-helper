import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DeskConflict, loadDesk, saveDesk } from './lib/checklistStorage'
import {
  canBulkConfirmOut, canBulkFind, markChecklistPullsFound, markChecklistVerifyOut,
  undoChecklistPullsFound, undoChecklistVerifyOut, undoNewestChecklistRun,
} from './lib/checklist'
import type { ChecklistResult, ChecklistRun } from './lib/checklistTypes'

import { emptyOutstanding, previewUpdates, reconcileRun, type ItemChange, type ItemSubmission, type OutstandingState } from './lib/outstanding.mjs'

type Snapshot = Awaited<ReturnType<typeof loadDesk>>
type Edit = (runs: ChecklistRun[]) => ChecklistRun[]
type TransactionOptions = {
  finishRunId?: string
  submission?: ItemSubmission
  alreadyApplied?: (runs: ChecklistRun[]) => boolean
  committedAfterLostReply?: (runs: ChecklistRun[]) => boolean
}
const emptyLedger = emptyOutstanding()
const empty: ChecklistResult = { status: '', count: null, note: '' }
const outcome = (r: ChecklistResult) => JSON.stringify([r.status, r.count, r.autoUnchecked ?? false])

function newBatchId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}

// A disconnected client may lose the reply after the server has committed a
// whole batch of keystrokes. Compare only what that batch changed, so unrelated
// work on another computer does not turn an acknowledged edit into a conflict.
function containsBatch(before: ChecklistRun[], desired: ChecklistRun[], latest: ChecklistRun[]) {
  const remote = new Map(latest.map(run => [run.id, run]))
  return desired.every((run, index) => {
    const prior = before[index]
    if (run === prior) return true
    const current = remote.get(run.id)
    if (!current || !prior || prior.id !== run.id) return false
    if (run.note !== prior.note && current.note !== run.note) return false
    return Object.entries(run.results).every(([rowId, value]) => {
      const first = prior.results[rowId] ?? empty
      const last = current.results[rowId] ?? empty
      if (value === first) return true
      if (outcome(value) !== outcome(first) && outcome(value) !== outcome(last)) return false
      return (['note', 'reason', 'bulkFoundId', 'bulkConfirmedOutId'] as const).every(key =>
        value[key] === first[key] || value[key] === last[key])
    })
  })
}

class EditConflict extends Error {}
function conflict(label: string): never {
  throw new EditConflict('Another computer changed ' + label + '. Review the shared result before entering this change again.')
}

export default function useChecklistDesk() {
  const [snapshotLedger, setOutstanding] = useState<OutstandingState>()
  const outstanding = snapshotLedger ?? emptyLedger
  const [runs, setRuns] = useState<ChecklistRun[]>([])
  const liveRuns = useMemo(() => runs.map(run => run.closed || run.consumed ? run : reconcileRun(outstanding,run)),[runs,outstanding])
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [teamsNotice, setTeamsNotice] = useState<{runId: string; text: string} | null>(null)
  const [conflicted, setConflicted] = useState(false)
  const saved = useRef<Snapshot | null>(null)
  const projected = useRef<ChecklistRun[]>([])
  const edits = useRef<Edit[]>([])
  const uncertain = useRef<{ count: number; before: ChecklistRun[]; desired: ChecklistRun[] } | null>(null)
  const writer = useRef<Promise<void> | null>(null)
  const locked = useRef(false)
  const mounted = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const updateView = useCallback((value: ChecklistRun[]) => {
    projected.current = value
    if (mounted.current) setRuns(value)
  }, [])
  const accept = useCallback((snapshot: Snapshot) => {
    // A slow GET must never replace a later acknowledged write.
    if (saved.current && snapshot.revision < saved.current.revision) return
    saved.current = snapshot
    updateView(edits.current.reduce((value, apply) => apply(value), snapshot.runs))
    if (mounted.current) { setReady(true); setOutstanding(snapshot.outstanding) }
  }, [updateView])
  const showError = useCallback((problem: unknown, keepConflict = false) => {
    if (mounted.current) {
      setError(problem instanceof Error ? problem.message : 'Could not reach the shared checklist.')
      setConflicted(keepConflict || problem instanceof EditConflict)
    }
  }, [])
  const reload = useCallback(async () => {
    if (writer.current || locked.current || edits.current.length) return
    try {
      const next = await loadDesk()
      if (!mounted.current || writer.current || locked.current || edits.current.length) return
      accept(next)
      setError('')
      setConflicted(false)
    } catch (problem) { showError(problem) }
  }, [accept, showError])
  useEffect(() => {
    mounted.current = true
    void reload()
    window.addEventListener('focus', reload)
    function preventLostDrafts(e: BeforeUnloadEvent) {
      if (edits.current.length || locked.current) { e.preventDefault(); e.returnValue = '' }
    }
    window.addEventListener('beforeunload', preventLostDrafts)
    return () => {
      mounted.current = false
      window.removeEventListener('focus', reload)
      window.removeEventListener('beforeunload', preventLostDrafts)
    }
  }, [reload])
  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current)
    if (writer.current) return writer.current
    if (!edits.current.length) return Promise.resolve()
    const write = async () => {
      try {
        let collisions = 0
        while (edits.current.length) {
          const attempt = uncertain.current
          if (attempt) {
            const latest = await loadDesk()
            uncertain.current = null
            if (containsBatch(attempt.before, attempt.desired, latest.runs)) {
              edits.current.splice(0, attempt.count)
              accept(latest)
              continue
            }
            saved.current = latest
          }
          const base = saved.current
          if (!base) throw new Error('The shared checklist is still loading.')
          const batch = edits.current.slice()
          const desired = batch.reduce((history, apply) => apply(history), base.runs)
          let next: Snapshot
          try { next = await saveDesk(base.revision, desired) }
          catch (problem) {
            if (!(problem instanceof DeskConflict)) {
              uncertain.current = {count:batch.length, before:base.runs, desired}
              throw problem
            }
            if (++collisions > 3) throw problem
            saved.current = await loadDesk()
            continue
          }
          edits.current.splice(0, batch.length)
          accept(next)
        }
        if (mounted.current) { setError(''); setConflicted(false) }
      } catch (problem) { showError(problem); throw problem }
      finally { writer.current = null; if (mounted.current) setSaving(false) }
    }
    writer.current = Promise.resolve().then(write)
    return writer.current
  }, [accept, showError])
  const edit = (runId: string, update: (run: ChecklistRun) => ChecklistRun) => {
    if (locked.current || !saved.current || conflicted) return
    const apply: Edit = history => {
      const index = history.findIndex(run => run.id === runId)
      if (index === -1) throw new EditConflict('Another computer deleted this checklist. Discard your unsaved edits to load the shared desk.')
      return history.with(index, update(history[index]))
    }
    try {
      updateView(apply(projected.current))
      edits.current.push(apply)
      setSaving(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => { void flush().catch(() => {}) }, 280)
    } catch (problem) { showError(problem) }
  }
  function updateResult(runId: string, rowId: string, value: ChecklistResult) {
    const run = projected.current.find(item => item.id === runId)
    if (!run || run.closed || run.consumed) return
    const shown = reconcileRun(outstanding,run)
    const handled = shown.rows.find(row => row.id === rowId)?.handled
    const before = shown.results[rowId] ?? empty
    const rowName = run.rows.find(row => row.id === rowId)?.item ?? 'this item'
    // Explicitly choosing the same outcome protects it from a later bulk undo.
    // A change to just the note or reason keeps the bulk result undoable.
    const confirmedAgain = (before.bulkFoundId || before.bulkConfirmedOutId) && before.note === value.note && before.reason === value.reason
    edit(runId, item => {
      if (item.closed || item.consumed) return conflict('this closed checklist')
      const latest = reconcileRun(saved.current?.outstanding ?? outstanding,item)
      if (latest.rows.find(row => row.id === rowId)?.handled !== handled) return conflict(rowName)
      const current = latest.results[rowId] ?? empty
      const result = { ...current, ...(handled ? {handled} : {}) }
      if (outcome(before) !== outcome(value) || confirmedAgain) {
        if (outcome(current) !== outcome(before) && outcome(current) !== outcome(value)) return conflict(rowName)
        Object.assign(result, { status: value.status, count: value.count, autoUnchecked: value.autoUnchecked })
        delete result.bulkFoundId
        delete result.bulkConfirmedOutId
      }
      for (const key of ['note', 'reason'] as const) {
        if (before[key] === value[key]) continue
        if (current[key] !== before[key] && current[key] !== value[key]) return conflict(rowName)
        Object.assign(result, { [key]: value[key] })
      }
      return { ...item, results: { ...item.results, [rowId]: result } }
    })
  }
  function updateNote(id: string, note: string) {
    const before = projected.current.find(item => item.id === id)?.note
    edit(id, item => {
      if (item.closed || (item.note !== before && item.note !== note)) return conflict('the handoff note')
      return { ...item, note }
    })
  }
  async function transact(
    change: (history: ChecklistRun[], state?: OutstandingState) => ChecklistRun[] | null,
    { finishRunId, submission, alreadyApplied, committedAfterLostReply = alreadyApplied }: TransactionOptions = {},
  ) {
    if (locked.current) return false
    locked.current = true
    setWorking(true)
    try {
      await flush()
      for (let retries = 0; ; retries++) {
        const latest = await loadDesk()
        accept(latest)
        if (alreadyApplied?.(latest.runs) || (submission && latest.outstanding?.submissions?.includes(submission.id))) break
        const updated = change(latest.runs, latest.outstanding)
        if (updated === null) return false
        try {
          const next = await saveDesk(latest.revision, updated, finishRunId, submission)
          accept(next)
          if (finishRunId || submission) setTeamsNotice(next.teamsNotice ? {runId:finishRunId ?? '', text:next.teamsNotice} : null)
          break
        } catch (problem) {
          // Only replay actions with an identifiable, idempotent effect. Printing
          // and finishing retain their existing explicit conflict handling.
          if (!committedAfterLostReply && !submission) throw problem
          if (problem instanceof DeskConflict) {
            if (retries < 3) continue
            throw problem
          }
          // A write can commit before its response is lost. Check its effect
          // before reporting failure or letting the user retry.
          const remote = await loadDesk()
          accept(remote)
          if (!committedAfterLostReply?.(remote.runs) && !(submission && remote.outstanding?.submissions?.includes(submission.id))) throw problem
          break
        }
      }
      setError('')
      setConflicted(false)
      return true
    } catch (problem) {
      if (problem instanceof DeskConflict) {
        try { accept(await loadDesk()) } catch { /* Keep the last confirmed revision. */ }
        showError(new Error('Another computer updated the checklist. Review its latest results and try again.'))
      } else showError(problem)
      return false
    } finally {
      locked.current = false
      setWorking(false)
    }
  }
  function submissionFor(changes: ItemChange[], at:string): ItemSubmission {
    return { id:newBatchId(), changes, at, previews:previewUpdates(outstanding,changes,at) }
  }
  function submitItems(changes:ItemChange[], at:string) {
    return transact(history => history, {submission:submissionFor(changes,at)})
  }
  function finishChecklist(id: string, changes?:ItemChange[], at?:string, reviewedResults?:string) {
    return transact((history, state) => {
      const raw = history.find(item => item.id === id)
      const run = raw && state ? reconcileRun(state,raw) : raw
      if (!run || run.closed || run.consumed) return null
      if (changes && reviewedResults !== JSON.stringify(run.results)) {
        throw new Error('Checklist results changed. Go back and review the latest answers.')
      }
      if (!run.rows.length || run.rows.some(row => !run.results[row.id]?.status)) {
        throw new Error('Every line needs a result before finishing this checklist.')
      }
      return history.map(item => item === raw ? {...item, results:run.results, closed:true} : item)
    }, {finishRunId:id, submission:changes && at ? submissionFor(changes,at) : undefined})
  }
  async function undoNewest(confirmed: ChecklistRun) {
    if (conflicted) return false
    const snapshot = JSON.stringify(confirmed)
    return transact(history => {
      if (JSON.stringify(history.at(-1)) !== snapshot) {
        throw new Error('The newest report changed. Review the shared reports before undoing the latest print.')
      }
      return undoNewestChecklistRun(history)
    }, {committedAfterLostReply: history => history.every(run => run.id !== confirmed.id)})
  }
  async function clearReports(confirmed: ChecklistRun[]) {
    if (conflicted || !confirmed.length) return false
    const snapshot = JSON.stringify(confirmed)
    const ids = new Set(confirmed.map(run => run.id))
    return transact(history => {
      if (JSON.stringify(history) !== snapshot) {
        throw new Error('The report queue changed. Review the shared reports before clearing the queue.')
      }
      return []
    }, {committedAfterLostReply: history => history.every(run => !ids.has(run.id))})
  }
  function changeRun(runId: string, change: (run: ChecklistRun) => ChecklistRun, applied: (run: ChecklistRun) => boolean) {
    return transact((history,state) => {
      const raw = history.find(item => item.id === runId)
      if (!raw || raw.closed || raw.consumed) return null
      const run = state ? reconcileRun(state,raw) : raw
      const next = change(run)
      return next === run ? null : history.map(item => item === raw ? {...next,rows:raw.rows} : item)
    }, {alreadyApplied: history => history.some(run => run.id === runId && applied(run))})
  }
  async function markRemainingFound(runId: string, part: number) {
    const run = liveRuns.find(item => item.id === runId)
    if (!run || run.closed || run.consumed || conflicted) return false
    // Honor the scope the worker saw at click time, then reevaluate those IDs
    // on each shared revision so concurrent answers and count drafts win.
    const ids = new Set(run.rows.filter(row => (row.part ?? 1) === part && canBulkFind(row, run.results[row.id])).map(row => row.id))
    if (!ids.size) return false
    const batch = newBatchId()
    return changeRun(runId, latest => markChecklistPullsFound(latest, part, ids, batch),
      latest => latest.lastBulkFound?.[part] === batch || Object.values(latest.results).some(result => result.bulkFoundId === batch))
  }
  async function undoBulkFound(runId: string, part: number) {
    const run = projected.current.find(item => item.id === runId)
    const batch = run?.lastBulkFound?.[part]
    if (!run || run.closed || run.consumed || !batch || conflicted) return false
    return changeRun(runId, latest => undoChecklistPullsFound(latest, part, batch),
      latest => latest.lastBulkFound?.[part] !== batch && !Object.values(latest.results).some(result => result.bulkFoundId === batch))
  }
  async function markRemainingVerifyOut(runId: string) {
    const run = liveRuns.find(item => item.id === runId)
    if (!run || run.closed || run.consumed || conflicted) return false
    const ids = new Set(run.rows.filter(row => canBulkConfirmOut(row, run.results[row.id])).map(row => row.id))
    if (!ids.size) return false
    const batch = newBatchId()
    return changeRun(runId, latest => markChecklistVerifyOut(latest, ids, batch),
      latest => latest.lastBulkConfirmedOut === batch || Object.values(latest.results).some(result => result.bulkConfirmedOutId === batch))
  }
  async function undoBulkVerifyOut(runId: string) {
    const run = projected.current.find(item => item.id === runId)
    const batch = run?.lastBulkConfirmedOut
    if (!run || run.closed || run.consumed || !batch || conflicted) return false
    return changeRun(runId, latest => undoChecklistVerifyOut(latest, batch),
      latest => latest.lastBulkConfirmedOut !== batch && !Object.values(latest.results).some(result => result.bulkConfirmedOutId === batch))
  }
  async function retry() {
    if (conflicted) {
      try {
        const latest = await loadDesk()
        edits.current = []
        uncertain.current = null
        accept(latest)
        setError('')
        setConflicted(false)
      } catch (problem) { showError(problem, true) }
    } else if (edits.current.length) {
      setSaving(true)
      await flush().catch(() => {})
    } else await reload()
  }
  return {
    runs, liveRuns, outstanding, hasLedger:!!snapshotLedger, submitItems, reload, ready, saving, working, error, teamsNotice, conflicted, retry, updateResult, updateNote, transact,
    finishChecklist, undoNewest, clearReports, markRemainingFound, undoBulkFound, markRemainingVerifyOut, undoBulkVerifyOut,
  }
}
