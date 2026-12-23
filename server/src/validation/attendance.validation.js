import { ATTENDANCE_STATUS } from '../attendance/calculation.js'
import { addDays, daysBetween, isValidIsoDate } from '../attendance/businessTime.js'
import { ValidationError } from '../utils/AppError.js'
import { isoDateOf } from '../utils/businessDate.js'
import {
  isPlainObject,
  parseIdParam,
  parseListQuery,
  parseSortQuery,
  validatePayload,
} from './common.js'

/**
 * Validation for the attendance endpoints (A7.3–A7.5).
 *
 * Rules describe shapes and column bounds. Policies that need the database — the correction window,
 * employment eligibility, scope — live in the service, because only the service can read them.
 */

export const ATTENDANCE_STATUS_VALUES = Object.freeze(Object.values(ATTENDANCE_STATUS))

/** Statuses a correction may ask for. Absence, holiday and weekly off are facts, not requests. */
export const CORRECTABLE_STATUS_VALUES = Object.freeze([
  ATTENDANCE_STATUS.PRESENT,
  ATTENDANCE_STATUS.LATE,
  ATTENDANCE_STATUS.HALF_DAY,
  ATTENDANCE_STATUS.MISSING_PUNCH,
])

/** A report may span a year; a finalization may not (it writes rows). */
export const MAX_REPORT_RANGE_DAYS = 366
export const MAX_FINALIZATION_DAYS = 7

/**
 * A self-service schedule view resolves one plan per day, so its window is deliberately short: the
 * screen shows the current fortnight, and a month is the most a caller may ask for.
 */
export const DEFAULT_SCHEDULE_DAYS = 14
export const MAX_SCHEDULE_DAYS = 31

const EMPLOYEE_ID_RULE = { type: 'uuid' }

export const ATTENDANCE_LIST_FILTERS = Object.freeze({
  employeeId: EMPLOYEE_ID_RULE,
  branchId: EMPLOYEE_ID_RULE,
  departmentId: EMPLOYEE_ID_RULE,
  status: { type: 'enum', values: ATTENDANCE_STATUS_VALUES },
})

export const ATTENDANCE_SORT_FIELDS = Object.freeze(['workDate', 'status', 'createdAt'])

export const CORRECTION_LIST_FILTERS = Object.freeze({
  status: { type: 'enum', values: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] },
  employeeId: EMPLOYEE_ID_RULE,
})

function toIsoDate(value, field) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new ValidationError('Validation failed', [{ field, message: 'must be a date' }])
  }

  return isoDateOf(value)
}

/**
 * Validate a `from`/`to` pair and return ISO dates plus the inclusive day list bounds.
 * Both ends are optional; the caller decides the default window.
 */
/** Pick only the fields a ruleset describes, so a shared query string is not rejected wholesale. */
function pick(source, fields) {
  const picked = {}
  if (!isPlainObject(source)) return picked

  for (const field of fields) {
    if (Object.hasOwn(source, field)) picked[field] = source[field]
  }

  return picked
}

export function parseDateRange(query = {}, { required = false, maxDays = MAX_REPORT_RANGE_DAYS } = {}) {
  const values = validatePayload(pick(query, ['from', 'to']), {
    from: { type: 'date', required },
    to: { type: 'date', required },
  })

  const from = Object.hasOwn(values, 'from') ? toIsoDate(values.from, 'from') : null
  const to = Object.hasOwn(values, 'to') ? toIsoDate(values.to, 'to') : null

  if (from !== null && to !== null && daysBetween(from, to) < 0) {
    throw new ValidationError('Validation failed', [
      { field: 'from', message: 'must not be after "to"' },
    ])
  }

  if (from !== null && to !== null && daysBetween(from, to) > maxDays) {
    throw new ValidationError('Validation failed', [
      { field: 'to', message: `must be within ${maxDays} days of "from"` },
    ])
  }

  return { from, to, fromDate: from === null ? null : new Date(`${from}T00:00:00.000Z`), toDate: to === null ? null : new Date(`${to}T00:00:00.000Z`) }
}

/**
 * The window a self-service schedule view covers.
 *
 * `from` defaults to the business date and `to` to two weeks after it, so an omitted range means
 * "now onwards". Whichever end the caller omits, the resolved window is bounded: a one-sided range
 * cannot be used to ask for a year of days one at a time.
 *
 * @param {object} query the raw query string
 * @param {{ today: string }} options the business date, supplied by the service's clock
 */
export function validateScheduleQuery(query = {}, { today } = {}) {
  const range = parseDateRange(query, { maxDays: MAX_SCHEDULE_DAYS })
  const from = range.from ?? today
  const to = range.to ?? addDays(from, DEFAULT_SCHEDULE_DAYS)
  const span = daysBetween(from, to)

  if (span < 0) {
    throw new ValidationError('Validation failed', [{ field: 'from', message: 'must not be after "to"' }])
  }

  if (span > MAX_SCHEDULE_DAYS) {
    throw new ValidationError('Validation failed', [
      { field: 'to', message: `must be within ${MAX_SCHEDULE_DAYS} days of "from"` },
    ])
  }

  return { from, to }
}

