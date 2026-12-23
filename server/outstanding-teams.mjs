import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

// A worker can reserve work, obtain one send permit and return a receipt. Only
// an operator with a separate credential can recover a post or clear a hold.
const workerActions = new Set(['reserve', 'begin', 'complete'])
const reviewActions = new Set(['list', 'inspect', 'register', 'retry', 'unrecoverable', 'standalone'])
const validKey = key => typeof key === 'string' && key.trim().length >= 32 && !key.startsWith('REPLACE_')
const identifier = id => typeof id === 'string' && id.length > 0 && id.length <= 512 && !/[\s\p{Cc}]/u.test(id)
const digest = value => createHash('sha256').update(value).digest()
const leaseDelays = [5, 10, 20] // minutes, only before a send was permitted
const iso = ms => new Date(ms).toISOString()
const conflict = message => { throw Object.assign(new Error(message), {status:409}) }
const invalid = message => { throw Object.assign(new Error(message), {status:400}) }
const hidden = () => { throw Object.assign(new Error('Not found.'), {status:404}) }

export function teamsEnabled(env) {
  return validKey(env.RESTOCKULATOR_TEAMS_SECRET) &&
    identifier(env.RESTOCKULATOR_TEAMS_TEAM_ID) && identifier(env.RESTOCKULATOR_TEAMS_CHANNEL_ID)
}

function authorize(env, action, body, headers) {
  const operator = reviewActions.has(action)
  if (!operator && !workerActions.has(action)) hidden()
  const key = operator ? env.RESTOCKULATOR_TEAMS_RECOVERY_SECRET : env.RESTOCKULATOR_TEAMS_SECRET
  const presented = headers?.['x-restock-teams-secret']
  if (!teamsEnabled(env) || !validKey(key) || (operator && key === env.RESTOCKULATOR_TEAMS_SECRET) ||
    typeof presented !== 'string' || !timingSafeEqual(digest(key), digest(presented))) hidden()
  if (body?.teamId !== env.RESTOCKULATOR_TEAMS_TEAM_ID || body?.channelId !== env.RESTOCKULATOR_TEAMS_CHANNEL_ID) {
    conflict('The Teams destination does not match this desk.')
  }
}

function lookup(rows, id) {
  const matches = rows.filter(row => row.id === id)
  if (matches.length !== 1) conflict('Expected one saved Teams delivery.')
  return matches[0]
}

function messageBody(row) {
  // Both Teams message actions interpret HTML. Only introduce our own line breaks.
  if (row.kind === 'report') {
    const card = row.payload?.attachments?.[0]?.content
    if (row.payload?.attachments?.length === 1 && card?.type === 'AdaptiveCard' && card.body?.length) return {card}
  } else if (['reply', 'standalone'].includes(row.kind) && typeof row.text === 'string' && row.text.trim()) {
    return {html:row.text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
      .replace(/\r\n?|\n/g, '<br>')}
  }
  return null
}

function plan(rows, row, channel) {
  if (row.legacy || row.unrecoverable || row.messageId || row.sendingAt) {
    return {review:'Check the original Teams post before sending.'}
  }
  if ((row.teamId && row.teamId !== channel.teamId) || (row.channelId && row.channelId !== channel.channelId)) {
    return {review:'The configured channel has changed. Check the original Teams destination.'}
  }
  let parentMessageId = ''
  if (row.kind === 'reply') {
    const parent = rows.find(candidate => ['report','standalone'].includes(candidate.kind) && candidate.id === row.reportId)
    // A hold on the parent is not an uncertain send of the reply. Keep the
    // reply pending and cancellable until the parent receipt is recovered.
    if (!parent || parent.unrecoverable || parent.cancelled) return {failed:'Original post unavailable. Review this reply before sending.'}
    if (parent.status === 'pending' || parent.status === 'review') return {waiting:true}
    if (parent.status !== 'posted' || !identifier(parent.messageId) ||
      parent.teamId !== channel.teamId || parent.channelId !== channel.channelId) {
      return {failed:'Check the original Teams report registration.'}
    }
    parentMessageId = parent.messageId
  }
  const content = messageBody(row)
  if (!content) return {failed:'Missing or invalid Teams message.'}
  if (Buffer.byteLength(JSON.stringify(content), 'utf8') > 28 * 1024) return {failed:'The complete Teams message exceeds 28 KB.'}
  const id = row.id
  const descriptor = {id, kind:row.kind, parentMessageId}
  const fingerprint = digest(JSON.stringify([descriptor,channel.teamId,channel.channelId,row.eventIds,row.reportId,row.at,content])).toString('hex')
  return {descriptor,content,fingerprint}
}

