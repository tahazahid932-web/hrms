import { HolidayType } from '@prisma/client'
import { ValidationError } from '../utils/AppError.js'
import { isPlainObject, parseListQuery, parseSortQuery, validatePayload } from './common.js'

/**
 * Validation for the attendance configuration surface (A7.6): shifts, work schedules, schedule
 * assignments and holidays.
 *
 * A shift is a window, not a pair of independent times, so the window rule is checked here rather
 * than left to the database CHECK: `crosses_midnight` and the ordering of the two times have to
 * agree, and a mismatch is a client mistake worth a 400 with the offending field named.
 */

export const MAX_SHIFT_MINUTES = 1440
export const MAX_BREAK_MINUTES = 480
export const MAX_GRACE_MINUTES = 120

export const SHIFT_RULES = Object.freeze({
  code: { type: 'string', required: true, max: 24 },
  name: { type: 'string', required: true, max: 80 },
  startTime: { type: 'time', required: true },
  endTime: { type: 'time', required: true },
  crossesMidnight: { type: 'boolean' },
  breakMinutes: { type: 'integer', min: 0, max: MAX_BREAK_MINUTES },
  graceMinutes: { type: 'integer', min: 0, max: MAX_GRACE_MINUTES },
  isActive: { type: 'boolean' },
})

export const WORK_SCHEDULE_RULES = Object.freeze({
  code: { type: 'string', required: true, max: 24 },
  name: { type: 'string', required: true, max: 80 },
  branchId: { type: 'uuid', nullable: true },
  isActive: { type: 'boolean' },
})

export const SCHEDULE_DAY_RULES = Object.freeze({
  dayOfWeek: { type: 'integer', required: true, min: 1, max: 7 },
  isWorkingDay: { type: 'boolean' },
  shiftId: { type: 'uuid', nullable: true },
})

export const SCHEDULE_ASSIGNMENT_RULES = Object.freeze({
  employeeId: { type: 'uuid', required: true },
  workScheduleId: { type: 'uuid', required: true },
  effectiveFrom: { type: 'date', required: true },
  effectiveTo: { type: 'date', nullable: true },
})

export const ASSIGNMENT_CLOSE_RULES = Object.freeze({
  effectiveTo: { type: 'date', required: true },
})

export const HOLIDAY_RULES = Object.freeze({
  name: { type: 'string', required: true, max: 120 },
  holidayDate: { type: 'date', required: true },
  holidayType: { type: 'enum', required: true, values: Object.values(HolidayType) },
  branchId: { type: 'uuid', nullable: true },
  isRecurringAnnually: { type: 'boolean' },
  isActive: { type: 'boolean' },
})

export const SHIFT_LIST_FILTERS = Object.freeze({
  code: { type: 'string', max: 24 },
  isActive: { type: 'boolean' },
})

export const SCHEDULE_LIST_FILTERS = Object.freeze({
  code: { type: 'string', max: 24 },
  branchId: { type: 'uuid' },
  isActive: { type: 'boolean' },
})

export function validateShiftListQuery(query = {}) {
  return {
    ...parseListQuery(query, { filters: SHIFT_LIST_FILTERS }),
    orderBy: parseSortQuery(query, {
      fields: ['code', 'name', 'createdAt'],
      defaultField: 'code',
    }),
  }
}

export function validateScheduleListQuery(query = {}) {
  return {
    ...parseListQuery(query, { filters: SCHEDULE_LIST_FILTERS }),
    orderBy: parseSortQuery(query, {
      fields: ['code', 'name', 'createdAt'],
      defaultField: 'code',
    }),
  }
}

function minutesOf(timeColumn) {
  return timeColumn.getUTCHours() * 60 + timeColumn.getUTCMinutes()
}

/** The window has to agree with `crosses_midnight`, or the shift means two different things. */
function assertWindow({ startTime, endTime, crossesMidnight }, errors) {
  const start = minutesOf(startTime)
  const end = minutesOf(endTime)

  if (crossesMidnight === true) {
    if (end >= start) {
      errors.push({
        field: 'crossesMidnight',
        message: 'a crossing-midnight shift must end earlier on the clock than it starts',
      })
    }
    return
  }

  if (end <= start) {
    errors.push({ field: 'endTime', message: 'must be after "startTime" unless the shift crosses midnight' })
  }
}

