import { serialiseQuery } from '../../lib/query.js'

/**
 * Attendance administration routes.
 *
 * Five destinations, because the API has five administrative reads: the record list, one record, one
 * employee's history, the report, and the correction queue. A path is a place to read from, not a
 * permission: `/attendance/employees/:employeeId` answers `404` for an employee outside the caller's
 * scope, and every screen on this path is refused by the API for an account without
 * `attendance.read`, whatever the browser shows.
 *
 * The order matters in one place: `/attendance/summary`, `/attendance/corrections` and
 * `/attendance/employees/:employeeId` are literals, and `/attendance/:recordId` would swallow them if
 * the router matched by position alone. React Router ranks static segments above dynamic ones, and
 * the declarations below list the literals first as well, so neither the URL nor the file depends on
 * a single mechanism.
 */

export const ATTENDANCE_ROUTES = Object.freeze({
  RECORDS: '/attendance',
  SUMMARY: '/attendance/summary',
  CORRECTIONS: '/attendance/corrections',
  EMPLOYEE_HISTORY: '/attendance/employees/:employeeId',
})

export const ATTENDANCE_PREFIX = '/attendance'

/** One record's screen, or `null` when the row carries no id to link with. */
export function recordPath(record) {
  const id = typeof record === 'string' ? record : record?.id ?? record?.recordId
  if (typeof id !== 'string' || id === '') return null
  return `${ATTENDANCE_PREFIX}/${encodeURIComponent(id)}`
}

/** One employee's attendance history. */
export function employeeAttendancePath(employeeId) {
  if (typeof employeeId !== 'string' || employeeId === '') return null
  return `${ATTENDANCE_PREFIX}/employees/${encodeURIComponent(employeeId)}`
}

/**
 * The record list with filters already applied.
 *
 * Used for the report's exception rows and for links out of other modules: "the missing punches in
 * this window" is the record list with `status` and the range set, not a second screen that would
 * have to reimplement the filters.
 *
 * @param {{ from?: string|null, to?: string|null, status?: string|null, employeeId?: string|null,
 *   branchId?: string|null, departmentId?: string|null }} [filters]
 */
export function recordsPath(filters = {}) {
  const query = serialiseQuery(filters)
  return query === '' ? ATTENDANCE_ROUTES.RECORDS : `${ATTENDANCE_ROUTES.RECORDS}?${query}`
}

/** The correction queue with filters applied (`status= PENDING` is the queue's working view). */
export function correctionsPath(filters = {}) {
  const query = serialiseQuery(filters)
  return query === '' ? ATTENDANCE_ROUTES.CORRECTIONS : `${ATTENDANCE_ROUTES.CORRECTIONS}?${query}`
}

/** True for a path inside the attendance module. */
export function isAttendancePath(pathname) {
  return (
    typeof pathname === 'string' &&
    (pathname === ATTENDANCE_PREFIX || pathname.startsWith(`${ATTENDANCE_PREFIX}/`))
  )
}

export default ATTENDANCE_ROUTES
