import { useCallback, useEffect, useRef, useState } from 'react'
import { DeskConflict, loadDesk, saveDesk } from './lib/checklistStorage'
import type { ChecklistResult, ChecklistRun } from './lib/checklistTypes'

type Snapshot = Awaited<ReturnType<typeof loadDesk>>
type Edit = (runs: ChecklistRun[]) => ChecklistRun[]
const empty: ChecklistResult = { status: '', count: null, note: '' }
const outcome = (r: ChecklistResult) => JSON.stringify([r.status, r.count, r.autoUnchecked ?? false])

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
      return (['note', 'reason'] as const).every(key =>
        value[key] === first[key] || value[key] === last[key])
    })
  })
}

class EditConflict extends Error {}
function conflict(label: string): never {
  throw new EditConflict('Another computer changed ' + label + '. Review the shared result before entering this change again.')
}

export default function useChecklistDesk() {
  const [runs, setRuns] = useState<ChecklistRun[]>([])
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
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
    if (mounted.current) setReady(true)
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
  const edit = (apply: Edit) => {
    if (locked.current || !saved.current || conflicted) return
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
    if (!run || run.closed) return
    const before = run.results[rowId] ?? empty
    const rowName = run.rows.find(row => row.id === rowId)?.item ?? 'this item'
    edit(history => history.map(item => {
      if (item.id !== runId) return item
      if (item.closed) return conflict('this closed checklist')
      const current = item.results[rowId] ?? empty
      const result = { ...current }
      if (outcome(before) !== outcome(value)) {
        if (outcome(current) !== outcome(before) && outcome(current) !== outcome(value)) return conflict(rowName)
        Object.assign(result, { status: value.status, count: value.count, autoUnchecked: value.autoUnchecked })
      }
      for (const key of ['note', 'reason'] as const) {
        if (before[key] === value[key]) continue
        if (current[key] !== before[key] && current[key] !== value[key]) return conflict(rowName)
        Object.assign(result, { [key]: value[key] })
      }
      return { ...item, results: { ...item.results, [rowId]: result } }
    }))
  }
  function updateNote(id: string, note: string) {
    const before = projected.current.find(item => item.id === id)?.note
    edit(history => history.map(item => {
      if (item.id !== id) return item
      if (item.closed || (item.note !== before && item.note !== note)) return conflict('the handoff note')
      return { ...item, note }
    }))
  }
  async function transact(change: (history: ChecklistRun[]) => ChecklistRun[] | null) {
    if (locked.current) return false
    locked.current = true
    setWorking(true)
    try {
      await flush()
      const latest = await loadDesk()
      accept(latest)
      const updated = change(latest.runs)
      if (updated === null) return false
      const next = await saveDesk(latest.revision, updated)
      accept(next)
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
  return { runs, ready, saving, working, error, conflicted, retry, updateResult, updateNote, transact }
}