function due(row, now) {
  return row.status === 'pending' && !row.cancelled && !(Date.parse(row.retryAt) > now)
}

function reserve(rows, channel, now) {
  const jobs = []
  for (const row of rows) {
    if (jobs.length >= 10) break
    if (!due(row, now)) continue
    const target = plan(rows, row, channel)
    if (target.waiting) continue
    const attempts = row.attempts ?? 0
    if (target.review || target.failed || attempts >= leaseDelays.length) {
      row.status = target.review ? 'review' : 'failed'
      row.error = target.review || target.failed || 'Teams worker did not start the send after three reservations.'
      continue
    }
    // No connector is allowed to run with just this token. An expired token
    // cannot open the send gate even if that worker starts processing late.
    row.attemptToken = randomUUID()
    row.fingerprint = target.fingerprint
    row.retryAt = iso(now + leaseDelays[attempts] * 60_000)
    row.attempts = attempts + 1
    jobs.push({...target.descriptor, attemptToken:row.attemptToken})
  }
  return {jobs}
}

function begin(rows, row, body, now) {
  const target = plan(rows, row, body)
  if (!target.descriptor || row.status !== 'pending' || row.cancelled ||
      !row.attemptToken || row.attemptToken !== body.attemptToken ||
      !(Date.parse(row.retryAt) > now) || row.fingerprint !== target.fingerprint ||
      body.kind !== row.kind || body.parentMessageId !== target.descriptor.parentMessageId) {
    conflict('The send reservation is no longer valid.')
  }
  // This mutation commits before the response is released. From here on a
  // timeout might mean a real post, even if the worker never received its permit.
  Object.assign(row, {
    status:'review', error:'Teams send started. Awaiting a confirmed message ID.',
    sendingAt:iso(now), teamId:body.teamId, channelId:body.channelId, parentMessageId:body.parentMessageId,
  })
  delete row.retryAt
  return {shouldSend:true, ...target.descriptor, teamId:row.teamId, channelId:row.channelId,
    attemptToken:row.attemptToken, ...target.content}
}

function validatedLink(link, body, originalOnly = false) {
  const url = typeof link === 'string' && link.length <= 2048 ? URL.parse(link) : null
  if (!url || url.protocol !== 'https:' || url.username || url.password ||
      !['teams.microsoft.com', 'teams.cloud.microsoft'].includes(url.host)) return
  try {
    const [, action, type, channel, message, ...rest] = url.pathname.split('/').map(decodeURIComponent)
    if (originalOnly && (rest.length || message !== body.messageId ||
        url.searchParams.getAll('groupId').some(id => id !== body.teamId) ||
        url.searchParams.getAll('parentMessageId').some(id => id !== body.messageId))) return
    if (action === 'l' && type === 'message' && channel === body.channelId &&
        [body.messageId, body.parentMessageId].includes(message)) return url.href
  } catch { /* A valid receipt can survive a malformed optional link. */ }
}

function validateParent(rows, row, body) {
  const expected = row.kind === 'reply' ? lookup(rows, row.reportId) : null
  if (row.kind !== body.kind || body.parentMessageId !== (expected?.messageId ?? '') ||
      (expected && (!['report','standalone'].includes(expected.kind) || expected.status !== 'posted' ||
        !identifier(expected.messageId) || expected.teamId !== body.teamId || expected.channelId !== body.channelId))) {
    conflict('The saved Teams parent does not match the receipt.')
  }
  if ((row.sendingAt && body.parentMessageId !== row.parentMessageId) ||
    (row.teamId && body.teamId !== row.teamId) || (row.channelId && body.channelId !== row.channelId)) {
    conflict('Send destination changed.')
  }
}

