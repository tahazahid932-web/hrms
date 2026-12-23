import { request } from './client.js'

/**
 * Employee attendance self-service (A7 routes, wired to the ESS screens by ESS-03).
 *
 * Not one function here takes an employee identifier, and not one can: the routes live under
 * `/attendance/me`, and the server resolves the employee from the session cookie. There is
 * therefore no field for a screen to fill with someone else's id.
 *
 * Two kinds of timestamp appear in these payloads and they are not interchangeable:
 *
 * - `firstClockInAt` / `lastClockOutAt` are instants recorded by the server. The screens render
 *   them in the viewer's timezone.
 * - a shift's `startTime` / `endTime` are wall clocks as configured (`HH:MM`). They are never
 *   converted, because "09:00" is what the shift says.
 */

/** `?from=YYYY-MM-DD&to=YYYY-MM-DD`, omitting either end when the caller did not name it. */
function rangeQuery({ from, to } = {}) {
  const params = new URLSearchParams()
  if (typeof from === 'string' && from !== '') params.set('from', from)
  if (typeof to === 'string' && to !== '') params.set('to', to)

  const query = params.toString()
  return query === '' ? '' : `?${query}`
}

/**
 * `GET /attendance/me` — own records in a date range, plus today's plan and record.
 *
 * @returns {Promise<{ data: object[], from: string, to: string, today: object }>}
 */
export async function fetchOverview({ from, to } = {}) {
  const body = await request(`/attendance/me${rangeQuery({ from, to })}`)

  return {
    data: body?.data ?? [],
    from: body?.from ?? null,
    to: body?.to ?? null,
    today: body?.today ?? null,
  }
}

/**
 * `GET /attendance/me/schedule` — own assignment, weekly pattern, resolved days and applicable
 * holidays over a short window.
 *
 * @returns {Promise<object>}
 */
export async function fetchSchedule({ from, to } = {}) {
  const body = await request(`/attendance/me/schedule${rangeQuery({ from, to })}`)

  return {
    from: body?.from ?? null,
    to: body?.to ?? null,
    today: body?.today ?? null,
    assignment: body?.assignment ?? null,
    days: body?.days ?? [],
    holidays: body?.holidays ?? [],
  }
}

/** `POST /attendance/me/check-in` — the server stamps the time; the body is empty by design. */
export async function checkIn() {
  const body = await request('/attendance/me/check-in', { method: 'POST' })
  return body?.data ?? null
}

/** `POST /attendance/me/check-out` — closes the caller's own open session. */
export async function checkOut() {
  const body = await request('/attendance/me/check-out', { method: 'POST' })
  return body?.data ?? null
}

/** `GET /attendance/me/corrections?status=` — own correction requests, newest first. */
export async function fetchCorrections({ status } = {}) {
  const params = new URLSearchParams()
  if (typeof status === 'string' && status !== '') params.set('status', status)
  const query = params.toString()

  const body = await request(`/attendance/me/corrections${query === '' ? '' : `?${query}`}`)
  return body?.data ?? []
}

/**
 * `POST /attendance/me/corrections` — ask for a change to one of the caller's own records.
 *
 * @param {{ workDate: string, requestedClockIn?: string, requestedClockOut?: string,
 *   requestedStatus?: string, reason: string }} payload validated by the server
 */
export async function requestCorrection(payload) {
  const body = await request('/attendance/me/corrections', { method: 'POST', body: payload })
  return body?.data ?? null
}

/** `POST /attendance/me/corrections/:id/cancel` — withdraw an own pending request. */
export async function cancelCorrection(id) {
  const body = await request(`/attendance/me/corrections/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  })
  return body?.data ?? null
}

export const attendanceApi = {
  fetchOverview,
  fetchSchedule,
  checkIn,
  checkOut,
  fetchCorrections,
  requestCorrection,
  cancelCorrection,
}

export default attendanceApi
