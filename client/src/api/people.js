import { itemOf, request } from './client.js'
import { buildListQuery } from '../lib/query.js'

/**
 * The people review queue: changes employees have asked for on their own record.
 *
 * The employee files a request through `/ess/profile/change-requests` (`api/ess.js`); this module is
 * the other side of that workflow. It is mounted outside `/ess` because it is not self-service: the
 * three routes require `employee.update` — the same grant the employee record itself needs — and the
 * service proves the employee's scope again before it answers. The two modules are therefore
 * separate on purpose: one reads the caller's own requests, the other reads other people's.
 *
 * Four contracts a screen must not smooth over:
 *
 * - **The array key is `requests`, not `data`.** This list shares that quirk with the leave
 *   cancellation queue; the envelope is still `{ success, data: { requests, pagination } }`.
 * - **The reviewer is given no employee identifier.** Each row carries `employee: { employeeNumber,
 *   name }` and nothing else, so a row cannot link to `/employees/:id` — the link would have to be
 *   invented, and the server deliberately does not hand out the id here.
 * - **`comment` is the only writable field of a decision.** An empty string is a validation error, so
 *   a blank comment is omitted from the body rather than sent as `''`.
 * - **A `409` means it moved on.** Another reviewer decided the request, or the row would have
 *   violated a constraint when applied. The screen shows the server's wording and reloads.
 */

/** The statuses `GET /profile-change-requests` accepts as `?status=`. */
export const PROFILE_CHANGE_STATUSES = Object.freeze(['PENDING', 'APPROVED', 'REJECTED'])

/**
 * `GET /profile-change-requests?status&fieldKey&page&pageSize` — the review queue.
 *
 * Ordered by `submittedAt` ascending on the server, oldest request first. The endpoint sorts nothing
 * else and accepts no `sort` parameter, which is why the screen's columns are not sortable.
 *
 * @param {{ status?: string, fieldKey?: string, page?: number, pageSize?: number,
 *   signal?: AbortSignal }} [options]
 * @returns {Promise<{ requests: object[], pagination: object }>}
 */
export async function fetchProfileChangeRequests({ status, fieldKey, page, pageSize, signal } = {}) {
  const query = buildListQuery({ filters: { status, fieldKey }, page, pageSize })
  return itemOf(await request(`/profile-change-requests${query}`, { signal }))
}

/**
 * `POST /profile-change-requests/:id/approve` — applies the proposed value to the employee record.
 *
 * The write happens inside one transaction: the value is re-validated against the field's own rules
 * and the employee is marked on the request. An approval that would need an address or emergency
 * contact row the employee does not have is refused with a `409` rather than creating one.
 */
export async function approveProfileChangeRequest(id, { comment } = {}) {
  return itemOf(
    await request(`/profile-change-requests/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: comment === undefined || comment === null ? {} : { comment },
    }),
  )
}

/** `POST /profile-change-requests/:id/reject` — the record keeps its current value. */
export async function rejectProfileChangeRequest(id, { comment } = {}) {
  return itemOf(
    await request(`/profile-change-requests/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: comment === undefined || comment === null ? {} : { comment },
    }),
  )
}

export const peopleApi = {
  fetchProfileChangeRequests,
  approveProfileChangeRequest,
  rejectProfileChangeRequest,
}

export default peopleApi