export function validateAttendanceListQuery(query = {}) {
  const parsed = parseListQuery(query, { filters: ATTENDANCE_LIST_FILTERS })
  const orderBy = parseSortQuery(query, {
    fields: ATTENDANCE_SORT_FIELDS,
    defaultField: 'workDate',
    defaultOrder: 'desc',
  })
  const range = parseDateRange(query)

  return { ...parsed, orderBy, range }
}

export function validateCorrectionListQuery(query = {}) {
  const parsed = parseListQuery(query, { filters: CORRECTION_LIST_FILTERS })
  const orderBy = parseSortQuery(query, {
    fields: ['createdAt', 'status'],
    defaultField: 'createdAt',
    defaultOrder: 'desc',
  })

  return { ...parsed, orderBy }
}

export function validateSummaryQuery(query = {}) {
  const range = parseDateRange(query, { required: true, maxDays: MAX_REPORT_RANGE_DAYS })
  const values = validatePayload(pick(query, ['groupBy', 'branchId', 'departmentId']), {
    groupBy: { type: 'enum', values: ['status', 'department', 'branch'] },
    branchId: EMPLOYEE_ID_RULE,
    departmentId: EMPLOYEE_ID_RULE,
  })

  return {
    ...range,
    groupBy: values.groupBy ?? 'status',
    branchId: values.branchId ?? null,
    departmentId: values.departmentId ?? null,
  }
}

/** Absence finalization names exactly a range. A body field it does not understand is refused. */
export const FINALIZATION_RULES = Object.freeze({
  from: { type: 'date', required: true },
  to: { type: 'date', required: true },
})

export function validateFinalizationPayload(payload = {}) {
  validatePayload(payload, FINALIZATION_RULES)

  return parseDateRange(payload, { required: true, maxDays: MAX_FINALIZATION_DAYS })
}

export const CORRECTION_REQUEST_RULES = Object.freeze({
  workDate: { type: 'date', required: true },
  requestedClockIn: { type: 'datetime', nullable: true },
  requestedClockOut: { type: 'datetime', nullable: true },
  requestedStatus: { type: 'enum', nullable: true, values: CORRECTABLE_STATUS_VALUES },
  reason: { type: 'string', required: true, min: 10, max: 500 },
})

/**
 * A direct edit omits what it does not change. `null` is refused rather than read as "clear the
 * value": a punch that was never recorded and a punch that was deliberately erased must not look
 * the same in an audit trail.
 */
export const DIRECT_CORRECTION_RULES = Object.freeze({
  firstClockInAt: { type: 'datetime' },
  lastClockOutAt: { type: 'datetime' },
  status: { type: 'enum', values: CORRECTABLE_STATUS_VALUES },
  reason: { type: 'string', required: true, min: 10, max: 500 },
})

export const REVIEW_RULES = Object.freeze({
  reviewComment: { type: 'string', nullable: true, max: 300 },
})

function assertRequestedChange(values) {
  // A rule that is nullable accepts `null`, and `null` means "leave this alone": a request that
  // names only nulls asks for nothing and must not reach the database CHECK.
  const asked = ['requestedClockIn', 'requestedClockOut', 'requestedStatus'].some(
    (field) => values[field] !== null && values[field] !== undefined,
  )

  if (!asked) {
    throw new ValidationError('Validation failed', [
      { field: 'reason', message: 'a correction must request at least one change' },
    ])
  }

  if (
    values.requestedClockIn instanceof Date &&
    values.requestedClockOut instanceof Date &&
    values.requestedClockOut.getTime() <= values.requestedClockIn.getTime()
  ) {
    throw new ValidationError('Validation failed', [
      { field: 'requestedClockOut', message: 'must be after "requestedClockIn"' },
    ])
  }

  return values
}

/** Validate an employee correction request. `workDate` comes back as a `YYYY-MM-DD` string. */
export function validateCorrectionRequest(payload = {}) {
  const values = validatePayload(payload, CORRECTION_REQUEST_RULES)
  assertRequestedChange(values)

  return { ...values, workDate: toIsoDate(values.workDate, 'workDate') }
}

/** Validate a direct administrative correction. */
export function validateDirectCorrection(payload = {}) {
  const values = validatePayload(payload, DIRECT_CORRECTION_RULES)

  const asked =
    Object.hasOwn(values, 'firstClockInAt') ||
    Object.hasOwn(values, 'lastClockOutAt') ||
    Object.hasOwn(values, 'status')

  if (!asked) {
    throw new ValidationError('Validation failed', [
      { field: 'reason', message: 'a correction must change at least one field' },
    ])
  }

  if (
    values.firstClockInAt instanceof Date &&
    values.lastClockOutAt instanceof Date &&
    values.lastClockOutAt.getTime() <= values.firstClockInAt.getTime()
  ) {
    throw new ValidationError('Validation failed', [
      { field: 'lastClockOutAt', message: 'must be after "firstClockInAt"' },
    ])
  }

  return values
}

export function validateReviewPayload(payload = {}) {
  return validatePayload(payload, REVIEW_RULES)
}

/** Validate a business date in a query string, used by the self-service history read. */
export function parseWorkDateParam(value, field = 'workDate') {
  if (!isValidIsoDate(value)) {
    throw new ValidationError('Validation failed', [
      { field, message: 'must be a date string in YYYY-MM-DD format' },
    ])
  }

  return value
}

export { parseIdParam }
