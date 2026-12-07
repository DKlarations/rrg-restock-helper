import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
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
  onHasChecklists: (exists:boolean) => void
  onIssued: (source: BaseReport) => void
}
function showPanel(element: HTMLElement | null) {
  requestAnimationFrame(() => { element?.scrollIntoView?.({block:'start'}); element?.focus({preventScroll:true}) })
}
const pendingLines = (run: ChecklistRun) => run.rows.filter(row => !run.results[row.id]?.status).length

export default function ChecklistWorkflow({ref, report, source, settings, repeatContext, previewDate, onPaperRows, onIssued, onPrepare, onHasChecklists}: Props) {
  const desk = useChecklistDesk()
  const [selected, setSelected] = useState('')
  const [printTarget, setPrintTarget] = useState<ChecklistRun | null>(null)
  const [nativePrintTarget, setNativePrintTarget] = useState<ChecklistRun | null>(null)
  const [gate, setGate] = useState<{signature:string, report:DisplayReport, settings:ReportSettings} | null>(null)
  const panelRef = useRef<HTMLElement>(null)
  const openedFromLink = useRef(window.location.hash === '#paper-checklists')
  const gateRef = useRef<HTMLDivElement>(null)
  const printBusy = useRef(false)
  const attempt = useRef<{source:BaseReport, id:string} | null>(null)
  const request = attempt.current
  const issued = source && request?.source === source
    ? desk.runs.find(run => run.id === request.id) : undefined
  const preview = useMemo(() => issued ?? (report ? buildChecklistRun(report,settings,repeatContext,desk.runs,'preview',previewDate) : null),
    [issued,report,settings,repeatContext,desk.runs,previewDate])
  const activeGate = gate?.report === report && gate?.settings === settings ? gate : null
  useEffect(() => { onPaperRows(preview?.rows.length ?? 0) }, [preview, onPaperRows])
  useEffect(() => { onHasChecklists(desk.runs.length > 0) }, [desk.runs.length, onHasChecklists])
  useEffect(() => {
    if (openedFromLink.current && desk.runs.length && window.location.hash === '#paper-checklists') {
      openedFromLink.current = false
      requestAnimationFrame(() => panelRef.current?.scrollIntoView?.({block:'start'}))
    }
  }, [desk.runs.length])
  const openRuns = desk.runs.filter(run => !run.closed && !run.consumed)
  const unchecked = openRuns.reduce((sum,run) => sum + pendingLines(run),0)
  const selectedRun = desk.runs.find(run => run.id === selected) ?? desk.runs.at(-1)
  const selectedId = selectedRun?.id ?? ''
  const savedForNativePrint = !report || issued ? selectedRun : undefined
  useLayoutEffect(() => {
    const beforePrint = () => {
      if (!savedForNativePrint || panelRef.current?.closest('[hidden]')) return
      // The browser captures the document as soon as beforeprint returns.
      flushSync(() => setNativePrintTarget(savedForNativePrint))
    }
    const afterPrint = () => setNativePrintTarget(null)
    window.addEventListener('beforeprint', beforePrint)
    window.addEventListener('afterprint', afterPrint)
    return () => {
      window.removeEventListener('beforeprint', beforePrint)
      window.removeEventListener('afterprint', afterPrint)
    }
  }, [savedForNativePrint])
  const paperToPrint = printTarget ?? nativePrintTarget
  function printSaved(run: ChecklistRun) {
    printBusy.current = true
    setPrintTarget(run)
    setSelected(run.id)
  }
  useEffect(() => {
    if (!printTarget) return
    const clear = () => { printBusy.current = false; setPrintTarget(null) }
    window.addEventListener('afterprint', clear)
    const timer = window.setTimeout(() => {
      try { window.print() } finally { printBusy.current = false }
    }, 0)
    return () => { window.clearTimeout(timer); window.removeEventListener('afterprint', clear) }
  }, [printTarget])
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
      onIssued(source)
      printSaved(printable)
    } else {
      requestAnimationFrame(() => { if (!gateRef.current) showPanel(panelRef.current) })
    }
  }
  function focusEntry() {
    requestAnimationFrame(() => {
      const panel = panelRef.current
      panel?.scrollIntoView?.({block:'start'})
      panel?.querySelector<HTMLInputElement>('input[type="search"]')?.focus({preventScroll:true})
    })
  }
  useImperativeHandle(ref, () => ({print: () => { void createOrReprint() }, focusEntry}))
  async function finish(id: string) {
    await desk.transact(history => {
      const run = history.find(item => item.id === id)
      if (!run || run.closed) return null
      if (pendingLines(run)) throw new Error('Every line needs a result before finishing this checklist.')
      return history.map(item => item.id === id ? {...item,closed:true} : item)
    })
  }
  return <>
    <section ref={panelRef} tabIndex={-1} className="checklist-workflow no-print" aria-label="Paper checklist workspace" id="paper-checklists"
      hidden={!activeGate && !desk.error && !desk.runs.length && !desk.saving && !desk.working}>
      {activeGate && <div ref={gateRef} tabIndex={-1} className="checklist-gate" role="region" aria-label="Unfinished checklists">
        <h2>Finish the previous checklist</h2>
        {openRuns.map(run => <p key={run.id}>{run.kind === 'additional' ? 'Additional' : 'Regular'} · {formatChecklistTimestamp(run.printedAt)} · {pendingLines(run)} unchecked</p>)}
        <div className="toolbar-actions">
          <button type="button" className="secondary-button" disabled={desk.working} onClick={() => {setSelected(openRuns[0]?.id ?? selectedId); setGate(null); focusEntry()}}>Finish previous checklist</button>
          <button type="button" className="primary-button" disabled={desk.working || desk.conflicted} onClick={() => void createOrReprint(true)}>{unchecked ? 'Carry ' + unchecked + ' unchecked & print' : 'Close checklist & print'}</button>
        </div>
      </div>}
      {desk.error && <div className="checklist-storage-error" role="status"><strong>Shared checklist</strong><p>{desk.error}</p><button type="button" className="secondary-button" onClick={() => void desk.retry()}>{desk.conflicted?'Discard unsaved edits & load shared results':'Retry shared checklist'}</button></div>}
      {desk.runs.length>0 && <ChecklistDesk runs={desk.runs} selectedId={selectedId} onSelect={setSelected}
        nextRegularReady={!!report && !issued && !repeatContext?.handledFileNames.length}
        onNextRegular={() => { if (report && !issued && !repeatContext?.handledFileNames.length) void createOrReprint(); else onPrepare() }}
        onUpdateResult={desk.updateResult} onNote={desk.updateNote} onFinish={finish}
        onMarkRemainingFound={desk.markRemainingFound} onUndoBulkFound={desk.undoBulkFound}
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
