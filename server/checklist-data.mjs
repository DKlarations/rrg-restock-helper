// Only these projected paper-checklist fields may enter the shared desk.
// Uploaded CSV files and the source report records are never part of its contract.
const text = value => typeof value === 'string'
const bool = value => typeof value === 'boolean'
const number = value => typeof value === 'number' && Number.isFinite(value)
const nullableNumber = value => value === null || number(value)
const natural = value => Number.isSafeInteger(value) && value >= 0
const strings = value => Array.isArray(value) && value.every(text)
const oneOf = (...choices) => value => choices.includes(value)
const optional = test => value => value === undefined || test(value)
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const arrayOf = test => value => Array.isArray(value) && value.every(test)
const shape = fields => value => record(value) &&
  Object.keys(value).every(key => Object.hasOwn(fields, key)) &&
  Object.entries(fields).every(([key, test]) => test(value[key]))

export const validId = value => text(value) && value.length > 0 && value.length <= 200 && !/\p{Cc}/u.test(value)
const row = shape({
  key: text, item: text, categories: strings, categoryLabel: text, currentStock: nullableNumber,
  originalStock: optional(number), qtySold: number, qtyToPull: number, firstSeen: number, isMiscOrSingle: bool,
  issue: optional(oneOf('zero-stock','negative-stock','not-found')), id: text, section: oneOf('regular','follow','verify'),
  age: natural, unchecked: bool, detail: text, note: text, part: optional(natural),
  outstanding: optional(shape({id:text, quantity:number, version:natural})),
})
const settings = shape({
  includeMiscAndSingles: bool, showCategoryHeadings: bool, printVerifyStock: optional(bool), splitReport: bool,
  splitCount: value => natural(value) || value === 'max', printFontSize: number,
  rowDensity: oneOf('microcompact','subcompact','compact','standard','roomy'), ignoreText: text,
})
const result = shape({
  status: oneOf('','found','miss','skip','partial-check','partial-out','out','verify-found','recheck','retired'),
  count: nullableNumber, note: text, reason: optional(text), autoUnchecked: optional(bool), bulkFoundId: optional(validId),
  bulkConfirmedOutId: optional(validId), handled: optional(number),
})
const resultsByRow = value => record(value) && Object.values(value).every(result)
const repeatContext = shape({runNumber: natural, generatedAt: text, handledFileNames: strings})
const repeatError = shape({key: text, item: text, latest: number, handled: number, additional: number, error: optional(text)})
export const validRun = shape({
  id: validId, kind: oneOf('regular', 'additional'), printedAt: text, rows: arrayOf(row), parts: natural,
  handoffNotes: strings, results: resultsByRow,
  inventoryChecks: optional(arrayOf(shape({id:text,item:text,category:text,stock:nullableNumber,quantity:number,reason:text,part:natural}))),
  lastBulkFound: optional(value => record(value) && Object.entries(value).every(([part, id]) => /^[1-9]\d*$/.test(part) && validId(id))),
  lastBulkConfirmedOut: optional(validId),
  note: text, closed: bool, consumed: bool, settings, inventoryFileName: text, salesFileNames: strings,
  handoffUndo: optional(arrayOf(shape({id: validId, closed: bool, priorResults: resultsByRow}))),
  repeatContext: value => value === null || repeatContext(value), repeatErrors: arrayOf(repeatError),
})

const change = shape({
  id:text, version:natural, found:optional(number), received:optional(number), adjusted:optional(number), allowSkip:optional(bool),
  correct:optional(number), before:optional(number), after:optional(number), reverseId:optional(text),
  restore:optional(number), note:optional(text), share:optional(bool),
})
const submission = shape({
  id: value => validId(value) && /^[a-zA-Z0-9_-]+$/.test(value),
  at: value => text(value) && Number.isFinite(Date.parse(value)),
  changes: arrayOf(change),
  previews:arrayOf(shape({text, standalone:bool, reportId:optional(text)})),
})
export function validUpdate(body) {
  return shape({revision: natural, ids: arrayOf(validId), changes: arrayOf(validRun), finishRunId: optional(validId),
    submission: optional(submission)})(body) &&
    new Set(body.ids).size === body.ids.length &&
    new Set(body.changes.map(run => run.id)).size === body.changes.length
}
