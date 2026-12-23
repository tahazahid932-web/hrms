import { eachDate, isValidIsoDate, isoWeekdayOf } from '../attendance/businessTime.js'
import { ValidationError } from '../utils/AppError.js'

/**
 * Leave day arithmetic (LM-1 groundwork).
 *
 * Pure functions: no database, no policy table, no clock. The caller supplies the calendar — which
 * weekdays are off and which dates are holidays — because both are configuration that already
 * exists (`att_work_schedule_day`, `org_holiday`) and must not be duplicated here.
 *
 * The rules encoded are arithmetic and consistency, not company policy:
 *
 * - a leave day exists only on a working date; holidays and weekly offs are skipped and reported;
 * - asking for a portion on a non-working date is an error, not a silent skip, because the caller
 *   computed a duration the employee would not actually get;
 * - days are summed in half-day units and rounded to two decimals, matching `numeric(5,2)`.
 */

export const DAY_PORTION = Object.freeze({
  FULL: 'FULL',
  HALF_AM: 'HALF_AM',
  HALF_PM: 'HALF_PM',
})

export const DAY_PORTION_VALUES = Object.freeze(Object.values(DAY_PORTION))

const PORTION_DAYS = Object.freeze({
  [DAY_PORTION.FULL]: 1,
  [DAY_PORTION.HALF_AM]: 0.5,
  [DAY_PORTION.HALF_PM]: 0.5,
})

export const SKIP_REASON = Object.freeze({
  HOLIDAY: 'HOLIDAY',
  WEEKLY_OFF: 'WEEKLY_OFF',
})

/** Days represented by one portion. Throws for a value the enum does not contain. */
export function portionDays(portion) {
  const days = PORTION_DAYS[portion]
  if (days === undefined) throw new TypeError(`Unknown day portion: ${portion}`)

  return days
}

/** Two-decimal rounding, matching the `numeric(5,2)` columns. */
export function roundDays(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function toIsoDateString(value) {
  if (typeof value === 'string') return value
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10)

  throw new TypeError('A holiday date must be a YYYY-MM-DD string or a Date')
}

/**
 * Build a calendar predicate from configuration.
 *
 * `weeklyOffDays` is a set of ISO weekdays (1 = Monday … 7 = Sunday) taken from the employee's
 * working pattern. `holidays` accepts `YYYY-MM-DD` strings or rows with a `holidayDate` that is a
 * string or a `Date`, so a Prisma row and a test fixture both work.
 */
export function createCalendar({ weeklyOffDays = [], holidays = [] } = {}) {
  const offDays = new Set(weeklyOffDays.map(Number))
  const holidayDates = new Set(
    holidays.map((holiday) =>
      typeof holiday === 'string' ? holiday : toIsoDateString(holiday.holidayDate),
    ),
  )

  return Object.freeze({
    weeklyOffDays: offDays,
    holidayDates,
    isHoliday: (isoDate) => holidayDates.has(isoDate),
    isWeeklyOff: (isoDate) => offDays.has(isoWeekdayOf(isoDate)),
    isWorkingDay: (isoDate) => !holidayDates.has(isoDate) && !offDays.has(isoWeekdayOf(isoDate)),
  })
}

function assertDate(value, field) {
  if (!isValidIsoDate(value)) {
    throw new ValidationError('Validation failed', [
      { field, message: 'must be a date in YYYY-MM-DD format' },
    ])
  }
}

/**
 * Turn a request range into the day rows it would store.
 *
 * `portions` maps `YYYY-MM-DD` to a `DAY_PORTION`; a date without an entry is a full day. The
 * result separates the days the employee actually takes (`days`) from the dates the range covers
 * but which are not working days (`skipped`) so a caller can explain the duration to the user.
 */
export function buildLeaveDays({ from, to, portions = {}, calendar }) {
  assertDate(from, 'startDate')
  assertDate(to, 'endDate')

  if (!calendar) throw new TypeError('buildLeaveDays requires a calendar')
  if (from > to) {
    throw new ValidationError('Validation failed', [
      { field: 'startDate', message: 'must not be after "endDate"' },
    ])
  }

  const dates = eachDate(from, to)
  const known = new Set(dates)

  for (const [date, portion] of Object.entries(portions)) {
    assertDate(date, 'days')
    if (!known.has(date)) {
      throw new ValidationError('Validation failed', [
        { field: 'days', message: `${date} is outside the requested range` },
      ])
    }
    if (!DAY_PORTION_VALUES.includes(portion)) {
      throw new ValidationError('Validation failed', [
        { field: 'days', message: `${date} has an unknown day portion` },
      ])
    }
  }

  const days = []
  const skipped = []

  for (const date of dates) {
    if (!calendar.isWorkingDay(date)) {
      if (Object.hasOwn(portions, date)) {
        throw new ValidationError('Validation failed', [
          {
            field: 'days',
            message: `${date} is not a working day, so it cannot carry a leave portion`,
          },
        ])
      }

      skipped.push({
        leaveDate: date,
        reason: calendar.isHoliday(date) ? SKIP_REASON.HOLIDAY : SKIP_REASON.WEEKLY_OFF,
      })
      continue
    }

    const dayPortion = portions[date] ?? DAY_PORTION.FULL
    days.push({ leaveDate: date, dayPortion, days: portionDays(dayPortion), isWorkingDay: true })
  }

  return { days, skipped, totalDays: totalDays(days) }
}

/** Sum of day rows, rounded once at the end so halves do not accumulate float error. */
export function totalDays(days) {
  return roundDays(days.reduce((total, day) => total + Number(day.days), 0))
}

/**
 * Whether a range contains at least one working day. A request made entirely of holidays and
 * weekly offs would cost nothing and produce no attendance change, so callers refuse it.
 */
export function hasWorkingDay({ from, to, calendar }) {
  return eachDate(from, to).some((date) => calendar.isWorkingDay(date))
}
