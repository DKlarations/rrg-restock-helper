import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { flushSync } from 'react-dom'
import { TextStateSwap } from '@rrg/ui-motion'
import ChecklistDesk from './ChecklistDesk'
import ChecklistPaper from './ChecklistPaper'
import useChecklistDesk from './useChecklistDesk'
import { buildChecklistRun, formatChecklistTimestamp, startChecklistRun } from './lib/checklist'
import type { ChecklistRun } from './lib/checklistTypes'
import type { BaseReport, DisplayReport, ReportSettings } from './lib/restock'
import type { RepeatReportContext } from './RepeatRestockPanel'

export type ChecklistControls = { print: () => void; focusEntry: () => void }
type Props = {
  ref: Ref<ChecklistControls>
  report: DisplayReport | null
  source: BaseReport | null
  settings: ReportSettings
  repeatContext: RepeatReportContext | null
  previewDate: string
  onPaperRows: (rows:number) => void
  onPrepare: () => void
  onIssued: (source: BaseReport | null) => void
}
function showPanel(element: HTMLElement | null) {
  requestAnimationFrame(() => { element?.scrollIntoView?.({block:'start'}); element?.focus({preventScroll:true}) })
}
const pendingLines = (run: ChecklistRun) => run.rows.filter(row => !run.results[row.id]?.status).length

