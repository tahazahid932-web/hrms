import { buildListQuery } from '../lib/query.js'
import { request } from './client.js'

/**
 * Leave endpoints the employee self-service screens call (ESS-04).
 *
 * Every call here acts on the caller's own record: `/leave/me/...` proves the employee from the
 * session, so no function takes an employee id — there is no parameter a screen could point at a
 * colleague. The withdrawal is the leave module's own route, not a second one, and the create route
 * ignores anything a body says about duration, balance or status.
 *
 * Two contracts a screen must not smooth over:
 *
 * - **The preview is the authority on duration.** It is a POST because the body may carry per-day
 *   portions, and it writes nothing. A form that computed its own day count would disagree with the
 *   request the server accepts.
 * - **Approval is not this module's business.** An employee submits and may withdraw; a decision
 *   comes from an approver on `/leave/requests/:id/...`.
 */

/** `GET /leave/me/balances?periodYear&page&pageSize` — the caller's own balance statement. */
export async function fetchMyLeaveBalances({ periodYear, page, pageSize, signal } = {}) {
  const query = buildListQuery({ filters: { periodYear }, page, pageSize })
  const body = await request(`/leave/me/balances${query}`, { signal })

  return body?.data ?? null
}

/** `GET /leave/me/requests?status&page&pageSize` — the caller's own applications. */
export async function fetchMyLeaveRequests({ filters, page, pageSize, signal } = {}) {
  const query = buildListQuery({ filters: { status: filters?.status }, page, pageSize })
  const body = await request(`/leave/me/requests${query}`, { signal })

  return {
    data: Array.isArray(body?.applications) ? body.applications : [],
    pagination: body?.pagination ?? null,
    total: typeof body?.total === 'number' ? body.total : 0,
  }
}

/** `GET /leave/me/requests/:id` — one of the caller's own applications, with its days and history. */
export async function fetchMyLeaveRequest(id, { signal } = {}) {
  const body = await request(`/leave/me/requests/${encodeURIComponent(id)}`, { signal })
  return body?.data ?? null
}

/**
 * `POST /leave/me/requests/preview` — the duration, the balance and the reason a date is excluded.
 *
 * Writes nothing, creates no balance row and reserves no day. The form calls it on every edit that
 * could change the answer, and shows `eligible: false` as a sentence rather than a disabled button.
 */
export async function previewLeaveRequest({ leaveTypeId, startDate, endDate, days }) {
  const body = await request('/leave/me/requests/preview', {
    method: 'POST',
    body: { leaveTypeId, startDate, endDate, days: days ?? null },
  })

  return body?.data ?? null
}

/** `POST /leave/me/requests` — creates a DRAFT. Nothing is reserved until it is submitted. */
export async function createLeaveRequest(payload) {
  const body = await request('/leave/me/requests', { method: 'POST', body: payload })
  return body?.data ?? null
}

/** `PATCH /leave/me/requests/:id` — a draft only; the server refuses any other state. */
export async function updateLeaveRequest(id, payload) {
  const body = await request(`/leave/me/requests/${encodeURIComponent(id)}`, { method: 'PATCH', body: payload })
  return body?.data ?? null
}

/** `POST /leave/me/requests/:id/submit` — opens the approval request and reserves the days. */
export async function submitLeaveRequest(id) {
  const body = await request(`/leave/me/requests/${encodeURIComponent(id)}/submit`, {
    method: 'POST',
    body: {},
  })

  return body?.data ?? null
}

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

export const leaveApi = {
  createLeaveRequest,
  fetchMyLeaveBalances,
  fetchMyLeaveRequest,
  fetchMyLeaveRequests,
  previewLeaveRequest,
  submitLeaveRequest,
  updateLeaveRequest,
  withdrawRequest,
}

export default leaveApi
