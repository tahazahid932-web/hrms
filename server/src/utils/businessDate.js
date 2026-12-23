import { env } from '../config/env.js'

/**
 * The business date for effective-dated transitions (A6).
 *
 * A transition is effective "today" in the organisation's business timezone, not in whatever
 * timezone the server process happens to run in. Two servers in different regions must agree on
 * which day it is, and a container started with `TZ=UTC` must not silently answer a different date
 * from the one an administrator in the operating timezone sees.
 *
 * `BUSINESS_TIMEZONE` is an IANA zone name. It defaults to `UTC` so the behaviour is explicit and
 * reproducible rather than dependent on the host. It is read and validated once, in
 * `config/env.js`, so an unknown name fails at startup instead of inside a formatter.
 *
 * Dates travel as `YYYY-MM-DD` strings and as `Date` objects at UTC midnight, which is how the
 * shared validator (`type: 'date'`) and Prisma's `@db.Date` columns already behave. Nothing here
 * reads the local timezone.
 */

export const BUSINESS_TIMEZONE = env.businessTimezone

const dateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/**
 * The current date in the business timezone, as `YYYY-MM-DD`.
 *
 * @param {Date} [now] instant to read, injectable for tests
 * @returns {string}
 */
export function businessToday(now = new Date()) {
  const parts = dateFormatter.formatToParts(now)
  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value

  if (year === undefined || month === undefined || day === undefined) {
    throw new Error(`Cannot resolve the business date in timezone ${BUSINESS_TIMEZONE}`)
  }

  return `${year}-${month}-${day}`
}

/**
 * The calendar date of a validated `@db.Date` value, as `YYYY-MM-DD`.
 *
 * The shared validator returns UTC midnight, so the UTC date is the calendar date the client sent.
 *
 * @param {Date} date
 * @returns {string}
 */
export function isoDateOf(date) {
  if (Number.isNaN(date.getTime())) throw new TypeError('Invalid date')

  const year = String(date.getUTCFullYear()).padStart(4, '0')
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}
