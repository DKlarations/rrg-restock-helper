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
    expect(body[1].text).toBe("These items were not found in today's restock:")
    expect(body.slice(2).map(block => block.inlines[0])).toEqual([
      { type: 'TextRun', text: 'Board Games', weight: 'Bolder' },
      'Azul - 8', 'Wingspan - 3',
      { type: 'TextRun', text: 'Paint', weight: 'Bolder' }, 'White paint - 3',
      { type: 'TextRun', text: 'Accessories', weight: 'Bolder' }, 'Azul - 1',
    ])
    expect(JSON.stringify(payload)).not.toContain('Internal note')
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
    expect(restockTeamsPayload(snapshot([]), finishedAt)).toBeNull()
  })

  it('keeps inventory text with formatting and links literal on a single line', () => {
    const run = snapshot([{ status: 'miss', categoryLabel: '**Games**', item: '[Product](https://example.org)\n*Series*' }])
    const { body } = restockTeamsPayload(run, finishedAt).attachments[0].content
    expect(body[2]).toMatchObject({ type: 'RichTextBlock', inlines: [{ type: 'TextRun', text: '**Games**' }] })
    expect(body[3]).toMatchObject({ type: 'RichTextBlock', inlines: ['[Product](https://example.org) *Series* - 5'] })
  })

  it('measures the complete serialized UTF-8 message and flags oversize before submission', () => {
    const name = '界'.repeat(10000)
    const short = snapshot([{ status: 'miss', item: 'A'.repeat(name.length) }])
    expect(restockTeamsPayload(short, finishedAt)).toBeTruthy()
    const large = snapshot([{ status: 'miss', item: name }])
    expect(() => restockTeamsPayload(large, finishedAt)).toThrow(expect.objectContaining({ code: 'RESTOCK_TEAMS_CARD_TOO_LARGE' }))
  })
})
