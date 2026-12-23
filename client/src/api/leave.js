import { request } from './client.js'

/**
 * Leave endpoints the employee self-service screens call (ESS-04).
 *
 * The withdrawal is the leave module's own route, not a second one: `/leave/me/requests/:id/withdraw`
 * proves the employee from the session and refuses a request that is not theirs. This module only
 * carries the call.
 */

/**
 * Withdraw one of the caller's own leave requests.
 *
 * The server accepts a withdrawal from a draft or a pending request only, and answers `409` with
 * the current status when it no longer can. The answer is the updated application.
 *
 * @param {string} id the application id the request list returned
 * @param {string} [reason] an optional note kept with the withdrawal
 */
export async function withdrawRequest(id, reason) {
  const body = await request(`/leave/me/requests/${encodeURIComponent(id)}/withdraw`, {
    method: 'POST',
    body: { reason: typeof reason === 'string' && reason.trim() !== '' ? reason.trim() : null },
  })

  return body?.data ?? null
}

export const leaveApi = { withdrawRequest }

export default leaveApi
