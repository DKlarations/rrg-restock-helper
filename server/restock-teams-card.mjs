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

export function restockTeamsPayload(run, finishedAt) {
  const groups = new Map()
  for (const row of run.rows) {
    const missing = confirmedMissing(row, run.results[row.id])
    if (!missing) continue
    const label = row.categoryLabel.replace(/\s+/g, ' ').trim() || 'Uncategorized'
    const categoryKey = label.normalize('NFKC').toLowerCase()
    if (!groups.has(categoryKey)) groups.set(categoryKey, { label, items: new Map() })
    const { items } = groups.get(categoryKey)
    // The printed row already carries the product key normalized by the report builder.
    const item = items.get(row.key)
    if (item) item.units += missing
    else items.set(row.key, { name: row.item.replace(/\s+/g, ' ').trim(), units: missing })
  }
  if (!groups.size) return null

  const title = 'Inventory Not Found - ' + completionDate.format(new Date(finishedAt))
  const body = [
    { type: 'TextBlock', text: title, weight: 'Bolder', size: 'Medium', wrap: true },
    { type: 'TextBlock', text: "These items were not found in today's restock:", wrap: true },
  ]
  // Adaptive Card TextRun values, including their string shorthand, are literal text.
  for (const { label, items } of groups.values()) {
    body.push({ type: 'RichTextBlock', inlines: [{ type: 'TextRun', text: label, weight: 'Bolder' }] })
    for (const { name, units } of items.values()) {
      body.push({ type: 'RichTextBlock', spacing: 'none', inlines: [name + ' - ' + quantity.format(units)] })
    }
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
