import { buildBaseReport, type BaseReport, type CsvInput, type HandledSalesTotal } from './lib/restock'

export type ReportWorkerResult = { ok: true; report: BaseReport } | { ok: false; error: string }

// Same parser, matching and exclusions as the main-thread fallback. Data never leaves this browser.
self.onmessage = (event: MessageEvent<{
  sales: CsvInput[]
  inventory: CsvInput
  handledTotals?: HandledSalesTotal[]
  inventorySalesTotals?: HandledSalesTotal[]
}>) => {
  let result: ReportWorkerResult
  const { sales, inventory, handledTotals, inventorySalesTotals } = event.data
  try { result = { ok: true, report: buildBaseReport(sales, inventory, handledTotals, inventorySalesTotals) } }
  catch (error) { result = { ok: false, error: error instanceof Error ? error.message : 'The reports could not be processed.' } }
  self.postMessage(result)
}
