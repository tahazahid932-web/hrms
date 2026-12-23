import { roundDays } from './leaveDays.js'

/**
 * Entitlement and accrual arithmetic (LM-5).
 *
 * Pure functions, no database and no clock. Three rules are encoded here because they are
 * arithmetic rather than policy:
 *
 * 1. **Monthly in arrears** (approved LD-02). The accrual for month `M` is credited after `M`
 *    ends, so nobody spends days for a month they have not worked. `accrualPeriodFor(runMonth)`
 *    therefore returns the *previous* month.
 * 2. **First and final employment month are pro-rated** by the policy's own unit: calendar days
 *    for `CALENDAR_DAY`, scheduled working days for `WORKING_DAY`.
 * 3. **No advance credit.** An employee hired mid-month gets the employed fraction, never a
 *    full month.
 */

export const MS_PER_DAY = 86_400_000

/** The month a run executed in `runMonth` accrues for: one month earlier. */
export function accrualPeriodFor(runMonth) {
  const year = runMonth.month === 1 ? runMonth.year - 1 : runMonth.year
  const month = runMonth.month === 1 ? 12 : runMonth.month - 1

  return { year, month }
}

/** `{ year, month }` from an ISO date. */
export function monthOf(isoDate) {
  return { year: Number(isoDate.slice(0, 4)), month: Number(isoDate.slice(5, 7)) }
}

/** The last calendar day of a month, as a number. */
export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** ISO date of the first day of a month. */
export function firstOfMonth(year, month) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`
}

/** ISO date of the last day of a month. */
export function lastOfMonth(year, month) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(daysInMonth(year, month)).padStart(2, '0')}`
}

/** The employment window clipped to a month; `null` when the employment does not touch it. */
export function employedWindowInMonth({ year, month, hireDate, terminationDate }) {
  const monthStart = firstOfMonth(year, month)
  const monthEnd = lastOfMonth(year, month)
  const start = hireDate > monthStart ? hireDate : monthStart
  const end = terminationDate !== null && terminationDate !== undefined && terminationDate < monthEnd
    ? terminationDate
    : monthEnd

  if (start > end) return null

  return { start, end }
}

/** Whole calendar days in `[start, end]`, inclusive. */
export function inclusiveDays(start, end) {
  const from = new Date(`${start}T00:00:00.000Z`).getTime()
  const to = new Date(`${end}T00:00:00.000Z`).getTime()

  return Math.round((to - from) / MS_PER_DAY) + 1
}

/**
 * The fraction of a month the employment covered.
 *
 * `workingDatesInMonth` and `employedWorkingDates` are only used in working-day units; a caller
 * that does not have them passes the calendar counts and the fraction is computed from calendar
 * days, which is the documented fallback rather than a silent assumption.
 */
export function prorationFraction({
  unit,
  employedDays,
  calendarDays,
  employedWorkingDays = null,
  workingDaysInMonth = null,
}) {
  if (employedDays >= calendarDays) return 1

  if (
    unit === 'WORKING_DAY' &&
    workingDaysInMonth !== null &&
    workingDaysInMonth > 0 &&
    employedWorkingDays !== null
  ) {
    return Math.min(1, employedWorkingDays / workingDaysInMonth)
  }

  return calendarDays === 0 ? 0 : Math.min(1, employedDays / calendarDays)
}

/**
 * Days to credit for one month.
 *
 * The granted entitlement is converted to a monthly rate so a policy only has to state a yearly
 * figure; `accrualAmount` overrides that when a company grants a flat monthly amount.
 */
export function monthlyAccrualDays({ policy, fraction }) {
  const configured = Number(policy.accrualAmount)

  return roundDays(configured * fraction)
}

/** Carry-forward for a closing year, capped by the policy. Never more than what is left. */
export function carryForwardDays({ remainingDays, policy }) {
  const limit =
    policy.carryForwardLimitDays === null || policy.carryForwardLimitDays === undefined
      ? 0
      : Number(policy.carryForwardLimitDays)

  return roundDays(Math.max(0, Math.min(Number(remainingDays), limit)))
}

/** The instant a carried-forward day expires: `carryForwardExpiryMonths` after the period start. */
export function carryForwardExpiryDate({ periodYear, policy }) {
  const months = policy.carryForwardExpiryMonths

  if (months === null || months === undefined || months <= 0) return null

  const date = new Date(Date.UTC(periodYear + 1, months - 1, 1))

  return date.toISOString().slice(0, 10)
}

/** True for a month that ended before `today`, which is the in-arrears test. */
export function monthHasEnded({ year, month }, today) {
  return lastOfMonth(year, month) < today
}
