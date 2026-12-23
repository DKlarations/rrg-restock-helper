import { describe, expect, it } from 'vitest'
import { restockTeamsPayload } from './restock-teams-card.mjs'

const finishedAt = '2026-07-02T04:59:00Z'

function snapshot(lines) {
  const rows = []
  const results = {}
  for (const [index, { status, count = null, autoUnchecked, ...fields }] of lines.entries()) {
    const id = 'line-' + index
    rows.push({
      id, key: 'azul', item: 'Azul', categoryLabel: 'Board Games', section: 'regular',
      qtyToPull: 5, qtySold: 30, currentStock: 75, part: 1, ...fields,
    })
    if (status !== undefined) results[id] = { status, count, note: 'Internal note', autoUnchecked }
  }
  return { rows, results, printedAt: '2026-06-30T12:00:00Z' }
}

describe('restock Teams card', () => {
  it('uses the Central finish date and reports one grouped total per product and category across parts', () => {
    const run = snapshot([
      { status: 'miss', count: 0 },
      { key: 'wingspan', item: 'Wingspan', status: 'partial-out', count: 2 },
      { section: 'follow', status: 'partial-out', count: 4, part: 2, categoryLabel: 'BOARD GAMES', item: 'AZUL' },
      { key: 'paint', item: 'White paint', categoryLabel: 'Paint', status: 'miss', qtyToPull: 3 },
      { section: 'verify', status: 'out', qtyToPull: 2, part: 2 },
      { categoryLabel: 'Accessories', status: 'miss', qtyToPull: 1 },
    ])
    const payload = restockTeamsPayload(run, finishedAt)
    expect(payload).toMatchObject({
      type: 'message',
      attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { type: 'AdaptiveCard', version: '1.2' } }],
    })
    const { body } = payload.attachments[0].content
    expect(body[0]).toMatchObject({ text: 'Inventory Not Found - 07/01/2026', weight: 'Bolder' })
    expect(body[1].text).toBe('Confirmed shortages')
    expect(body.slice(2).map(block => block.inlines[0])).toEqual([
      { type: 'TextRun', text: 'Board Games', weight: 'Bolder' },
      'Azul - 8 missing', 'Wingspan - 3 missing · Partial find',
      { type: 'TextRun', text: 'Paint', weight: 'Bolder' }, 'White paint - 3 missing',
      { type: 'TextRun', text: 'Accessories', weight: 'Bolder' }, 'Azul - 1 missing',
    ])
    expect(JSON.stringify(payload)).not.toContain('Internal note')
  })

  it('shows reviews first, then day-labelled rechecks and confirmed shortages without day labels', () => {
    const run = snapshot([
      { key: 'wingspan', item: 'Wingspan', status: 'partial-out', count: 2 },
      { status: 'miss', section: 'follow', qtyToPull: 1, currentStock: 8 },
      { status: 'miss', part: 2, categoryLabel: 'Accessories', item: 'AZUL', qtyToPull: 2, currentStock: 8 },
      { key: 'paint', item: 'White paint', categoryLabel: 'Paint', status: 'miss', qtyToPull: 4 },
      { key: 'catan', item: 'Catan', status: 'miss', qtyToPull: 1 },
      { key: 'sleeves', item: 'Sleeves', categoryLabel: 'Accessories', status: 'miss', qtyToPull: 2 },
      { key: 'catan', item: 'Catan', section: 'verify', status: 'out', qtyToPull: 3 },
    ])
    const payload = restockTeamsPayload(run, finishedAt, new Map([['azul',4], ['paint',5], ['catan',2], ['sleeves',1]]))
    const { body } = payload.attachments[0].content
    expect(body[0].text).toBe('Inventory Not Found - 07/01/2026')
    expect(body[1]).toMatchObject({ text: 'Action needed · Not found on 4 or more days', color: 'Attention', weight: 'Bolder' })
    expect(body[2].text).toContain('If no copies remain and Grindless shows a positive count, set it to 0.')
    expect(body.slice(3).map(block => block.text ?? block.inlines[0])).toEqual([
      { type: 'TextRun', text: 'Board Games', weight: 'Bolder' }, 'Azul - 3 missing · Listed stock 8',
      { type: 'TextRun', text: 'Paint', weight: 'Bolder' }, 'White paint - 4 missing · Listed stock 75',
      'Check again · Not found on 1–3 days',
      { type: 'TextRun', text: 'Board Games', weight: 'Bolder' }, 'Catan - 1 missing · Day 2',
      { type: 'TextRun', text: 'Accessories', weight: 'Bolder' }, 'Sleeves - 2 missing · Day 1',
      'Confirmed shortages',
      { type: 'TextRun', text: 'Board Games', weight: 'Bolder' },
      'Wingspan - 3 missing · Partial find', 'Catan - 3 missing · Confirmed out',
    ])
    expect(JSON.stringify(payload)).not.toContain('Internal note')
  })

  it('keeps the third distinct miss in Check again and labels the combined quantity Day 3', () => {
    const run = snapshot([{status:'miss', qtyToPull:1}, {status:'miss', part:2, qtyToPull:2}])
    const { body } = restockTeamsPayload(run, finishedAt, new Map([['azul',3]])).attachments[0].content
    expect(body).toHaveLength(4)
    expect(body[1]).toMatchObject({text:'Check again · Not found on 1–3 days', color:'Accent', separator:false})
    expect(body[3].inlines).toEqual(['Azul - 3 missing · Day 3'])
  })

  it('preserves zero and negative stock and flags absent or conflicting balances without empty sections', () => {
    const run = snapshot([
      { status: 'miss', currentStock: 0 },
      { key: 'b', item: 'B', status: 'miss', currentStock: -2 },
      { key: 'c', item: '**C**\nDeluxe', status: 'miss', currentStock: null },
      { key: 'd', item: 'D', status: 'miss', currentStock: 4 },
      { key: 'd', item: 'D', status: 'miss', currentStock: 5, part: 2 },
    ])
    const payload = restockTeamsPayload(run, finishedAt, new Map([['azul',4], ['b',4], ['c',4], ['d',4]]))
    const { body } = payload.attachments[0].content
    expect(body.slice(4).map(line => line.inlines[0])).toEqual([
      'Azul - 5 missing · Listed stock 0', 'B - 5 missing · Listed stock -2',
      '**C** Deluxe - 5 missing · Listed stock unknown', 'D - 10 missing · Listed stock unknown',
    ])
    expect(restockTeamsPayload(run, finishedAt, new Map([['other',4]]))).toEqual(restockTeamsPayload(run, finishedAt))
  })

  it('keeps confirmed misses separate from unchecked, unresolved, zero-pull, and found outcomes', () => {
    const run = snapshot([
      {}, { status: '' }, { status: 'skip' }, { status: 'found', count: 5 },
      { status: 'partial-check', count: 3 }, { status: 'retired' },
      { status: 'partial-out', count: null }, { status: 'partial-out', count: 5 },
      { status: 'recheck', section: 'verify' }, { status: 'verify-found', section: 'verify', count: 3 },
      { status: 'out', section: 'verify', qtyToPull: 0 }, { status: 'miss', autoUnchecked: true },
    ])
    expect(restockTeamsPayload(run, finishedAt)).toBeNull()
    expect(restockTeamsPayload(run, finishedAt, new Map([['azul',4]]))).toBeNull()
    expect(restockTeamsPayload(snapshot([]), finishedAt)).toBeNull()
  })

  it('keeps inventory text with formatting and links literal on a single line', () => {
    const run = snapshot([{ status: 'miss', categoryLabel: '**Games**', item: '[Product](https://example.org)\n*Series*' }])
    const { body } = restockTeamsPayload(run, finishedAt).attachments[0].content
    expect(body[2]).toMatchObject({ type: 'RichTextBlock', inlines: [{ type: 'TextRun', text: '**Games**' }] })
    expect(body[3]).toMatchObject({ type: 'RichTextBlock', inlines: ['[Product](https://example.org) *Series* - 5 missing'] })
  })

  it('measures the complete serialized UTF-8 message and flags oversize before submission', () => {
    const name = '界'.repeat(10000)
    const short = snapshot([{ status: 'miss', item: 'A'.repeat(name.length) }])
    expect(restockTeamsPayload(short, finishedAt)).toBeTruthy()
    const large = snapshot([{ status: 'miss', item: name }])
    expect(() => restockTeamsPayload(large, finishedAt)).toThrow(expect.objectContaining({ code: 'RESTOCK_TEAMS_CARD_TOO_LARGE' }))
    const exact = snapshot([{ status: 'miss', item: 'A' }])
    exact.rows[0].item += 'A'.repeat(28 * 1024 - Buffer.byteLength(JSON.stringify(restockTeamsPayload(exact, finishedAt))))
    expect(restockTeamsPayload(exact, finishedAt)).toBeTruthy()
    expect(() => restockTeamsPayload(exact, finishedAt, new Map([['azul',4]]))).toThrow(expect.objectContaining({ code: 'RESTOCK_TEAMS_CARD_TOO_LARGE' }))
  })
})
