import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Accordion, AnimatedCheckbox, SlidingTabs, TextStateSwap } from '@rrg/ui-motion'
import MotionDetails from './MotionDetails'
import HardRestockPanel from './HardRestockPanel'
import ChecklistWorkflow, { type ChecklistControls } from './ChecklistWorkflow'
import RepeatRestockPanel, { type HandledRun, type RepeatReportContext } from './RepeatRestockPanel'
import {
  AlertTriangle,
  ArrowDown,
  ChevronDown,
  FileSpreadsheet,
  FileUp,
  Info,
  Printer,
  RotateCcw,
  Settings2,
  Trash2,
  X,
} from 'lucide-react'
import './App.css'
import type { ReportWorkerResult } from './report.worker'
import {
  applyReportSettings,
  buildBaseReport,
  DEFAULT_SETTINGS,
  formatQuantity,
  type BaseReport,
  type CsvInput,
  type HandledSalesTotal,
  type ReportSettings,
} from './lib/restock'

type LoadedFile = CsvInput & {
  id: string
  size: number
}

const STORAGE_KEY = 'rrg-restock-helper-settings-v8'
const PREVIOUS_STORAGE_KEY = 'rrg-restock-helper-settings-v7'
const LEGACY_DEFAULT_IGNORE_TEXT = [
  'Soda',
  'Food',
  'ad hoc*',
  'D&A',
  'Event',
  'Events',
  'Rental',
  'Tickets',
].join('\n')
const ROW_DENSITIES: ReportSettings['rowDensity'][] = [
  'microcompact',
  'subcompact',
  'compact',
  'standard',
  'roomy',
]
const ROW_DENSITY_LABELS: Record<ReportSettings['rowDensity'], string> = {
  microcompact: 'Micro-Compact',
  subcompact: 'Subcompact',
  compact: 'Compact',
  standard: 'Standard',
  roomy: 'Roomy',
}

function loadSettings(): ReportSettings {
  try {
    const currentStored = localStorage.getItem(STORAGE_KEY)
    const previousStored = localStorage.getItem(PREVIOUS_STORAGE_KEY)
    const stored = currentStored ?? previousStored
    if (!stored) return DEFAULT_SETTINGS

    const saved = JSON.parse(stored) as Partial<ReportSettings>
    const isMigratingPreviousDefaults = currentStored == null && previousStored != null
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      printVerifyStock: true,
      splitReport: false,
      printFontSize:
        isMigratingPreviousDefaults && saved.printFontSize === 10
          ? DEFAULT_SETTINGS.printFontSize
          : saved.printFontSize ?? DEFAULT_SETTINGS.printFontSize,
      rowDensity:
        isMigratingPreviousDefaults && saved.rowDensity === 'standard'
          ? DEFAULT_SETTINGS.rowDensity
          : saved.rowDensity ?? DEFAULT_SETTINGS.rowDensity,
      ignoreText:
        saved.ignoreText == null || saved.ignoreText === LEGACY_DEFAULT_IGNORE_TEXT
          ? DEFAULT_SETTINGS.ignoreText
          : saved.ignoreText,
    }
  } catch {
    return DEFAULT_SETTINGS
  }
}

async function readFile(file: File): Promise<LoadedFile> {
  return {
    id: `${file.name}-${file.size}-${file.lastModified}`,
    name: file.name,
    size: file.size,
    text: await file.text(),
  }
}

