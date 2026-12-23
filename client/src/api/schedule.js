import { collectionOf, itemOf, request } from './client.js'
import { buildListQuery, pickFilters, requireValue } from '../lib/query.js'

/**
 * Schedule configuration: shifts, work schedules, per-employee assignments and holidays.
 *
 * The four groups are not alike, and the differences decide what a screen may offer:
 *
 * - **Shifts and work schedules** are configuration, not employee data. `PERMISSION_ONLY` here means
 *   there is nothing further to check, so a grant on any scope can read and write them.
 * - **A work schedule is a weekly pattern**: seven weekday rows, each a shift or a non-working day.
 *   It is a grid, not a list, and it needs the shift list to fill its rows.
 * - **An assignment is read per employee** and is not paginated. The employee id is required: the
 *   list is a panel on one employee's page, never a directory.
 * - **Holidays reuse the shift permissions.** There is no `holiday.*` code in the catalogue, so a
 *   screen gating on one would gate on something that does not exist.
 *
 * Times in a shift are wall clocks (`HH:MM`), stored without a zone. A screen renders them as text
 * and never converts them; `crossesMidnight` must agree with the ordering of the two times, and the
 * server refuses a body where it does not.
 */

/** The columns `GET /shifts` and `GET /work-schedules` may sort by. */
export const SCHEDULE_SORT_FIELDS = Object.freeze(['code', 'name', 'createdAt'])

/** The columns `GET /holidays` may sort by. */
export const HOLIDAY_SORT_FIELDS = Object.freeze(['holidayDate', 'name'])

const SHIFT_FILTERS = ['code', 'isActive']
const WORK_SCHEDULE_FILTERS = ['code', 'branchId', 'isActive']
const HOLIDAY_FILTERS = ['branchId', 'holidayType', 'isActive']

// ------------------------------------------------------------------------- shifts

/** `GET /shifts?code&isActive&sort&order&page&pageSize` */
export async function fetchShifts({ filters, sort, order, page, pageSize } = {}) {
  const query = buildListQuery({
    filters: pickFilters(filters, SHIFT_FILTERS),
    page,
    pageSize,
    sort,
    order,
    sortable: SCHEDULE_SORT_FIELDS,
  })

  return collectionOf(await request(`/shifts${query}`))
}

/** `GET /shifts/:id` */
export async function fetchShift(id, { signal } = {}) {
  return itemOf(await request(`/shifts/${encodeURIComponent(id)}`, { signal }))
}

/** `POST /shifts` — `{ code, name, startTime, endTime, crossesMidnight?, breakMinutes?, graceMinutes?, isActive? }`. */
export async function createShift(body) {
  return itemOf(await request('/shifts', { method: 'POST', body }))
}

/** `PATCH /shifts/:id` — a subset of the create fields. */
export async function updateShift(id, body) {
  return itemOf(await request(`/shifts/${encodeURIComponent(id)}`, { method: 'PATCH', body }))
}

// ------------------------------------------------------------------ work schedules

/** `GET /work-schedules?code&branchId&isActive&sort&order&page&pageSize` */
export async function fetchWorkSchedules({ filters, sort, order, page, pageSize } = {}) {
  const query = buildListQuery({
    filters: pickFilters(filters, WORK_SCHEDULE_FILTERS),
    page,
    pageSize,
    sort,
    order,
    sortable: SCHEDULE_SORT_FIELDS,
  })

  return collectionOf(await request(`/work-schedules${query}`))
}

/** `GET /work-schedules/:id` — includes the seven `days`. */
export async function fetchWorkSchedule(id, { signal } = {}) {
  return itemOf(await request(`/work-schedules/${encodeURIComponent(id)}`, { signal }))
}

/**
 * `POST /work-schedules` — `{ code, name, branchId?, isActive?, days: [{ dayOfWeek, isWorkingDay?, shiftId? }] }`.
 *
 * `dayOfWeek` is 1–7 (Monday first). A day that is not a working day carries no shift.
 */
export async function createWorkSchedule(body) {
  return itemOf(await request('/work-schedules', { method: 'POST', body }))
}

/** `PATCH /work-schedules/:id` — a subset of the create fields, including the day grid. */
export async function updateWorkSchedule(id, body) {
  return itemOf(await request(`/work-schedules/${encodeURIComponent(id)}`, { method: 'PATCH', body }))
}

// -------------------------------------------------------------- schedule assignments

/**
 * `GET /schedule-assignments?employeeId` — one employee's assignments, newest first.
 *
 * Not paginated by the server, and not usable as a directory: the employee id is required here so a
 * missing one fails in the client with a clear message instead of as a `400` about a UUID.
 */
export async function fetchScheduleAssignments(employeeId, { signal } = {}) {
  const query = buildListQuery({ filters: { employeeId: requireValue(employeeId, 'employeeId') } })
  const body = await request(`/schedule-assignments${query}`, { signal })

  return Array.isArray(body?.data) ? body.data : []
}

/**
 * `POST /schedule-assignments` — `{ employeeId, workScheduleId, effectiveFrom, effectiveTo? }`.
 *
 * There is no "extend" call: an assignment is closed with `effectiveTo` and a new one is created.
 */
export async function createScheduleAssignment(body) {
  return itemOf(await request('/schedule-assignments', { method: 'POST', body }))
}

/**
 * `PATCH /schedule-assignments/:id` — `{ effectiveTo }`, and nothing else.
 *
 * The validation module refuses every other field, so the only write here closes an assignment.
 */
export async function closeScheduleAssignment(id, { effectiveTo } = {}) {
  return itemOf(
    await request(`/schedule-assignments/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { effectiveTo: requireValue(effectiveTo, 'effectiveTo') },
    }),
  )
}

// ----------------------------------------------------------------------- holidays

/** `GET /holidays?branchId&holidayType&isActive&sort&order&page&pageSize` */
export async function fetchHolidays({ filters, sort, order, page, pageSize } = {}) {
  const query = buildListQuery({
    filters: pickFilters(filters, HOLIDAY_FILTERS),
    page,
    pageSize,
    sort,
    order,
    sortable: HOLIDAY_SORT_FIELDS,
  })

  return collectionOf(await request(`/holidays${query}`))
}

/** `POST /holidays` — `{ name, holidayDate, holidayType, branchId?, isRecurringAnnually?, isActive? }`. */
export async function createHoliday(body) {
  return itemOf(await request('/holidays', { method: 'POST', body }))
}

/** `PATCH /holidays/:id` — a holiday is cancelled with `{ isActive: false }`; nothing is deleted. */
export async function updateHoliday(id, body) {
  return itemOf(await request(`/holidays/${encodeURIComponent(id)}`, { method: 'PATCH', body }))
}

export const scheduleApi = {
  SCHEDULE_SORT_FIELDS,
  HOLIDAY_SORT_FIELDS,
  fetchShifts,
  fetchShift,
  createShift,
  updateShift,
  fetchWorkSchedules,
  fetchWorkSchedule,
  createWorkSchedule,
  updateWorkSchedule,
  fetchScheduleAssignments,
  createScheduleAssignment,
  closeScheduleAssignment,
  fetchHolidays,
  createHoliday,
  updateHoliday,
}

export default scheduleApi