function register(rows, row, body, now, operator) {
  validateParent(rows, row, body)
  if (!identifier(body.messageId) || body.messageId === body.parentMessageId) invalid('Expected the new Teams message ID.')
  if (row.cancelled || row.unrecoverable) conflict('This delivery has been closed.')
  if (!operator && (!row.sendingAt || !row.attemptToken || body.attemptToken !== row.attemptToken)) {
    conflict('No matching send attempt.')
  }
  if (row.messageId && (row.messageId !== body.messageId || row.teamId !== body.teamId || row.channelId !== body.channelId)) {
    conflict('A different Teams message is already registered.')
  }
  if (rows.some(other => other !== row && other.messageId === body.messageId &&
      other.teamId === body.teamId && other.channelId === body.channelId)) conflict('Message already assigned to another delivery.')
  if (!row.messageId) {
    if (operator) {
      // A historical post must match the full report, not just a date or a
      // product name. The operator supplies the original successful action.
      const output = messageBody(row)
      const source = output?.card ?? output?.html
      const sourceTime = Date.parse(body.sourceAt)
      const expectedTime = Date.parse(row.sendingAt ?? row.at)
      if (!source || !isDeepStrictEqual(source, body.source) ||
          !Number.isFinite(sourceTime - expectedTime) || Math.abs(sourceTime - expectedTime) > 15 * 60_000) {
        conflict('Verify the original workflow time and complete message content before registering.')
      }
      recordReview(row, 'register', body, now)
    }
    Object.assign(row, {status:'posted', messageId:body.messageId, teamId:body.teamId, channelId:body.channelId,
      parentMessageId:body.parentMessageId, postedAt:operator ? body.sourceAt : iso(now)})
    delete row.error
    delete row.retryAt
  }
  const link = validatedLink(body.link, body)
  if (link && !row.link) row.link = link
  return {registered:true, id:row.id, messageId:row.messageId}
}

// Reconstruct verified originals without a worker or a write. Check every
// claim before registering any so the first of two conflicting links cannot win.
export function restoreHistoricalLinks(rows, links) {
  const claims = new Map()
  for (const proof of links.values()) {
    if (!identifier(proof.channelId) || !identifier(proof.messageId)) continue
    const key = JSON.stringify([proof.channelId,proof.messageId])
    claims.set(key,claims.has(key) ? null : proof)
  }
  for (const proof of claims.values()) {
    if (!proof || proof.version !== 1 || !identifier(proof.teamId) ||
        !identifier(proof.workflowId) || !identifier(proof.runId) ||
        !/^\d+$/.test(proof.messageId) || !validatedLink(proof.link,proof,true)) continue
    const row = rows.find(item => item.id === proof.id)
    if (!row?.legacy || row.kind !== 'report' || row.status !== 'review' || row.messageId) continue
    if (![row.at,proof.sourceAt,proof.verifiedAt].every(value =>
      typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value)))) continue
    const verified = Date.parse(proof.verifiedAt)
    if (verified < Date.parse(proof.sourceAt)) continue
    try {
      register(rows,row,proof,verified,true)
    } catch (error) {
      // Mismatched content, timestamps or review evidence leave the report
      // in review. Never fall back to another parent or resend the original.
      if (error.status !== 400 && error.status !== 409) throw error
    }
  }
}

function recordReview(row, action, body, now) {
  if (body.reviewed !== true || typeof body.evidence !== 'string' ||
      !body.evidence.trim() || body.evidence.length > 500) invalid('Include the verified workflow evidence.')
  row.reviews ??= []
  row.reviews.push({action, at:iso(now), evidence:body.evidence.trim(), sourceAt:body.sourceAt, reportId:row.reportId,
    attempts:row.attempts, sendingAt:row.sendingAt, error:row.error})
}