/**
 * Validate a shift payload.
 *
 * `partial` is the update case, where omitted fields keep their stored values; the window rule then
 * needs the merged values, which only the service can supply, so it is checked by the service.
 */
export function validateShiftPayload(payload = {}, { partial = false } = {}) {
  const values = validatePayload(payload, SHIFT_RULES, { partial })

  if (partial !== true) {
    const errors = []
    assertWindow(values, errors)
    if (errors.length > 0) throw new ValidationError('Validation failed', errors)
  }

  return values
}

/** Validate the merged window after an update. */
export function assertShiftWindow(values) {
  const errors = []
  assertWindow(values, errors)
  if (errors.length > 0) throw new ValidationError('Validation failed', errors)
}

export function validateSchedulePayload(payload = {}, { partial = false } = {}) {
  // `days` is a nested collection, so it is taken out before the scalar rules run: otherwise the
  // unknown-field rule would reject the one field the caller is supposed to send.
  const scalars = { ...payload }
  delete scalars.days

  const values = validatePayload(scalars, WORK_SCHEDULE_RULES, { partial })

  if (Object.hasOwn(payload, 'days')) values.days = validateScheduleDays(payload.days)

  if (partial !== true && !Object.hasOwn(values, 'days')) {
    throw new ValidationError('Validation failed', [{ field: 'days', message: 'is required' }])
  }

  return values
}

/**
 * A weekly pattern: at most one row per weekday, and "working" must name a shift while "not working"
 * must not. The database CHECK says the same thing; this produces the 400 that names the weekday.
 */
export function validateScheduleDays(days) {
  if (!Array.isArray(days) || days.length === 0 || days.length > 7) {
    throw new ValidationError('Validation failed', [
      { field: 'days', message: 'must be an array of 1 to 7 weekday entries' },
    ])
  }

  const errors = []
  const seen = new Set()
  const parsed = []

  days.forEach((entry, index) => {
    if (!isPlainObject(entry)) {
      errors.push({ field: `days[${index}]`, message: 'must be an object' })
      return
    }

    const values = validatePayload(entry, SCHEDULE_DAY_RULES)
    if (seen.has(values.dayOfWeek)) {
      errors.push({ field: `days[${index}].dayOfWeek`, message: 'is repeated' })
      return
    }
    seen.add(values.dayOfWeek)

    const isWorkingDay = values.isWorkingDay ?? true
    if (isWorkingDay && typeof values.shiftId !== 'string') {
      errors.push({ field: `days[${index}].shiftId`, message: 'is required on a working day' })
    }
    if (!isWorkingDay && values.shiftId !== null && values.shiftId !== undefined) {
      errors.push({ field: `days[${index}].shiftId`, message: 'must be null on a non-working day' })
    }

    parsed.push({
      dayOfWeek: values.dayOfWeek,
      isWorkingDay,
      shiftId: isWorkingDay ? values.shiftId : null,
    })
  })

  if (errors.length > 0) throw new ValidationError('Validation failed', errors)

  return parsed
}

export function validateAssignmentPayload(payload = {}) {
  const values = validatePayload(payload, SCHEDULE_ASSIGNMENT_RULES)

  if (
    values.effectiveTo !== null &&
    values.effectiveTo !== undefined &&
    values.effectiveTo.getTime() < values.effectiveFrom.getTime()
  ) {
    throw new ValidationError('Validation failed', [
      { field: 'effectiveTo', message: 'must not be before "effectiveFrom"' },
    ])
  }

  return values
}

export function validateAssignmentClosePayload(payload = {}) {
  return validatePayload(payload, ASSIGNMENT_CLOSE_RULES)
}

export function validateHolidayPayload(payload = {}, { partial = false } = {}) {
  return validatePayload(payload, HOLIDAY_RULES, { partial })
}

export function validateHolidayListQuery(query = {}) {
  const parsed = parseListQuery(query, {
    filters: {
      branchId: { type: 'uuid' },
      holidayType: { type: 'enum', values: Object.values(HolidayType) },
      isActive: { type: 'boolean' },
    },
  })

  return {
    ...parsed,
    orderBy: parseSortQuery(query, { fields: ['holidayDate', 'name'], defaultField: 'holidayDate' }),
  }
}
