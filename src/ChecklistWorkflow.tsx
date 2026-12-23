import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { flushSync } from 'react-dom'
import { TextStateSwap } from '@rrg/ui-motion'
import ChecklistDesk from './ChecklistDesk'
import OutstandingItems, { FinishReview } from './OutstandingItems'
import { finishProposals, prepareHandoff, type ItemChange, type OutstandingState } from './lib/outstanding.mjs'
import ChecklistPaper from './ChecklistPaper'
import useChecklistDesk from './useChecklistDesk'
import { buildChecklistRun, formatChecklistTimestamp, startChecklistRun } from './lib/checklist'
import type { ChecklistRun } from './lib/checklistTypes'
import type { BaseReport, DisplayReport, ReportSettings } from './lib/restock'
import type { RepeatReportContext } from './RepeatRestockPanel'

export type ChecklistControls = { print: () => void; focusEntry: () => void; openItems: () => void }
type Props = {
  ref: Ref<ChecklistControls>
  report: DisplayReport | null
  source: BaseReport | null
  settings: ReportSettings
  repeatContext: RepeatReportContext | null
  previewDate: string
  onOutstandingCount: (count:number) => void
  onPaperRows: (rows:number) => void
  onPrepare: () => void
  onIssued: (source: BaseReport | null) => void
}
function showPanel(element: HTMLElement | null) {
  requestAnimationFrame(() => { element?.scrollIntoView?.({block:'start'}); element?.focus({preventScroll:true}) })
}
const pendingLines = (run: ChecklistRun) => run.rows.filter(row => !run.results[row.id]?.status).length

export default function ChecklistWorkflow({ref, report, source, settings, repeatContext, previewDate, onPaperRows, onOutstandingCount, onIssued, onPrepare}: Props) {
  const desk = useChecklistDesk()
  const [showItems,setShowItems] = useState(window.location.hash === '#outstanding-items')
  const itemsRef = useRef<HTMLDivElement>(null)
  const linkedItems = useRef(showItems)
  useEffect(() => {
    if (!linkedItems.current || !desk.ready) return
    linkedItems.current = false
    if (window.location.hash === '#outstanding-items') showPanel(itemsRef.current)
  },[desk.ready])
  const [focusItem,setFocusItem] = useState<{id:string, found:boolean}>()
  const [review,setReview] = useState<{id:string, proposals:ItemChange[], results:string}>()
  useEffect(() => {
    if (desk.ready) onOutstandingCount(desk.outstanding.items.filter(item => item.quantity > 0).length)
  },[desk.ready,desk.outstanding,onOutstandingCount])
  function openItems(id?:string,found=false) {
    setShowItems(true)
    setFocusItem(id ? {id,found} : undefined)
    if (!id) showPanel(itemsRef.current)
  }
  function requestFinish(id:string) {
    const run = desk.liveRuns.find(current => current.id === id)
    if (!run) return
    const proposals = finishProposals(desk.outstanding,run)
    if (proposals.length) setReview({id,proposals,results:JSON.stringify(run.results)})
    else void desk.finishChecklist(id)
  }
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
  const preview = useMemo(() => {
    if (issued || !report) return issued ?? null
    const prepared = prepareHandoff(desk.outstanding,desk.runs)
    return buildChecklistRun(report,settings,repeatContext,prepared.history,'preview',previewDate,
      desk.hasLedger ? prepared.state.items : undefined)
  },[issued,report,settings,repeatContext,desk.runs,desk.outstanding,desk.hasLedger,previewDate])
  const openRuns = desk.liveRuns.filter(run => !run.closed && !run.consumed)
  const activeGate = openRuns.length > 0 && gate?.report === report && gate?.settings === settings ? gate : null
  const emptyAfterDelete = !!emptyNotice && !desk.runs.length
  useEffect(() => {
    if (!emptyNotice) return
    if (desk.runs.length) setEmptyNotice('')
    else deletedNotice.current?.focus()
  }, [emptyNotice, desk.runs.length])
  useEffect(() => { onPaperRows((preview?.rows.length ?? 0) + (preview?.inventoryChecks?.length ?? 0)) }, [preview, onPaperRows])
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
    const saved = await desk.transact((history, state?:OutstandingState) => {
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
      const prepared = state ? prepareHandoff(state,history) : undefined
      const run = buildChecklistRun(report,settings,repeatContext,prepared?.history ?? history,id,new Date().toISOString(),prepared?.state.items)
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
  useImperativeHandle(ref, () => ({print: () => { void createOrReprint() }, focusEntry, openItems}))
  async function finishQueueAction(action: Promise<boolean>, notice: string) {
    const saved = await action
    if (saved) {
      setGate(null)
      setEmptyNotice(notice)
    }
    return saved
  }
  return <>
    <div id="outstanding-items" className="no-print" ref={itemsRef} tabIndex={-1} hidden={!showItems}>
      {desk.teamsNotice?.runId === '' && <p role="status" className="checklist-storage-error">{desk.teamsNotice.text}</p>}
      {desk.ready && <OutstandingItems state={desk.outstanding} settings={settings} busy={desk.working || desk.conflicted}
        error={desk.error} onSubmit={desk.submitItems} focusItem={focusItem} onRefresh={desk.reload}
        onClose={() => { setShowItems(false); setFocusItem(undefined); focusEntry() }} />}
    </div>
    {review && <FinishReview state={desk.outstanding} busy={desk.working} error={desk.error}
      proposals={review.proposals} onBack={() => setReview(undefined)}
      onConfirm={async (changes,at) => {
        const saved = await desk.finishChecklist(review.id,changes,at,review.results)
        if (saved) setReview(undefined)
        return saved
      }} />}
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
      {selectedId && desk.teamsNotice?.runId === selectedId && <div className="checklist-storage-error" role="status"><strong>Teams notification</strong><p>{desk.teamsNotice.text}</p></div>}
      {!desk.ready && !desk.error && <p className="checklist-sync-status" role="status">Loading shared checklists…</p>}
      {desk.ready && <ChecklistDesk runs={desk.liveRuns} rawRuns={desk.runs} outstanding={desk.outstanding.items} onOutstanding={openItems} selectedId={selectedId} onSelect={setSelected}
        nextRegularReady={!!report && !issued && !repeatContext?.handledFileNames.length}
        onNextRegular={() => { if (report && !issued && !repeatContext?.handledFileNames.length) void createOrReprint(); else onPrepare() }}
        onUpdateResult={desk.updateResult} onNote={desk.updateNote} onFinish={requestFinish}
        onMarkRemainingFound={desk.markRemainingFound} onUndoBulkFound={desk.undoBulkFound}
        onMarkRemainingVerifyOut={desk.markRemainingVerifyOut} onUndoBulkVerifyOut={desk.undoBulkVerifyOut}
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
