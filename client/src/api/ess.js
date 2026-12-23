import { request, requestMultipart } from './client.js'

/**
 * Employee self-service endpoints (ESS-02).
 *
 * Neither call takes an identifier. The employee is resolved by the server from the session
 * cookie, so there is nothing here for a screen to pass and nothing for a user to substitute.
 * Each function returns the `data` member of the standard envelope.
 */

/** @returns {Promise<object>} the self-service context: identity, employment summary and account facts. */
export async function fetchContext() {
  const body = await request('/ess/context')
  return body.data
}

/** @returns {Promise<object>} the caller's own profile, with addresses and emergency contacts. */
export async function fetchProfile() {
  const body = await request('/ess/profile')
  return body.data
}

function queryOf(params) {
  const search = new URLSearchParams()

  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue
    search.set(key, String(value))
  }

  const query = search.toString()
  return query === '' ? '' : `?${query}`
}

/**
 * One page of the employee's requests (ESS-04).
 *
 * `type` is `leave` or `correction`; leaving it out merges both. The filters are the server's own
 * vocabulary, so an empty string is not sent and the server applies its default.
 *
 * @param {{ type?: string, status?: string, from?: string, to?: string,
 *   page?: number, pageSize?: number }} [filters]
 * @returns {Promise<{ requests: object[], pagination: object }>}
 */
export async function fetchRequests(filters = {}) {
  const body = await request(`/ess/requests${queryOf(filters)}`)
  return body.data
}

/**
 * One of the employee's own requests.
 *
 * `type` and `id` are the two halves of the key the list returned; they identify *a request of
 * this employee*, and the server answers `404` for anything else, including another employee's.
 *
 * @param {{ type: string, id: string }} key
 * @returns {Promise<object>}
 */
export async function fetchRequest({ type, id }) {
  const body = await request(`/ess/requests/${encodeURIComponent(type)}/${encodeURIComponent(id)}`)
  return body.data
}

/**
 * One page of the employee's documents (ESS-05).
 *
 * @param {{ status?: string, page?: number, pageSize?: number }} [filters]
 * @returns {Promise<{ documents: object[], pagination: object }>}
 */
export async function fetchDocuments(filters = {}) {
  const body = await request(`/ess/documents${queryOf(filters)}`)
  return body.data
}

/**
 * The allowlisted fields a profile change may name, with the value on record (ESS-06).
 *
 * The server decides which fields are eligible; this call only asks. A screen that offered a field
 * the server would refuse would be showing a control that cannot work.
 *
 * @returns {Promise<{ fields: object[] }>}
 */
export async function fetchProfileChangeOptions() {
  const body = await request('/ess/profile/change-requests/options')
  return body.data
}

/**
 * One page of the employee's own profile change requests.
 *
 * @param {{ status?: string, fieldKey?: string, page?: number, pageSize?: number }} [filters]
 * @returns {Promise<{ requests: object[], pagination: object }>}
 */
export async function fetchProfileChangeRequests(filters = {}) {
  const body = await request(`/ess/profile/change-requests${queryOf(filters)}`)
  return body.data
}

/**
 * Ask HR to change one allowlisted field.
 *
 * The three properties are the whole request: a field key from the server's list, the value the
 * employee wants, and why. Nothing about the employee, the record or the decision is sent.
 *
 * @param {{ fieldKey: string, proposedValue: string, reason: string }} change
 * @returns {Promise<object>} the created request, `PENDING`
 */
export async function submitProfileChangeRequest(change) {
  const body = await request('/ess/profile/change-requests', { method: 'POST', body: change })
  return body.data
}

/**
 * The active document types and the upload limits (ESS-07).
 *
 * @returns {Promise<{ types: object[], limits: object }>}
 */
export async function fetchDocumentTypes() {
  const body = await request('/ess/documents/types')
  return body.data
}

/**
 * Upload one document for the caller's own record.
 *
 * A `FormData` body, because the file is a file: the browser streams it and sets the boundary. The
 * screen sends only the fields the endpoint allows; employee, status and verification are the
 * server's to decide.
 *
 * @param {{ documentTypeId: string, documentNumber?: string, issueDate?: string, expiryDate?: string }} metadata
 * @param {File} file
 * @returns {Promise<object>} the created document, `PENDING`
 */
