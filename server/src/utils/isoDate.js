/**
 * ISO calendar-date formatting for `@db.Date` values.
 *
 * Pure: it reads the UTC parts of a `Date` and nothing else, so it is safe to import from a module
 * that has no server configuration — `validation/attendance.validation.js`, which the client's
 * contract tests import, relies on that. Business-timezone resolution lives in `businessDate.js`.
 */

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
