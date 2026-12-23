import { actionNeededDays } from '../src/lib/outstanding.mjs'

const completionDate = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit',
})
const quantity = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 2 })
const messageLimit = 28 * 1024

function confirmedMissing(row, result) {
  if (!result || result.autoUnchecked || !(row.qtyToPull > 0)) return 0
  if (row.section === 'verify') return result.status === 'out' ? row.qtyToPull : 0
  if (result.status === 'miss') return row.qtyToPull
  if (result.status === 'partial-out' && result.count > 0 && result.count < row.qtyToPull) {
    return row.qtyToPull - result.count
  }
  return 0
}

function appendGroups(body, groups, review = false) {
  // Adaptive Card TextRun values, including their string shorthand, are literal text.
  for (const { label, items } of groups.values()) {
    body.push({ type: 'RichTextBlock', inlines: [{ type: 'TextRun', text: label, weight: 'Bolder' }] })
    for (const { name, units, stock, days, status } of items.values()) {
      let line = name + ' - ' + quantity.format(units) + ' missing'
      if (review) line += ' · Listed stock ' + (stock == null ? 'unknown' : quantity.format(stock))
      else if (days) line += ' · Day ' + days
      else if (status === 'partial-out') line += ' · Partial find'
      else if (status === 'out') line += ' · Confirmed out'
      body.push({ type: 'RichTextBlock', spacing: 'none', inlines: [line] })
    }
  }
}

export function restockTeamsPayload(run, finishedAt, missDays = new Map()) {
  return buildCard(run, finishedAt, missDays, actionNeededDays)
}

// A pre-ledger workflow receipt can be registered only against the exact
// original card, including both the old section labels and day-three grouping.
export function legacyRestockTeamsPayload(run, finishedAt, missDays) {
  return buildCard(run, finishedAt, missDays, 3)
}

function buildCard(run, finishedAt, missDays, threshold) {
  const reviews = new Map()
  const rechecks = new Map()
  const shortages = new Map()
  const reviewCategories = new Map()
  for (const row of run.rows) {
    const result = run.results[row.id]
    const missing = confirmedMissing(row, result)
    if (!missing) continue
    const days = result.status === 'miss' ? missDays.get(row.key) : undefined
    const review = days >= threshold
    const groups = review ? reviews : days ? rechecks : shortages
    const label = row.categoryLabel.replace(/\s+/g, ' ').trim() || 'Uncategorized'
    // One action per product even if separate parts list it under different headings.
    const categoryKey = (review ? reviewCategories.get(row.key) : undefined) ?? label.normalize('NFKC').toLowerCase()
    if (review) reviewCategories.set(row.key, categoryKey)
    if (!groups.has(categoryKey)) groups.set(categoryKey, { label, items: new Map() })
    const { items } = groups.get(categoryKey)
    const item = items.get(row.key)
    if (item) {
      item.units += missing
      if (item.stock !== row.currentStock) item.stock = null
      if (item.status !== result.status) item.status = null
    } else {
      items.set(row.key, { name: row.item.replace(/\s+/g, ' ').trim(), units: missing,
        stock: row.currentStock, days, status: result.status })
    }
  }
  if (!reviews.size && !rechecks.size && !shortages.size) return null

  const title = 'Inventory Not Found - ' + completionDate.format(new Date(finishedAt))
  const body = [{ type: 'TextBlock', text: title, weight: 'Bolder', size: 'Medium', wrap: true }]
  if (reviews.size) {
    body.push(
      { type: 'TextBlock', text: 'Action needed · Not found on ' + threshold + ' or more days', color: 'Attention', weight: 'Bolder', wrap: true },
      { type: 'TextBlock', text: 'Check the sales floor and backstock. If no copies remain and Grindless shows a positive count, set it to 0.', wrap: true },
    )
    appendGroups(body, reviews, true)
  }
  if (rechecks.size) {
    body.push({ type: 'TextBlock', text: 'Check again · Not found on 1–' + (threshold - 1) + ' days', color: 'Accent',
      separator: reviews.size > 0, weight: 'Bolder', wrap: true })
    appendGroups(body, rechecks)
  }
  if (shortages.size) {
    body.push({ type: 'TextBlock', text: 'Confirmed shortages', separator: reviews.size + rechecks.size > 0,
      weight: 'Bolder', wrap: true })
    appendGroups(body, shortages)
  }
  const payload = {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null,
      content: { type: 'AdaptiveCard', version: '1.2', body },
    }],
  }
  if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > messageLimit) {
    const error = new RangeError('The complete missing-item list exceeds the 28 KB limit for one Teams post.')
    error.code = 'RESTOCK_TEAMS_CARD_TOO_LARGE'
    throw error
  }
  return payload
}