// A destination can disappear after staff approved a reply. Reusing that
// approval to make a public root message would be a different send.
function standalonePreview(rows, row) {
  if (row.kind !== 'reply' || row.sendingAt || row.cancelled || row.messageId || !row.text) return
  const original = rows.find(parent => parent.kind === 'report' && parent.id === row.reportId)
  if (!original?.unrecoverable || original.messageId) return
  const date = new Date(original.at).toLocaleDateString('en-US',{timeZone:'America/Chicago',dateStyle:'medium'})
  return row.text + '\n\nOriginally reported ' + date + '.'
}

function review(rows, row, action, body, now) {
  if (row.messageId || row.cancelled || row.status === 'posted' || row.unrecoverable) conflict('This delivery is closed.')
  if (body.version !== reviewVersion(row)) conflict('Inspect the current delivery first.')
  if (action === 'standalone') {
    const text = standalonePreview(rows, row)
    if (!text || text !== body.approvedStandalone) conflict('Review the exact standalone destination and wording first.')
    recordReview(row, action, body, now)
    row.kind = 'standalone'
    row.text = text
    delete row.reportId
    delete row.error
    row.status = 'pending'
    return {id:row.id, status:row.status, kind:row.kind}
  }
  if (!['review','failed'].includes(row.status)) conflict('Work already in progress.')
  if (action === 'unrecoverable') {
    if (row.kind !== 'report' || row.sendingAt || !row.legacy && row.status !== 'failed') {
      conflict('Only a verified missing original may be marked unrecoverable.')
    }
    recordReview(row, action, body, now)
    row.unrecoverable = true
    row.error = 'Original Teams post could not be recovered.'
    for (const reply of rows) {
      if (reply.kind === 'reply' && reply.reportId === row.id && reply.status === 'pending' &&
        !reply.sendingAt && !reply.cancelled) {
        reply.status = 'failed'
        reply.error = 'Original post unavailable. Review this reply before sending.'
      }
    }
  } else {
    if (row.legacy || body.confirmedNotSent !== true || row.sendingAt && Date.parse(row.sendingAt) + 5 * 60_000 > now) {
      conflict('Check the terminal workflow run and original Teams thread before retrying.')
    }
    const target = plan(rows, {...row,sendingAt:undefined}, body)
    if (!target.descriptor) conflict('Correct the delivery or register its parent before retrying.')
    recordReview(row, action, body, now)
    for (const key of ['sendingAt','attemptToken','retryAt','error','fingerprint','attempts']) delete row[key]
    row.status = 'pending'
  }
  return {id:row.id, status:row.status, unrecoverable:!!row.unrecoverable}
}

const reviewVersion = row => digest(JSON.stringify(row)).toString('hex')

export async function teamsAction(context, action, body, headers) {
  authorize(context.env, action, body, headers)
  const now = context.now?.() ?? Date.now()
  if (action === 'list' || action === 'inspect') {
    const rows = await context.read()
    if (action === 'inspect') {
      const row = lookup(rows, body.id)
      const {id,kind,at,status,reportId,legacy,link,messageId,sendingAt,text,payload,error,unrecoverable} = row
      return {id,kind,at,status,reportId,legacy,link,messageId,sendingAt,text,payload,error,unrecoverable,
        standalonePreview:standalonePreview(rows,row),version:reviewVersion(row)}
    }
    const start = Number.isSafeInteger(body.offset) && body.offset > 0 ? body.offset : 0
    return {total:rows.length, deliveries:rows.slice(start,start + 100).map(({id,kind,at,status,reportId,legacy,error,unrecoverable}) =>
      ({id,kind,at,status,reportId,legacy,error,unrecoverable}))}
  }
  if (action === 'reserve') {
    // Idle polling does not create a checklist edit or invalidate a desk.
    const rows = await context.read()
    if (!rows.some(row => due(row, now) && !plan(rows, row, body).waiting)) return {jobs:[]}
    return context.update(rows => reserve(rows, body, now))
  }
  return context.update(rows => {
    const row = lookup(rows, body.id)
    if (action === 'begin') return begin(rows, row, body, now)
    if (action === 'complete' || action === 'register') return register(rows, row, body, now, action === 'register')
    return review(rows, row, action, body, now)
  })
}