export async function uploadDocument(metadata, file) {
  const form = new FormData()
  form.append('documentTypeId', metadata.documentTypeId)

  for (const key of ['documentNumber', 'issueDate', 'expiryDate']) {
    const value = metadata[key]
    if (typeof value === 'string' && value !== '') form.append(key, value)
  }

  form.append('file', file)

  const body = await requestMultipart('/ess/documents', form)
  return body.data
}

/**
 * One page of the caller's own notifications (ESS-08).
 *
 * @param {{ unread?: boolean, page?: number, pageSize?: number }} [filters]
 * @returns {Promise<{ notifications: object[], pagination: object }>}
 */
export async function fetchNotifications(filters = {}) {
  const body = await request(`/ess/notifications${queryOf(filters)}`)
  return body.data
}

/** @returns {Promise<{ unread: number }>} how many of the caller's notifications are unread. */
export async function fetchUnreadNotificationCount() {
  const body = await request('/ess/notifications/unread-count')
  return body.data
}

/**
 * Mark one of the caller's notifications read. Another employee's is a `404`, not a `403`.
 *
 * @param {string} id
 * @returns {Promise<{ id: string, isRead: boolean }>}
 */
export async function markNotificationRead(id) {
  const body = await request(`/ess/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' })
  return body.data
}

/** @returns {Promise<{ updated: number }>} how many rows this call marked read. */
export async function markAllNotificationsRead() {
  const body = await request('/ess/notifications/read-all', { method: 'POST' })
  return body.data
}

/**
 * The employee's own approved leaves that can be cancelled through a request (ESS-09).
 *
 * The server decides eligibility — approved, not yet ended, no request already waiting — so the
 * form cannot offer a leave the submission would refuse.
 *
 * @returns {Promise<{ leaves: object[], limits: object }>}
 */
export async function fetchCancellationEligibleLeaves() {
  const body = await request('/ess/leave/cancellations/eligible')
  return body.data
}

/**
 * One page of the employee's own cancellation requests.
 *
 * @param {{ status?: string, page?: number, pageSize?: number }} [filters]
 * @returns {Promise<{ requests: object[], pagination: object }>}
 */
export async function fetchLeaveCancellationRequests(filters = {}) {
  const body = await request(`/ess/leave/cancellations${queryOf(filters)}`)
  return body.data
}

/**
 * Ask Human Resources to cancel one of the employee's approved leaves.
 *
 * The employee never cancels the leave: a request is recorded and HR decides. Nothing about the
 * leave, the employee or the decision is sent.
 *
 * @param {{ leaveApplicationId: string, reason: string }} requestBody
 * @returns {Promise<object>} the created request, `PENDING`
 */
export async function submitLeaveCancellationRequest(requestBody) {
  const body = await request('/ess/leave/cancellations', { method: 'POST', body: requestBody })
  return body.data
}

/**
 * Withdraw one of the employee's own pending cancellation requests.
 *
 * A decided request is refused by the server with a `409`, so the button is a convenience and the
 * rule lives there.
 *
 * @param {string} id
 * @returns {Promise<object>} the request, `WITHDRAWN`
 */
export async function withdrawLeaveCancellationRequest(id) {
  const body = await request(`/ess/leave/cancellations/${encodeURIComponent(id)}/withdraw`, {
    method: 'POST',
  })
  return body.data
}

export const essApi = {
  fetchContext,
  fetchProfile,
  fetchRequests,
  fetchRequest,
  fetchDocuments,
  fetchProfileChangeOptions,
  fetchProfileChangeRequests,
  submitProfileChangeRequest,
  fetchDocumentTypes,
  uploadDocument,
  fetchNotifications,
  fetchUnreadNotificationCount,
  markNotificationRead,
  markAllNotificationsRead,
  fetchCancellationEligibleLeaves,
  fetchLeaveCancellationRequests,
  submitLeaveCancellationRequest,
  withdrawLeaveCancellationRequest,
}

export default essApi
