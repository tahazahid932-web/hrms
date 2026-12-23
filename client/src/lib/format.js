/**
 * Formatting, as functions rather than components.
 *
 * Two kinds of date reach the client and they must not be mixed:
 *
 * - a **business date** is a `YYYY-MM-DD` string in the organisation's timezone. It is rendered as
 *   written, from UTC parts, so a browser west of the business's zone cannot show the day before;
 * - an **instant** is an ISO timestamp with an offset. It is rendered in the viewer's own zone,
 *   which is why two people can see different clock times for the same event.
 */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A business date (`YYYY-MM-DD`) as `23 Dec 2026`. Never shifts across a timezone. */
export function formatBusinessDate(value) {
  if (typeof value !== 'string') return DASH
  const match = DATE_ONLY.exec(value.trim())
  if (match === null) return DASH

  const [, year, month, day] = match
  const monthIndex = Number(month) - 1
  if (monthIndex < 0 || monthIndex > 11) return DASH

  return `${Number(day)} ${MONTHS[monthIndex]} ${year}`
}

/**
 * The `YYYY-MM-DD` part of a value that should be a business date.
 *
 * Some endpoints return a `date` column as an ISO instant at UTC midnight (`2026-12-18T00:00:00.000Z`)
 * and others as the `YYYY-MM-DD` string. Both name the same day, and a screen that printed the first
 * form through `formatBusinessDate` would show a dash where a date belongs.
 */
export function businessDatePart(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (DATE_ONLY.test(trimmed)) return trimmed

  const match = /^(\d{4})-(\d{2})-(\d{2})T/.exec(trimmed)
  return match === null ? null : `${match[1]}-${match[2]}-${match[3]}`
}

/** An instant as a local date and time, for example `23 Dec 2026, 10:04`. */
export function formatInstant(value) {
  if (value === null || value === undefined || value === '') return DASH

  const date = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(date.getTime())) return DASH

  try {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date)
  } catch {
    return DASH
  }
}

/**
 * An ISO timestamp as `YYYY-MM-DD`, or `null`.
 *
 * A Prisma `@db.Date` column arrives as `2024-01-02T00:00:00.000Z`, not as `2024-01-02`. This is the
 * one conversion from that shape to the business date the rest of the client compares and renders.
 */
export function isoDate(value) {
  if (typeof value !== 'string' || value.trim() === '') return null
  const date = new Date(value.trim())
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString().slice(0, 10)
}

/** A timestamp as `YYYY-MM-DD HH:MM`, in the reader's own zone. */
export function isoDateTime(value) {
  if (typeof value !== 'string' || value.trim() === '') return null
  const date = new Date(value.trim())
  if (Number.isNaN(date.getTime())) return null
  return `${date.toISOString().slice(0, 10)} ${date.toISOString().slice(11, 16)}`
}

/** A wall-clock time such as a shift start, rendered exactly as stored (`09:00`). */
export function formatTimeOfDay(value) {
  if (typeof value !== 'string') return DASH
  const match = /^(\d{2}):(\d{2})/.exec(value.trim())
  if (match === null) return DASH
  return `${match[1]}:${match[2]}`
}

/** Minutes as `8h 15m`, or `45m` under an hour. */
export function formatDuration(minutes) {
  if (typeof minutes !== 'number' || Number.isNaN(minutes) || minutes < 0) return DASH

  const whole = Math.round(minutes)
  const hours = Math.floor(whole / 60)
  const rest = whole % 60

  if (hours === 0) return `${rest}m`
  if (rest === 0) return `${hours}h`
  return `${hours}h ${rest}m`
}

/** A day count as `1 day` / `3 days`, without inventing precision it does not have. */
export function formatDays(value) {
  if (typeof value !== 'number' || Number.isNaN(value)) return DASH
  const rounded = Math.round(value * 100) / 100
  const label = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2)
  return rounded === 1 ? '1 day' : `${label} days`
}

/** A count with the viewer's group separators; `null` is shown as a dash, never as zero. */
export function formatCount(value) {
  if (typeof value !== 'number' || Number.isNaN(value)) return DASH
  try {
    return new Intl.NumberFormat('en-GB').format(value)
  } catch {
    return String(value)
  }
}

/** A percentage already expressed as a number, for example `87.5` → `87.5%`. */
export function formatPercent(value, fractionDigits = 1) {
  if (typeof value !== 'number' || Number.isNaN(value)) return DASH
  return `${value.toFixed(fractionDigits)}%`
}

export const DASH = '—'

export default {
  DASH,
  formatBusinessDate,
  isoDate,
  isoDateTime,
  formatCount,
  formatDays,
  formatDuration,
  formatInstant,
  formatPercent,
  formatTimeOfDay,
}