function FileDropZone({
  title,
  description,
  multiple,
  files,
  reading,
  step,
  footer,
  uploadButtonRef,
  emptyStatus = 'No reports selected.',
  disabled = false,
  onFiles,
  onRemove,
}: {
  title: string
  description: string
  multiple: boolean
  files: LoadedFile[]
  reading: number
  step?: number
  footer?: ReactNode
  uploadButtonRef?: RefObject<HTMLButtonElement | null>
  emptyStatus?: string
  disabled?: boolean
  onFiles: (files: File[]) => void
  onRemove: (id: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const ownDropZoneRef = useRef<HTMLButtonElement>(null)
  const dropZoneRef = uploadButtonRef ?? ownDropZoneRef
  const [isDragging, setIsDragging] = useState(false)

  const acceptFiles = useCallback(
    (fileList: FileList | null) => {
      if (!fileList || disabled) return
      onFiles([...fileList].filter((file) => file.name.toLowerCase().endsWith('.csv')))
    },
    [onFiles, disabled],
  )

  return (
    <section className="upload-column" aria-busy={reading > 0}>
      <div className="upload-heading">
        <span className="step-number">{step ?? (multiple ? '1' : '2')}</span>
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </div>

      <button
        ref={dropZoneRef}
        type="button"
        disabled={disabled}
        className={`drop-zone ${isDragging ? 'is-dragging' : ''} ${files.length ? 'has-files' : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragEnter={(event) => {
          event.preventDefault()
          setIsDragging(true)
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(event) => {
          event.preventDefault()
          setIsDragging(false)
          acceptFiles(event.dataTransfer.files)
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          multiple={multiple}
          disabled={disabled}
          onChange={(event) => {
            acceptFiles(event.target.files)
            event.currentTarget.value = ''
          }}
        />
        <FileUp size={28} aria-hidden="true" />
        <strong>Drop {multiple ? 'sales reports' : 'an inventory report'} here</strong>
        <span>or click to browse</span>
      </button>

      <p className="file-status" role="status"><TextStateSwap>{reading ? `Reading ${reading} ${reading === 1 ? 'file' : 'files'}…` : files.length ? `${files.length} ${files.length === 1 ? 'report' : 'reports'} ready.` : emptyStatus}</TextStateSwap></p>
      <div className="file-list">
        {files.map((file) => (
          <div className="file-pill" key={file.id}>
            <FileSpreadsheet size={17} aria-hidden="true" />
            <span title={file.name}>{file.name}</span>
            <small>{Math.max(1, Math.round(file.size / 1024))} KB</small>
            <button type="button" aria-label={`Remove ${file.name}`} onClick={(event) => {
              const row = event.currentTarget.closest('.file-pill')
              const next = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector('button')
              onRemove(file.id)
              requestAnimationFrame(() => (next?.isConnected ? next : dropZoneRef.current)?.focus({ preventScroll: true }))
            }}>
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
      {footer}
    </section>
  )
}

function App() {
  const [mode, setMode] = useState<'soft' | 'hard'>('soft')
  const [hardOpened, setHardOpened] = useState(false)
  const [salesFiles, setSalesFiles] = useState<LoadedFile[]>([])
  const [inventoryFiles, setInventoryFiles] = useState<LoadedFile[]>([])
  const [baseReport, setBaseReport] = useState<BaseReport | null>(null)
  const [settings, setSettings] = useState<ReportSettings>(loadSettings)
  const [error, setError] = useState('')
  const [inventoryError, setInventoryError] = useState('')
  const [isProcessing, setIsProcessing] = useState(false)
  const [readingSales, setReadingSales] = useState(0)
  const [readingInventory, setReadingInventory] = useState(false)
  const [repeatEnabled, setRepeatEnabled] = useState(false)
  const [handledFiles, setHandledFiles] = useState<LoadedFile[]>([])
  const [handledHistory, setHandledHistory] = useState<HandledRun[]>([])
  const salesAtInventoryByFile = useRef(new Map<string, HandledSalesTotal[]>())
  const [readingHandled, setReadingHandled] = useState(0)
  const [repeatStatus, setRepeatStatus] = useState('')
  const [repeatContext, setRepeatContext] = useState<RepeatReportContext | null>(null)
  const [processingTarget, setProcessingTarget] = useState<'current' | 'move' | 'handled'>('current')
  const processingTargetRef = useRef<'current' | 'move' | 'handled'>('current')
  const autoImportAttempt = useRef<{ files: LoadedFile[]; inventory: LoadedFile } | null>(null)
  const handledEpoch = useRef(0)
  const repeatToggleRef = useRef<HTMLInputElement>(null)
  const salesUploadRef = useRef<HTMLButtonElement>(null)
  const intakeEpoch = useRef(0)
  const inventoryRequest = useRef(0)
  const processingRequest = useRef(0)
  const processingWorker = useRef<Worker | null>(null)
  const processingInFlight = useRef(false)
  const [previewDate] = useState(() => new Date().toISOString())
  const checklist = useRef<ChecklistControls>(null)
  const [outstandingCount, setOutstandingCount] = useState<number | null>(null)
  const [issued, setIssued] = useState<BaseReport | null>(null)
  const [paperRows, setPaperRows] = useState(0)
  const [preparingRestock, setPreparingRestock] = useState(false)
  const isReading = readingSales > 0 || readingInventory || (repeatEnabled && readingHandled > 0)
  const cancelProcessing = useCallback(() => {
    if (processingInFlight.current && processingTargetRef.current === 'handled') autoImportAttempt.current = null
    processingRequest.current++
    processingWorker.current?.terminate()
    processingWorker.current = null
    processingInFlight.current = false
    setIsProcessing(false)
  }, [])

  useEffect(() => () => {
    processingRequest.current++
    processingWorker.current?.terminate()
    processingWorker.current = null
    processingInFlight.current = false
  }, [])

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  }, [settings])

  const report = useMemo(
    () => (baseReport ? applyReportSettings(baseReport, settings) : null),
    [baseReport, settings],
  )

  const totalPrintableRows = Math.max(paperRows, (report?.restockItemCount ?? 0) + (report?.verifyItems.length ?? 0))
  const maximumNumericSplit = Math.max(2, Math.min(5, totalPrintableRows || 2))
  const splitCountOptions = Array.from(
    { length: maximumNumericSplit - 1 },
    (_, index) => index + 2,
  )
  const splitCountValue = settings.splitCount === 'max'
    ? 'max'
    : String(Math.max(2, Math.min(settings.splitCount, maximumNumericSplit)))

  const addSalesFiles = useCallback(async (files: File[]) => {
    if (!files.length) return
    const epoch = intakeEpoch.current
    cancelProcessing()
    setReadingSales((count) => count + files.length)
    setError('')
    try {
      const loaded = await Promise.all(files.map(readFile))
      if (epoch !== intakeEpoch.current) return
      setSalesFiles((current) => {
        const ids = new Set(current.map((file) => file.id))
        return [...current, ...loaded.filter((file) => !ids.has(file.id))]
      })
      setBaseReport(null)
    } catch {
      if (epoch === intakeEpoch.current) setError('A sales report could not be read. Choose the file again.')
    } finally {
      if (epoch === intakeEpoch.current) setReadingSales((count) => count - files.length)
    }
  }, [cancelProcessing])

  const addInventoryFile = useCallback(async (files: File[]) => {
    const file = files.at(-1)
    if (!file) return
    const request = ++inventoryRequest.current
    cancelProcessing()
    setReadingInventory(true)
    setError('')
    setInventoryError('')
    try {
      const loaded = await readFile(file)
      if (request !== inventoryRequest.current) return
      setInventoryFiles([loaded])
      setBaseReport(null)
    } catch {
      if (request === inventoryRequest.current) {
        const message = 'The inventory report could not be read. Choose the file again.'
        setError(message)
        setInventoryError(message)
      }
    } finally {
      if (request === inventoryRequest.current) setReadingInventory(false)
    }
  }, [cancelProcessing])

  const addHandledFiles = useCallback(async (files: File[]) => {
    if (!files.length) return
    const epoch = handledEpoch.current
    cancelProcessing()
    setReadingHandled((count) => count + files.length)
    setBaseReport(null)
    setError('')
    setRepeatStatus('')
    try {
      const loaded = await Promise.all(files.map(readFile))
      if (epoch !== handledEpoch.current) return
      setHandledFiles((current) => {
        const ids = new Set(current.map((file) => file.id))
        return [...current, ...loaded.filter((file) => {
          if (ids.has(file.id)) return false
          ids.add(file.id)
          return true
        })]
      })
    } catch {
      if (epoch === handledEpoch.current) setError('An already-handled sales report could not be read. Choose the file again.')
    } finally {
      if (epoch === handledEpoch.current) setReadingHandled((count) => count - files.length)
    }
  }, [cancelProcessing])

  const saveHandledRun = (files: LoadedFile[], result: BaseReport, source: 'move' | 'upload') => {
    if (!result.repeat) return
    const comparison = result.repeat
    const retainedItems = comparison.comparisons.filter((row) => row.error).length
    const fileNames = files.map((file) => file.name)
    setHandledHistory((history) => [...history, {
      number: history.length + 1,
      source,
      markedAt: new Date().toISOString(),
      fileNames,
      sourceFileNames: retainedItems > 0 || comparison.nextHandledTotals.some((total) => total.excluded)
        ? [...new Set([...(history.at(-1)?.sourceFileNames ?? []), ...fileNames])]
        : fileNames,
      latestTotals: comparison.latestTotals,
      totals: comparison.nextHandledTotals,
      retainedItems,
      errors: comparison.comparisons.filter((row) => row.error),
    }])
    setRepeatStatus(`${source === 'move' ? 'Moved' : 'Added'} ${files.length} ${files.length === 1 ? 'report' : 'reports'} to already handled.`)
    setBaseReport(null)
    setRepeatContext(null)
  }

  const processFiles = (target: 'current' | 'move' | 'handled' = 'current') => {
    const inputs = target === 'handled' ? handledFiles : salesFiles
    if (!inputs.length || !inventoryFiles.length || processingInFlight.current || isReading || (target !== 'current' && !repeatEnabled)) return
    if (target !== 'handled' && repeatEnabled && handledFiles.length > 0) return
    if (target === 'current') setPreparingRestock(false)
    const handled = handledHistory.at(-1)
    const handledTotals = repeatEnabled ? handled?.totals ?? [] : undefined
    const inventory = inventoryFiles[0]
    const inventorySalesTotals = repeatEnabled && handled ? salesAtInventoryByFile.current.get(inventory.id) : undefined
    const request = ++processingRequest.current
    processingInFlight.current = true
    processingTargetRef.current = target
    setIsProcessing(true)
    setProcessingTarget(target)
    setError('')
    setRepeatStatus('')
    const finish = (result: ReportWorkerResult) => {
      if (request !== processingRequest.current || !processingInFlight.current) return
      processingWorker.current?.terminate()
      processingWorker.current = null
      processingInFlight.current = false
      if (result.ok) {
        if (result.report.repeat && !salesAtInventoryByFile.current.has(inventory.id)) {
          // Opening stock predates the sales period. A fresh export during the period
          // already reflects the current sales report paired with it.
          if (!handled) salesAtInventoryByFile.current.set(inventory.id, [])
          else if (target !== 'handled') salesAtInventoryByFile.current.set(inventory.id, result.report.repeat.latestTotals)
        }
        if (target === 'handled') {
          saveHandledRun(inputs, result.report, 'upload')
          setHandledFiles([])
        } else if (target === 'move') {
          saveHandledRun(inputs, result.report, 'move')
          setSalesFiles([])
          requestAnimationFrame(() => salesUploadRef.current?.focus({ preventScroll: true }))
        } else {
          setBaseReport(result.report)
          setRepeatContext(repeatEnabled ? {
            runNumber: handledHistory.length + 1,
            generatedAt: new Date().toISOString(),
            handledFileNames: handled?.sourceFileNames ?? [],
          } : null)
        }
      }
      else {
        setBaseReport(null)
        setRepeatContext(null)
        setError(result.error)
      }
      setIsProcessing(false)
    }
    // Retain the existing local parser as a fallback for browsers that block workers.
    let fallbackScheduled = false
    const runFallback = () => {
      if (fallbackScheduled) return
      fallbackScheduled = true
      window.setTimeout(() => {
        if (request !== processingRequest.current) return
        try { finish({ ok: true, report: buildBaseReport(inputs, inventory, handledTotals, inventorySalesTotals) }) }
        catch (error) { finish({ ok: false, error: error instanceof Error ? error.message : 'The reports could not be processed.' }) }
      }, 25)
    }
    if (typeof Worker === 'undefined') { runFallback(); return }
    try {
      const worker = new Worker(new URL('./report.worker.ts', import.meta.url), { type: 'module' })
      processingWorker.current = worker
      worker.onmessage = (event: MessageEvent<ReportWorkerResult>) => finish(event.data)
      worker.onerror = (event) => {
        event.preventDefault()
        if (request !== processingRequest.current) return
        worker.terminate()
        processingWorker.current = null
        runFallback()
      }
      worker.postMessage({ sales: inputs, inventory, ...(repeatEnabled ? { handledTotals, inventorySalesTotals } : {}) })
    } catch {
      processingWorker.current?.terminate()
      processingWorker.current = null
      runFallback()
    }
  }

  // A Step 3 upload is already handled by definition. Import once its files and
  // inventory are ready; a failed attempt waits for replacement/removal instead
  // of retrying forever. Cancelled work is eligible to resume with newer inputs.
  useEffect(() => {
    if (!repeatEnabled || !handledFiles.length || !inventoryFiles.length || isReading || isProcessing || processingInFlight.current) return
    if (autoImportAttempt.current?.files === handledFiles && autoImportAttempt.current.inventory === inventoryFiles[0]) return
    autoImportAttempt.current = { files: handledFiles, inventory: inventoryFiles[0] }
    processFiles('handled')
  })

  const reset = () => {
    intakeEpoch.current++
    handledEpoch.current++
    inventoryRequest.current++
    cancelProcessing()
    setReadingSales(0)
    setReadingInventory(false)
    setSalesFiles([])
    setInventoryFiles([])
    setBaseReport(null)
    setError('')
    setInventoryError('')
    setRepeatEnabled(false)
    setHandledFiles([])
    setHandledHistory([])
    salesAtInventoryByFile.current.clear()
    setReadingHandled(0)
    setRepeatStatus('')
    setRepeatContext(null)
    autoImportAttempt.current = null
  }

  const toggleRepeat = (enabled: boolean) => {
    cancelProcessing()
    if (!enabled) {
      handledEpoch.current++
      setReadingHandled(0)
    }
    setRepeatEnabled(enabled)
    setBaseReport(null)
    setRepeatContext(null)
    setError('')
    setRepeatStatus('')
  }

  const removeInventoryFile = () => {
    inventoryRequest.current++
    cancelProcessing()
    setReadingInventory(false)
    setInventoryFiles([])
    setBaseReport(null)
    setInventoryError('')
  }

  const openMode = (next: 'soft' | 'hard') => {
    if (next === 'hard') setHardOpened(true)
    setMode(next)
  }

  const updateSetting = <K extends keyof ReportSettings>(key: K, value: ReportSettings[K]) => {
    setSettings((current) => ({ ...current, [key]: value }))
  }

  return (
    <div className="app-shell">
      <header className="site-header">
        <img src="/rrg-header-logo.png" alt="Red Raccoon Games" />
        <div className="title-lockup">
          <h1>The Restockulator</h1>
          <span className="version-badge">v0.2.0</span>
        </div>
        <img src="/rrg-header-logo.png" alt="" aria-hidden="true" />
      </header>

      <main>
        <div className="restock-navigation no-print">
          <SlidingTabs className="mode-switcher no-print" value={mode} role="tablist" aria-label="Restock mode"
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const next = event.key === 'Home' ? 'soft' : event.key === 'End' ? 'hard' : mode === 'soft' ? 'hard' : 'soft'
              openMode(next)
              document.getElementById(`${next}-tab`)?.focus()
            }}>
            {(['soft', 'hard'] as const).map((value) => (
              <button type="button" role="tab" id={`${value}-tab`} key={value}
                data-motion-tab={value} className={`mode-button${mode === value ? ' active' : ''}`}
                aria-selected={mode === value} aria-controls={`${value}-panel`} tabIndex={mode === value ? 0 : -1}
                onClick={() => openMode(value)}>
                <strong>{value === 'soft' ? 'SOFT' : 'HARD'}</strong>
              </button>
            ))}
          </SlidingTabs>
          <a className="mode-button inventory-link" href="/inventory" target="_blank" rel="noopener" title="Open inventory in a new tab"><strong>INVENTORY</strong></a>
        </div>

        <div id="soft-panel" className="mode-panel" role="tabpanel" aria-labelledby="soft-tab" hidden={mode !== 'soft'}>
        <section className="workspace-panel no-print">
          <div className="panel-title-row">
            <div>
              <p className="eyebrow">UPLOAD REPORTS</p>
              <h2>Choose the files to compare</h2>
              <div className="soft-shortcuts">
                <a className="checklist-shortcut" href="#paper-checklists" onClick={() => checklist.current?.focusEntry()}>Open Checklist Confirmation</a>
                <a className="checklist-shortcut" href="#outstanding-items" onClick={() => checklist.current?.openItems()}>
                  Outstanding Items{outstandingCount !== null && ' (' + outstandingCount + ')'}
                </a>
              </div>
            </div>
            {(salesFiles.length > 0 || inventoryFiles.length > 0 || isReading || handledHistory.length > 0 || handledFiles.length > 0) && (
              <button type="button" className="icon-button text-button" onClick={reset}>
                <Trash2 size={17} /> Clear all
              </button>
            )}
          </div>

          {preparingRestock && <p className="checklist-intake-hint" role="status">Use the sales and inventory files for the next regular restock. Remove earlier sales files and turn off subtraction before processing.</p>}
          <div className="upload-grid">
            <FileDropZone
              title="Sales reports"
              description="One or more EmailProductSales CSV files"
              multiple
              files={salesFiles}
              reading={readingSales}
              uploadButtonRef={salesUploadRef}
              footer={repeatEnabled && <button type="button" className="secondary-button repeat-move-button"
                disabled={!salesFiles.length || !inventoryFiles.length || isProcessing || isReading || handledFiles.length > 0}
                onClick={() => processFiles('move')}>
                <ArrowDown size={17} aria-hidden="true" />
                <TextStateSwap reserve={['Moving…', 'Move to already handled']}>{isProcessing && processingTarget === 'move' ? 'Moving…' : 'Move to already handled'}</TextStateSwap>
              </button>}
              onFiles={addSalesFiles}
              onRemove={(id) => {
                cancelProcessing()
                setSalesFiles((files) => files.filter((file) => file.id !== id))
                setBaseReport(null)
              }}
            />
            <FileDropZone
              title="Current inventory"
              description={repeatEnabled
                ? 'Start with inventory from before the first sales. Pair a fresh inventory export with sales through the same time.'
                : 'One InventoryReport CSV file'}
              multiple={false}
              files={inventoryFiles}
              reading={readingInventory ? 1 : 0}
              onFiles={addInventoryFile}
              onRemove={removeInventoryFile}
            />
          </div>

          <div className="repeat-option">
            <label className="toggle-setting">
              <AnimatedCheckbox ref={repeatToggleRef} wrapperClassName="motion-toggle"
                aria-label="Subtract already-handled sales" aria-controls="repeat-restock-controls"
                checked={repeatEnabled} onChange={(event) => toggleRepeat(event.target.checked)} />
              <span><strong>Subtract already-handled sales</strong></span>
            </label>
            <Accordion id="repeat-restock-controls" open={repeatEnabled} triggerRef={repeatToggleRef}>
              <RepeatRestockPanel history={handledHistory} report={baseReport}
                status={isProcessing && processingTarget === 'handled' ? 'Adding handled reports…'
                  : handledFiles.length > 0 && !inventoryFiles.length ? 'Waiting for inventory.' : repeatStatus}
                handledUpload={<FileDropZone title="Already-handled sales" step={3}
                  description="Files from one previously handled run" multiple files={handledFiles}
                  emptyStatus={handledHistory.length ? '' : 'No handled reports.'}
                  disabled={isProcessing || isReading}
                  reading={readingHandled} onFiles={addHandledFiles} onRemove={(id) => {
                    cancelProcessing()
                    setHandledFiles((files) => files.filter((file) => file.id !== id))
                    setBaseReport(null)
                    setError('')
                    setRepeatStatus('')
                  }} />}
              />
            </Accordion>
          </div>

          {error && (
            <div className="message error-message" role="alert">
              <AlertTriangle size={18} />
              <TextStateSwap>{error}</TextStateSwap>
            </div>
          )}

          <div className="process-row">
            {repeatEnabled && handledFiles.length > 0 && <p>
              {error ? 'Remove or replace the unreadable handled reports.'
                : inventoryFiles.length ? 'Reading already-handled reports…' : 'Waiting for inventory.'}
            </p>}
            <button
              type="button"
              className="primary-button"
              disabled={!salesFiles.length || !inventoryFiles.length || isProcessing || isReading || (repeatEnabled && handledFiles.length > 0)}
              onClick={() => processFiles()}
            >
              <TextStateSwap reserve={['Processing…', 'Process Reports']}>
                {isProcessing ? 'Processing…' : 'Process Reports'}
              </TextStateSwap>
            </button>
          </div>
        </section>

        {report && (
          <>
            <section className="results-toolbar no-print">
              <div>
                <p className="eyebrow">
                  <TextStateSwap reserve={['PROCESSING…', 'REPORT READY']}>
                    {isProcessing ? 'PROCESSING…' : 'REPORT READY'}
                  </TextStateSwap>
                </p>
                <h2>{report.restockItemCount} items ready to restock</h2>
                <p>{formatQuantity(report.totalUnitsToPull)} total units to pull</p>
              </div>
              <div className="toolbar-actions">
                <button type="button" className="secondary-button" disabled={isProcessing || isReading} onClick={() => processFiles()}>
                  <RotateCcw size={17} /> Reprocess
                </button>
                <button type="button" className="primary-button" disabled={isProcessing || isReading} onClick={() => checklist.current?.print()}>
                  <Printer size={18} /> {issued && issued === baseReport ? 'Reprint Restock List' : 'Print Restock List'}
                </button>
              </div>
            </section>

            <section className="stats-grid no-print" aria-label="Processing summary">
              <div><strong>{report.restockItemCount}</strong><span>Restock items</span></div>
              <div><strong>{report.verifyItems.length}</strong><span>Verify stock</span></div>
              <div><strong>{report.hiddenMiscAndSingles}</strong><span>Misc. / Singles hidden</span></div>
              <div><strong>{report.ignoredItems}</strong><span>Ignored by rule</span></div>
            </section>

            {(report.warnings.length > 0 || report.ignoredReportRows > 0 || report.negativeInventoryProducts.length > 0) && (
              <section className="message info-message processing-notices no-print" aria-label="Inventory review">
                {(report.warnings.length > 0 || report.ignoredReportRows > 0) && (
                  <div className="processing-notice">
                    <Info size={19} aria-hidden="true" />
                    <div>
                      {report.warnings.map((warning) => <p key={warning}>{warning}</p>)}
                      {report.ignoredReportRows > 0 && <p>{report.ignoredReportRows} footer or incomplete rows were ignored.</p>}
                      {report.duplicateInventoryProductNames.length > 0 && (
                        <MotionDetails className="inventory-details duplicate-details" summary={
                          <>
                            View duplicate product names
                            <ChevronDown size={15} className="summary-chevron" aria-hidden="true" />
                          </>
                        }>
                          <pre>{report.duplicateInventoryProductNames.join('\n')}</pre>
                        </MotionDetails>
                      )}
                    </div>
                  </div>
                )}
                {report.negativeInventoryProducts.length > 0 && (
                  <div className="processing-notice">
                    <Info size={19} aria-hidden="true" />
                    <div>
                      <p>{report.negativeInventoryProducts.length} {report.negativeInventoryProducts.length === 1 ? 'product has a negative inventory balance.' : 'products have negative inventory balances.'}</p>
                      <MotionDetails className="inventory-details negative-inventory-details" summary={
                        <>
                          View negative inventory items
                          <ChevronDown size={15} className="summary-chevron" aria-hidden="true" />
                        </>
                      }>
                        <div className="inventory-diagnostic-list" tabIndex={0} role="region" aria-label="Negative inventory items">
                          <table>
                            <thead><tr><th scope="col">Product</th><th scope="col">Current Stock</th></tr></thead>
                            <tbody>
                              {report.negativeInventoryProducts.map((product) => (
                                <tr key={product.key}><td>{product.item}</td><td>{formatQuantity(product.currentStock)}</td></tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </MotionDetails>
                    </div>
                  </div>
                )}
              </section>
            )}

          </>
        )}
        <div hidden={!report}>
          <MotionDetails className="settings-panel no-print" summary={
            <>
              <span><Settings2 size={19} /> Report &amp; Print Settings</span>
              <ChevronDown size={19} className="summary-chevron" aria-hidden="true" />
            </>
          }>
            <div className="settings-content">
              <label className="toggle-setting">
                <AnimatedCheckbox
                  wrapperClassName="motion-toggle"
                  checked={settings.showCategoryHeadings}
                  onChange={(event) => updateSetting('showCategoryHeadings', event.target.checked)}
                />
                <span><strong>Print Category Headings</strong><small>Group the report with its inventory path.</small></span>
              </label>
              <label className="toggle-setting">
                <AnimatedCheckbox
                  wrapperClassName="motion-toggle"
                  checked={settings.includeMiscAndSingles}
                  onChange={(event) => updateSetting('includeMiscAndSingles', event.target.checked)}
                />
                <span><strong>Include card singles</strong><small>Show products inside any Singles category.</small></span>
              </label>
              <label className="field-setting">
                <span><strong>Print text size</strong><small>{settings.printFontSize} pt</small></span>
                <input
                  type="range"
                  min="6"
                  max="14"
                  step="1"
                  value={settings.printFontSize}
                  onChange={(event) => updateSetting('printFontSize', Number(event.target.value))}
                />
              </label>
              <label className="field-setting">
                <span><strong>Row spacing</strong><small>{ROW_DENSITY_LABELS[settings.rowDensity]}</small></span>
                <input
                  type="range"
                  min="0"
                  max={ROW_DENSITIES.length - 1}
                  step="1"
                  value={ROW_DENSITIES.indexOf(settings.rowDensity)}
                  onChange={(event) =>
                    updateSetting('rowDensity', ROW_DENSITIES[Number(event.target.value)] ?? 'standard')
                  }
                />
              </label>
              <div className="split-setting">
                <label className="toggle-setting split-toggle-control">
                  <AnimatedCheckbox
                    wrapperClassName="motion-toggle"
                    checked={settings.splitReport}
                    onChange={(event) => updateSetting('splitReport', event.target.checked)}
                  />
                  <span>
                    <strong>Split restock list</strong>
                    <small>
                      {settings.splitCount === 'max'
                        ? 'Automatic · about 25 work units per part'
                        : 'Balanced by workload'}
                    </small>
                  </span>
                </label>
                <select
                  aria-label="Divide restock list into"
                  value={splitCountValue}
                  disabled={!settings.splitReport}
                  onChange={(event) =>
                    updateSetting(
                      'splitCount',
                      event.target.value === 'max' ? 'max' : Number(event.target.value),
                    )
                  }
                >
                  {splitCountOptions.map((count) => (
                    <option value={count} key={count}>{count}</option>
                  ))}
                  <option value="max">MAX25</option>
                </select>
              </div>
              <label className="ignore-setting">
                <span>
                  <strong>Ignore list</strong>
                  <small>
                    One item or category per line.
                    <br />
                    End a name with * to ignore every matching prefix.
                  </small>
                </span>
                <textarea
                  rows={6}
                  value={settings.ignoreText}
                  onChange={(event) => updateSetting('ignoreText', event.target.value)}
                  placeholder={'Soda\nSnacks\nTickets\nEvent name prefix*'}
                />
              </label>
            </div>
          </MotionDetails>
        </div>
        <ChecklistWorkflow ref={checklist} report={report} source={baseReport} settings={settings} repeatContext={repeatContext}
          onPrepare={() => { setPreparingRestock(true); salesUploadRef.current?.focus(); salesUploadRef.current?.scrollIntoView?.({block:'center'}) }}
          previewDate={previewDate} onPaperRows={setPaperRows} onOutstandingCount={setOutstandingCount}
          onIssued={setIssued}/>
        </div>

        <div id="hard-panel" className="mode-panel" role="tabpanel" aria-labelledby="hard-tab" hidden={mode !== 'hard'}>
          {hardOpened && (
            <HardRestockPanel
              inventory={inventoryFiles[0] ?? null}
              busy={readingInventory}
              active={mode === 'hard'}
              inventoryError={inventoryError}
              inventoryControl={
                <FileDropZone title="Current inventory" description="One InventoryReport CSV file. Shared with Soft."
                  multiple={false} step={1} files={inventoryFiles} reading={readingInventory ? 1 : 0}
                  onFiles={addInventoryFile} onRemove={removeInventoryFile} />
              }
            />
          )}
        </div>

      </main>

      <footer className="site-footer no-print">
        <span>Updated: 12.22.2026</span>
        <span>As always, let me know if you have any issues or ideas with this -Derek</span>
      </footer>
    </div>
  )
}

export default App
