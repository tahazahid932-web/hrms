import { minutesBetween, windowMinutes } from './businessTime.js'

/**
 * Attendance derivation (A7.2) — pure, database-free, and the only place that decides a status.
 *
 * The approved rules are enforced here rather than in a controller or a query:
 *
 * - **BD-02** — seven statuses. `MISSING_PUNCH` is distinct from `ABSENT`.
 * - **BD-03** — a missing punch is never absence. One punch yields `MISSING_PUNCH` with zero worked
 *   minutes; `ABSENT` is only ever written by absence finalization, which is an explicit
 *   administrative act (A7.5).
 * - **BD-05** — a half day is measured against `(scheduledMinutes - breakMinutes) / 2`, using
 *   wall-clock scheduled minutes so a daylight-saving night does not move the threshold.
 *
 * `deriveAttendance` returns `status: null` for a scheduled day with no punches: the record does not
 * exist yet, and the caller must not invent `ABSENT` from silence.
 */

export const ATTENDANCE_STATUS = Object.freeze({
  PRESENT: 'PRESENT',
  LATE: 'LATE',
  ABSENT: 'ABSENT',
  HALF_DAY: 'HALF_DAY',
  WEEKLY_OFF: 'WEEKLY_OFF',
  HOLIDAY: 'HOLIDAY',
  MISSING_PUNCH: 'MISSING_PUNCH',
})

/** Statuses that require exactly two punches, and the two that require one. */
export const TWO_PUNCH_STATUSES = Object.freeze([
  ATTENDANCE_STATUS.PRESENT,
  ATTENDANCE_STATUS.LATE,
  ATTENDANCE_STATUS.HALF_DAY,
])
export const ONE_PUNCH_STATUSES = Object.freeze([ATTENDANCE_STATUS.MISSING_PUNCH])
export const NO_PUNCH_STATUSES = Object.freeze([
  ATTENDANCE_STATUS.ABSENT,
  ATTENDANCE_STATUS.WEEKLY_OFF,
  ATTENDANCE_STATUS.HOLIDAY,
])

/** Minutes of expected work for a shift: the window minus the unpaid break. */
export function expectedWorkMinutes(shift) {
  if (shift === null || shift === undefined) return null

  return windowMinutes(
    formatTimeColumn(shift.startTime),
    formatTimeColumn(shift.endTime),
    shift.crossesMidnight === true,
  ) - Math.max(0, shift.breakMinutes ?? 0)
}

/** BD-05: `(scheduledMinutes - breakMinutes) / 2`, floored to a whole minute. */
export function halfDayThreshold(shift) {
  const expected = expectedWorkMinutes(shift)

  return expected === null ? null : Math.floor(expected / 2)
}

function formatTimeColumn(value) {
  if (typeof value === 'string') return value.length === 5 ? value : value.slice(0, 5)

  const hour = String(value.getUTCHours()).padStart(2, '0')
  const minute = String(value.getUTCMinutes()).padStart(2, '0')

  return `${hour}:${minute}`
}

export function punchCountOf({ firstClockInAt, lastClockOutAt }) {
  let count = 0
  if (firstClockInAt !== null && firstClockInAt !== undefined) count += 1
  if (lastClockOutAt !== null && lastClockOutAt !== undefined) count += 1

  return count
}

/**
 * Derive everything a record can be derived from.
 *
 * @param {object} input
 * @param {object|null} input.shift the shift the day is scheduled against, or null
 * @param {Date|null} input.scheduledStart
 * @param {Date|null} input.scheduledEnd
 * @param {Date|null} input.firstClockInAt
 * @param {Date|null} input.lastClockOutAt
 * @param {boolean} [input.isHoliday]
 * @param {boolean} [input.isWeeklyOff]
 * @returns {{
 *   status: string|null, workedMinutes: number, breakMinutes: number,
 *   lateMinutes: number, earlyDepartureMinutes: number
 * }}
 */
export function deriveAttendance({
  shift = null,
  scheduledStart = null,
  scheduledEnd = null,
  firstClockInAt = null,
  lastClockOutAt = null,
  isHoliday = false,
  isWeeklyOff = false,
} = {}) {
  const punches = punchCountOf({ firstClockInAt, lastClockOutAt })

  if (punches === 0) {
    // No punch is not evidence of absence. A holiday or a weekly off is a fact about the calendar,
    // so those two statuses are safe to state; anything else waits for finalization.
    const status = isHoliday ? ATTENDANCE_STATUS.HOLIDAY : isWeeklyOff ? ATTENDANCE_STATUS.WEEKLY_OFF : null

    return { status, workedMinutes: 0, breakMinutes: 0, lateMinutes: 0, earlyDepartureMinutes: 0 }
  }

  if (punches === 1) {
    return {
      status: ATTENDANCE_STATUS.MISSING_PUNCH,
      workedMinutes: 0,
      breakMinutes: 0,
      lateMinutes: 0,
      earlyDepartureMinutes: 0,
    }
  }

  const spanMinutes = Math.max(0, minutesBetween(firstClockInAt, lastClockOutAt))
  const shiftBreak = Math.max(0, shift?.breakMinutes ?? 0)
  const breakMinutes = Math.min(shiftBreak, spanMinutes)
  const workedMinutes = Math.max(0, spanMinutes - breakMinutes)

  const graceMinutes = Math.max(0, shift?.graceMinutes ?? 0)

  const lateMinutes =
    scheduledStart === null
      ? 0
      : Math.max(
          0,
          Math.ceil((firstClockInAt.getTime() - (scheduledStart.getTime() + graceMinutes * 60_000)) / 60_000),
        )

  const earlyDepartureMinutes =
    scheduledEnd === null
      ? 0
      : Math.max(
          0,
          Math.ceil((scheduledEnd.getTime() - graceMinutes * 60_000 - lastClockOutAt.getTime()) / 60_000),
        )

  const halfDay = halfDayThreshold(shift)
  const isHalfDay = halfDay !== null && workedMinutes < halfDay

  const status = isHalfDay
    ? ATTENDANCE_STATUS.HALF_DAY
    : lateMinutes > 0
      ? ATTENDANCE_STATUS.LATE
      : ATTENDANCE_STATUS.PRESENT

  return { status, workedMinutes, breakMinutes, lateMinutes, earlyDepartureMinutes }
}

/**
 * May a manually requested status be stored with the punches on the record?
 *
 * The database CHECK ties the status to the punch count, so refusing here turns a would-be
 * constraint violation into a clear 409 instead of a 500 from the driver.
 */
export function statusAcceptsPunches(status, punches) {
  if (TWO_PUNCH_STATUSES.includes(status)) return punches === 2
  if (ONE_PUNCH_STATUSES.includes(status)) return punches === 1
  if (NO_PUNCH_STATUSES.includes(status)) return punches === 0

  return false
}
