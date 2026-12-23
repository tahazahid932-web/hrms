import { collectionOf, itemOf, membersOf, request } from './client.js'
import { buildListQuery, pickFilters, requireValue } from '../lib/query.js'

/**
 * Attendance administration.
 *
 * The self-service calls live in `api/attendance.js` and take no employee id; these take one,
 * because an administrator reads other people's records. That difference is the reason the two
 * modules are separate: a screen that imports this one is an administration screen, and it should
 * be visible in the import list.
 *
 * Four things the payloads mean, which a screen must not recompute:
 *
 * - `workDate` is a business date (`YYYY-MM-DD`). It is never converted between zones.
 * - `firstClockInAt` / `lastClockOutAt` are instants the server recorded. They are rendered in the
 *   viewer's zone, and they are `null` when the record has no punch — never `00:00`.
 * - `status` is the server's derivation (`PRESENT`, `ABSENT`, `MISSING_PUNCH`, …). `ABSENT` exists
 *   only because a finalisation run said so; a missing punch is `MISSING_PUNCH` and is never
 *   promoted to `ABSENT` by a screen.
 * - `summary` returns zeros and empty arrays when the caller's scope holds nobody. That is an
 *   answer, not an omission: a zero here is a real zero.
 */

/** The columns `GET /attendance` may sort by. */
export const ATTENDANCE_SORT_FIELDS = Object.freeze(['workDate', 'status', 'createdAt'])

/** The columns the corrections queue may sort by. */
export const CORRECTION_SORT_FIELDS = Object.freeze(['createdAt', 'status'])

const RECORD_FILTERS = ['employeeId', 'branchId', 'departmentId', 'status']
const CORRECTION_FILTERS = ['status', 'employeeId']

/**
 * `GET /attendance?employeeId&branchId&departmentId&status&from&to&sort&order&page&pageSize`
 *
 * `from` and `to` are business dates and bound the range; either may be omitted, and the server
 * applies its own window.
 */
export async function fetchRecords({ filters, from, to, sort, order, page, pageSize, signal } = {}) {
  const query = buildListQuery({
    filters: { ...pickFilters(filters, RECORD_FILTERS), from, to },
    page,
    pageSize,
    sort,
    order,
    sortable: ATTENDANCE_SORT_FIELDS,
  })

  return collectionOf(await request(`/attendance${query}`, { signal }))
}

/** `GET /attendance/:id` — one record with its employee summary. */
export async function fetchRecord(id, { signal } = {}) {
  return itemOf(await request(`/attendance/${encodeURIComponent(id)}`, { signal }))
}

/**
 * `GET /attendance/employees/:employeeId?from&to` — one employee's records and their summary.
 *
 * The employee id is part of the path, so it is required: a request without it would be a request
 * for a different endpoint.
 */
export async function fetchEmployeeAttendance(employeeId, { from, to, signal } = {}) {
  const query = buildListQuery({ filters: { from, to } })
  return membersOf(
    await request(`/attendance/employees/${encodeURIComponent(requireValue(employeeId, 'employeeId'))}${query}`, {
      signal,
    }),
  )
}

/**
 * `GET /attendance/summary?from&to&groupBy&branchId&departmentId`
 *
 * `from` and `to` are required by the server here (unlike the record list), so they are required by
 * this function too rather than being sent empty and refused.
 *
 * The summary is a single object under `data`, unlike the employee history beside it, which spreads
 * its members. The two shapes are read differently on purpose.
 *
 * @returns {Promise<{ from: string, to: string, groupBy: string, totals: object,
 *   byStatus: unknown, groups: object[], daily: object[] }>}
 */
export async function fetchSummary({ from, to, groupBy, branchId, departmentId, signal } = {}) {
  requireValue(from, 'from')
  requireValue(to, 'to')

  const query = buildListQuery({ filters: { from, to, groupBy, branchId, departmentId } })
  return itemOf(await request(`/attendance/summary${query}`, { signal }))
}

/**
 * `GET /attendance/corrections?status&employeeId&sort&order&page&pageSize` — the approval queue.
 *
 * Page-based, unlike the leave approval queue, which is cursor-based. The two must not be given the
 * same paging control.
 */
export async function fetchCorrectionQueue({ filters, sort, order, page, pageSize, signal } = {}) {
  const query = buildListQuery({
    filters: pickFilters(filters, CORRECTION_FILTERS),
    page,
    pageSize,
    sort,
    order,
    sortable: CORRECTION_SORT_FIELDS,
  })

  return collectionOf(await request(`/attendance/corrections${query}`, { signal }))
}

/**
 * `POST /attendance/corrections/:id/approve` — `{ reviewComment? }`, at most 300 characters.
 *
 * Approval applies the change to the record in the same transaction that marks the correction
 * approved, so `data` is **two members**: `{ correction, record }`. The record is the one the
 * decision rewrote, at the moment it was rewritten — which is why a screen can report the new status
 * without a second read.
 */
export async function approveCorrection(id, { reviewComment } = {}) {
  return itemOf(
    await request(`/attendance/corrections/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: { reviewComment: reviewComment ?? null },
    }),
  )
}

/**
 * `POST /attendance/corrections/:id/reject` — `{ reviewComment? }`.
 *
 * `data` is `{ correction, record }` here too. A rejection leaves the record untouched, so its
 * `record` member is the record as it stands rather than a rewritten one.
 */
export async function rejectCorrection(id, { reviewComment } = {}) {
  return itemOf(
    await request(`/attendance/corrections/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: { reviewComment: reviewComment ?? null },
    }),
  )
}

/**
 * `POST /attendance/finalization` — `{ from, to }`, a range of at most seven days.
 *
 * This writes absence rows: it is the only call that produces `ABSENT`. It is idempotent and
 * past-only, and it belongs behind a confirmation that names the range.
 */
export async function finalizeAttendance({ from, to } = {}) {
  requireValue(from, 'from')
  requireValue(to, 'to')

  return itemOf(await request('/attendance/finalization', { method: 'POST', body: { from, to } }))
}

/**
 * `POST /attendance/:id/corrections` — an administrator changes a record directly.
 *
 * `{ firstClockInAt?, lastClockOutAt?, status?, reason }`: at least one change, and `null` is
 * refused rather than accepted as "erase the punch". The reason is kept with the change.
 *
 * `data` is `{ correction, record }`: the edit is stored as an approved correction so the audit trail
 * has one shape, whichever route wrote it.
 */
export async function correctRecord(recordId, body) {
  return itemOf(
    await request(`/attendance/${encodeURIComponent(recordId)}/corrections`, { method: 'POST', body }),
  )
}

export const attendanceAdminApi = {
  ATTENDANCE_SORT_FIELDS,
  CORRECTION_SORT_FIELDS,
  fetchRecords,
  fetchRecord,
  fetchEmployeeAttendance,
  fetchSummary,
  fetchCorrectionQueue,
  approveCorrection,
  rejectCorrection,
  finalizeAttendance,
  correctRecord,
}

export default attendanceAdminApi