export default function ChecklistWorkflow({ref, report, source, settings, repeatContext, previewDate, onPaperRows, onIssued, onPrepare}: Props) {
  const desk = useChecklistDesk()
  const [selected, setSelected] = useState('')
  const [printTarget, setPrintTarget] = useState<ChecklistRun | null>(null)
  const [nativePrintId, setNativePrintId] = useState('')
  const [issuedFrom, setIssuedFrom] = useState<{source: BaseReport, id: string} | null>(null)
  const [emptyNotice, setEmptyNotice] = useState('')
  const deletedNotice = useRef<HTMLParagraphElement>(null)
  const [gate, setGate] = useState<{signature:string, report:DisplayReport, settings:ReportSettings} | null>(null)
  const panelRef = useRef<HTMLElement>(null)
  const openedFromLink = useRef(window.location.hash === '#paper-checklists')
  const gateRef = useRef<HTMLDivElement>(null)
  const printBusy = useRef(false)
  const attempt = useRef<{source:BaseReport, id:string} | null>(null)
  const issued = issuedFrom && issuedFrom.source === source
    ? desk.runs.find(run => run.id === issuedFrom.id) : undefined
  const issuedSource = issued ? source : null
  useEffect(() => { onIssued(issuedSource) }, [issuedSource, onIssued])
  const preview = useMemo(() => issued ?? (report ? buildChecklistRun(report,settings,repeatContext,desk.runs,'preview',previewDate) : null),
    [issued,report,settings,repeatContext,desk.runs,previewDate])
  const openRuns = desk.runs.filter(run => !run.closed && !run.consumed)
  const activeGate = openRuns.length > 0 && gate?.report === report && gate?.settings === settings ? gate : null
  const emptyAfterDelete = !!emptyNotice && !desk.runs.length
  useEffect(() => {
    if (!emptyNotice) return
    if (desk.runs.length) setEmptyNotice('')
    else deletedNotice.current?.focus()
  }, [emptyNotice, desk.runs.length])
  useEffect(() => { onPaperRows(preview?.rows.length ?? 0) }, [preview, onPaperRows])
  useEffect(() => {
    if (openedFromLink.current && (desk.ready || desk.error) && window.location.hash === '#paper-checklists') {
      openedFromLink.current = false
      requestAnimationFrame(() => panelRef.current?.scrollIntoView?.({block:'start'}))
    }
  }, [desk.ready, desk.error])
  const unchecked = openRuns.reduce((sum,run) => sum + pendingLines(run),0)
  const selectedRun = desk.runs.find(run => run.id === selected) ?? desk.runs.at(-1)
  const selectedId = selectedRun?.id ?? ''
  const savedForNativePrint = !report || issued ? selectedRun : undefined
  useLayoutEffect(() => {
    const beforePrint = () => {
      if (!savedForNativePrint || panelRef.current?.closest('[hidden]')) return
      // The browser captures the document as soon as beforeprint returns.
      flushSync(() => setNativePrintId(savedForNativePrint.id))
    }
    const afterPrint = () => setNativePrintId('')
    window.addEventListener('beforeprint', beforePrint)
    window.addEventListener('afterprint', afterPrint)
    return () => {
      window.removeEventListener('beforeprint', beforePrint)
      window.removeEventListener('afterprint', afterPrint)
    }
  }, [savedForNativePrint])
  const savedPrintTarget = printTarget && desk.runs.some(run => run.id === printTarget.id) ? printTarget : null
  const paperToPrint = savedPrintTarget ?? desk.runs.find(run => run.id === nativePrintId)
  function printSaved(run: ChecklistRun) {
    printBusy.current = true
    setPrintTarget(run)
    setSelected(run.id)
  }
  const focusEntry = useCallback(() => {
    requestAnimationFrame(() => {
      const panel = panelRef.current
      if (!panel || panel.closest('[hidden]')) return
      panel.scrollIntoView?.({block:'start'})
      const target = panel.querySelector<HTMLInputElement>('input[type="search"]') ?? panel
      target.focus({preventScroll:true})
    })
  }, [])
  useEffect(() => {
    if (!savedPrintTarget) { printBusy.current = false; return }
    const clear = () => {
      printBusy.current = false
      setPrintTarget(null)
      if (!savedPrintTarget.closed && !savedPrintTarget.consumed) focusEntry()
    }
    window.addEventListener('afterprint', clear)
    const timer = window.setTimeout(() => {
      try { window.print() } finally { printBusy.current = false }
    }, 0)
    return () => { window.clearTimeout(timer); window.removeEventListener('afterprint', clear) }
  }, [savedPrintTarget, focusEntry])
  async function createOrReprint(confirmCarry=false) {
    if (!report || !source || printBusy.current || desk.working) return
    if (issued) { printSaved({...issued}); return }
    if (attempt.current?.source !== source) {
      const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2,'0')).join('')
      attempt.current = { source, id: nonce }
    }
    const id = attempt.current.id
    let printable: ChecklistRun | null = null
    let alreadySaved = false
    const saved = await desk.transact(history => {
      const previous = history.find(run => run.id === id)
      if (previous) { printable = previous; alreadySaved = true; return null }
      const pending = history.filter(run => !run.closed && !run.consumed)
      if (!repeatContext?.handledFileNames.length && pending.length) {
        const signature = JSON.stringify(pending.map(run => [run.id,run.results,run.note]))
        if (!confirmCarry || activeGate?.signature !== signature) {
          setGate({signature,report,settings})
          requestAnimationFrame(() => showPanel(gateRef.current))
          return null
        }
      }
      const run = buildChecklistRun(report,settings,repeatContext,history,id,new Date().toISOString())
      if (!run.rows.length) run.closed = true
      printable = run
      return startChecklistRun(history,run)
    })
    if (printable && (saved || alreadySaved)) {
      setGate(null)
      setIssuedFrom({source, id})
      attempt.current = null
      printSaved(printable)
    } else {
      requestAnimationFrame(() => { if (!gateRef.current) showPanel(panelRef.current) })
    }
  }
  useImperativeHandle(ref, () => ({print: () => { void createOrReprint() }, focusEntry}))
  async function finishQueueAction(action: Promise<boolean>, notice: string) {
    const saved = await action
    if (saved) {
      setGate(null)
      setEmptyNotice(notice)
    }
    return saved
  }
  async function finish(id: string) {
    await desk.transact(history => {
      const run = history.find(item => item.id === id)
      if (!run || run.closed) return null
      if (pendingLines(run)) throw new Error('Every line needs a result before finishing this checklist.')
      return history.map(item => item.id === id ? {...item,closed:true} : item)
    })
  }
  return <>
    <section ref={panelRef} tabIndex={-1} className="checklist-workflow no-print" aria-label="Paper checklist workspace" id="paper-checklists">
      {emptyAfterDelete && <p ref={deletedNotice} tabIndex={-1} role="status">{emptyNotice}</p>}
      {activeGate && <div ref={gateRef} tabIndex={-1} className="checklist-gate" role="region" aria-label="Unfinished checklists">
        <h2>Finish the previous checklist</h2>
        {openRuns.map(run => <p key={run.id}>{run.kind === 'additional' ? 'Additional' : 'Regular'} · {formatChecklistTimestamp(run.printedAt)} · {pendingLines(run)} unchecked</p>)}
        <div className="toolbar-actions">
          <button type="button" className="secondary-button" disabled={desk.working} onClick={() => {setSelected(openRuns[0]?.id ?? selectedId); setGate(null); focusEntry()}}>Finish previous checklist</button>
          <button type="button" className="primary-button" disabled={desk.working || desk.conflicted} onClick={() => void createOrReprint(true)}>{unchecked ? 'Carry ' + unchecked + ' unchecked & print' : 'Close checklist & print'}</button>
        </div>
      </div>}
      {desk.error && <div className="checklist-storage-error" role="status"><strong>Shared checklist</strong><p>{desk.error}</p><button type="button" className="secondary-button" onClick={() => void desk.retry()}>{desk.conflicted?'Discard unsaved edits & load shared results':'Retry shared checklist'}</button></div>}
      {!desk.ready && !desk.error && <p className="checklist-sync-status" role="status">Loading shared checklists…</p>}
      {desk.ready && <ChecklistDesk runs={desk.runs} selectedId={selectedId} onSelect={setSelected}
        nextRegularReady={!!report && !issued && !repeatContext?.handledFileNames.length}
        onNextRegular={() => { if (report && !issued && !repeatContext?.handledFileNames.length) void createOrReprint(); else onPrepare() }}
        onUpdateResult={desk.updateResult} onNote={desk.updateNote} onFinish={finish}
        onMarkRemainingFound={desk.markRemainingFound} onUndoBulkFound={desk.undoBulkFound}
        onUndoNewest={run => finishQueueAction(desk.undoNewest(run), 'Newest report undone. No saved reports.')}
        onClearReports={runs => finishQueueAction(desk.clearReports(runs), 'Report queue cleared. No saved reports.')}
        onReprint={id => {const run=desk.runs.find(item=>item.id===id);if(run)printSaved({...run})}}
        busy={desk.working || desk.conflicted}/>}
      {(desk.saving || desk.working) && <p className="checklist-sync-status" role="status">
        <TextStateSwap>{desk.saving ? 'Saving checklist…' : 'Updating checklist…'}</TextStateSwap>
      </p>}
    </section>
    {preview && <div className="checklist-paper-preview no-print"><ChecklistPaper run={preview}/></div>}
    <div className="checklist-print-only">{paperToPrint ? <ChecklistPaper run={paperToPrint}/> : <p>Use Print Restock List or Reprint in the paper checklist to print a saved sheet.</p>}</div>
  </>
}
