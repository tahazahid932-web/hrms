import { serialiseQuery } from '../../lib/query.js'

/**
 * Schedule configuration routes.
 *
 * Five destinations: the overview, the two configuration lists that have a screen of their own, one
 * work schedule in full, the holiday calendar and the per-employee assignments.
 *
 * Why a work schedule has a detail route and a shift does not: a schedule is a seven-row pattern
 * that does not fit a table cell, so reading one is a page. A shift is nine fields and a window; the
 * list already shows all of them and the edit dialog is the whole record, so a screen in between
 * would be a page that repeats a row.
 *
 * There is no `/schedule/assignments/:id`: an assignment is closed by setting its last day, and
 * there is no endpoint that reads one on its own. Its only address is the employee it belongs to,
 * which is why the assignment screen is keyed by `?employeeId=` rather than by a path segment.
 */

export const SCHEDULE_ROUTES = Object.freeze({
  OVERVIEW: '/schedule',
  SHIFTS: '/schedule/shifts',
  WORK_SCHEDULES: '/schedule/work-schedules',
  WORK_SCHEDULE_DETAIL: '/schedule/work-schedules/:scheduleId',
  HOLIDAYS: '/schedule/holidays',
  ASSIGNMENTS: '/schedule/assignments',
})

export const SCHEDULE_PREFIX = '/schedule'

/** One work schedule's page, or `null` when the row carries no id to link with. */
export function workSchedulePath(schedule) {
  const id = typeof schedule === 'string' ? schedule : schedule?.id
  if (typeof id !== 'string' || id === '') return null
  return `/schedule/work-schedules/${encodeURIComponent(id)}`
}

/**
 * The assignments screen, optionally for one employee.
 *
 * The employee is a query parameter and not a path segment because it is a filter over one
 * per-employee read: `/schedule/assignments?employeeId=…` is a link somebody can paste into a
 * message, and the screen without the parameter is the same screen asking who.
 *
 * @param {{ employeeId?: string|null }} [filters]
 */
export function assignmentsPath(filters = {}) {
  const query = serialiseQuery({ employeeId: filters.employeeId ?? null })
  return query === '' ? SCHEDULE_ROUTES.ASSIGNMENTS : `${SCHEDULE_ROUTES.ASSIGNMENTS}?${query}`
}

/** True for a path inside the schedule module. */
export function isSchedulePath(pathname) {
  return (
    typeof pathname === 'string' &&
    (pathname === SCHEDULE_PREFIX || pathname.startsWith(`${SCHEDULE_PREFIX}/`))
  )
}

export default SCHEDULE_ROUTES
