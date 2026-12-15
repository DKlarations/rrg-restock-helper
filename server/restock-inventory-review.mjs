const centralDate = new Intl.DateTimeFormat('en-US', {timeZone:'America/Chicago'})
const resolved = new Set(['found', 'verify-found', 'partial-check', 'partial-out', 'retired'])

function checklistDay(run) {
  const time = Date.parse(run.printedAt)
  return Number.isFinite(time) ? centralDate.format(time) : null
}

function outcomes(run) {
  const misses = new Set()
  const carried = new Set()
  const stops = new Set()
  for (const row of run.rows) {
    const result = run.results[row.id]
    // A find anywhere in the packet, even on a separate Verify Stock line,
    // rules out suggesting that staff zero this product.
    if (result?.count > 0 || resolved.has(result?.status)) stops.add(row.key)
    if (row.section === 'verify' || !(row.qtyToPull > 0)) continue
    if (row.age > 0) carried.add(row.key)
    if (result?.status === 'miss' && !result.autoUnchecked) misses.add(row.key)
  }
  return {misses, carried, stops}
}

// Count distinct Central print dates for each current miss, capped at three.
export async function inventoryMissDays(run, ids, readRun) {
  const counts = new Map()
  const current = ids.indexOf(run.id)
  const today = checklistDay(run)
  if (current < 0 || !today) return counts

  const latest = outcomes(run)
  for (const key of latest.misses) {
    if (!latest.stops.has(key)) counts.set(key, 1)
  }

  // Additional packets can finish out of order. A later find cancels even a
  // first-day miss, but later misses don't count toward this packet's total.
  for (let i = ids.length - 1; counts.size && i > current; i--) {
    const {stops} = outcomes(await readRun(ids[i]))
    for (const key of stops) counts.delete(key)
  }

  // Age links a regular pull to an earlier packet. It also includes skipped
  // checks and multiple prints on one day, so only explicit misses add dates.
  const pending = new Map()
  for (const key of counts.keys()) {
    if (run.kind === 'additional' || latest.carried.has(key)) pending.set(key, new Set([today]))
  }
  for (let i = current - 1; pending.size && i >= 0; i--) {
    const previous = await readRun(ids[i])
    const {misses, carried, stops} = outcomes(previous)
    const day = checklistDay(previous)
    for (const [key, days] of pending) {
      if (stops.has(key)) {
        pending.delete(key)
        continue
      }
      if (day && misses.has(key)) {
        days.add(day)
        counts.set(key, days.size)
      }
      if (days.size >= 3 || (previous.kind === 'regular' && !carried.has(key))) pending.delete(key)
    }
  }
  return counts
}
