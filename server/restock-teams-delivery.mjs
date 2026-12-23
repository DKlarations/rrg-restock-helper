import { restockTeamsPayload } from './restock-teams-card.mjs'

const notices = {
  'not-configured': 'Checklist finished. The Restockulator Teams workflow is not configured, so the report was not sent.',
  'invalid-url': 'Checklist finished. The Restockulator Teams workflow URL is invalid, so the report was not sent.',
  'too-large': 'Checklist finished. The inventory report exceeds the Teams card size limit and was not sent.',
  'invalid-card': 'Checklist finished. The inventory report could not be prepared for Teams.',
  reserved: 'Checklist finished. Teams delivery is unconfirmed. Check the Restock channel before posting manually.',
  unconfirmed: 'Checklist finished. Teams delivery is unconfirmed. Check the Restock channel before posting manually.',
}

export function teamsNotice(receipt) {
  return receipt?.status === 'accepted' ? undefined : notices[receipt?.status] ?? notices.unconfirmed
}

export function prepareRestockTeams(run, finishedAt, webhookUrl, missDays) {
  const receipt = {finishedAt:finishedAt.toISOString(), status:'reserved'}
  let payload
  try { payload = restockTeamsPayload(run, finishedAt, missDays) }
  catch (error) {
    receipt.status = error?.code === 'RESTOCK_TEAMS_CARD_TOO_LARGE' ? 'too-large' : 'invalid-card'
    return {receipt}
  }
  if (!payload) return null
  // The scheduled Teams worker uses the same frozen card without a legacy
  // webhook. Keep the card even when the direct transport is unavailable.
  if (!webhookUrl) return {payload,receipt:{...receipt,status:'not-configured'}}
  const endpoint = URL.parse(webhookUrl)
  if (endpoint?.protocol !== 'https:' || endpoint.username || endpoint.password) {
    return {payload,receipt:{...receipt,status:'invalid-url'}}
  }
  return {receipt, endpoint, payload}
}

// The checklist transaction already reserved this run. Never repeat a request
// on timeout or redirect: the workflow may have started before the response was lost.
export async function deliverRestockTeams(store, desk, id, delivery, request) {
  const {receipt, endpoint, payload} = delivery
  if (receipt.status !== 'reserved') return teamsNotice(receipt)
  let status = 'unconfirmed'
  let httpStatus
  try {
    const response = await request(endpoint, {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(7000),
      headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload),
    })
    httpStatus = response.status
    if (response.ok) status = 'accepted'
  } catch { /* The reservation remains even if the transport failed. */ }
  const outcome = {...receipt,status,httpStatus,recordedAt:new Date().toISOString()}
  try { await store.saveTeamsReceipt(desk, id, outcome) }
  catch {
    return status === 'accepted'
      ? 'Checklist finished. The Teams workflow accepted the report, but its receipt could not be saved.'
      : notices.unconfirmed
  }
  return teamsNotice(outcome)
}
