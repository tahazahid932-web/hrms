import { BUSINESS_TIMEZONE } from '../utils/businessDate.js'

/**
 * Wall-clock arithmetic for attendance (A7.2).
 *
 * A shift is defined in the organisation's timezone: "09:00–17:30" means those clock times on the
 * business date, whatever the UTC offset happens to be that day. Storing the shift as local times
 * and converting per date is the only way to keep a schedule honest across a daylight-saving
 * transition, where a fixed UTC offset would silently move everyone's start by an hour twice a year.
 *
 * Everything here is a pure function of (timezone, date, wall-clock time): nothing reads the
 * server's local timezone, and every conversion is reproducible in a test with an explicit zone.
 */

export const MINUTES_PER_DAY = 1440
const MS_PER_MINUTE = 60_000

/** `YYYY-MM-DD` → its parts, without going through `Date` in a way that could shift the day. */
export function parseIsoDate(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (match === null) throw new TypeError(`Invalid ISO date: ${isoDate}`)

  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
}

/** Calendar shift by whole days, staying on the same wall-clock date. */
export function addDays(isoDate, days) {
  const { year, month, day } = parseIsoDate(isoDate)
  const utc = new Date(Date.UTC(year, month - 1, day + days))

  return `${String(utc.getUTCFullYear()).padStart(4, '0')}-${String(utc.getUTCMonth() + 1).padStart(2, '0')}-${String(utc.getUTCDate()).padStart(2, '0')}`
}

/** ISO-8601 weekday, 1 = Monday … 7 = Sunday. */
export function isoWeekdayOf(isoDate) {
  const { year, month, day } = parseIsoDate(isoDate)
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()

  return weekday === 0 ? 7 : weekday
}

/** Whole calendar days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from, to) {
  const start = parseIsoDate(from)
  const end = parseIsoDate(to)

  const startUtc = Date.UTC(start.year, start.month - 1, start.day)
  const endUtc = Date.UTC(end.year, end.month - 1, end.day)

  return Math.round((endUtc - startUtc) / (MINUTES_PER_DAY * MS_PER_MINUTE))
}

/** Every date in `[from, to]`, inclusive. */
export function eachDate(from, to) {
  const dates = []
  for (let offset = 0; offset <= daysBetween(from, to); offset += 1) dates.push(addDays(from, offset))

  return dates
}

export function isValidIsoDate(isoDate) {
  if (typeof isoDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false

  const { year, month, day } = parseIsoDate(isoDate)
  const utc = new Date(Date.UTC(year, month - 1, day))

  return (
    utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day
  )
}

function zoneOffsetMs(timeZone, instant) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })

  const parts = {}
  for (const part of formatter.formatToParts(instant)) parts[part.type] = part.value

  // `hour12: false` can render midnight as 24 in some ICU versions.
  const hour = parts.hour === '24' ? '00' : parts.hour
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(hour),
    Number(parts.minute),
    Number(parts.second),
  )

  return asUtc - Math.floor(instant.getTime() / 1000) * 1000
}

/**
 * The instant at which the wall clock in `timeZone` reads the given local date and time.
 *
 * Both daylight-saving irregularities are handled explicitly:
 *
 * - **Ambiguous local time** (clocks go back, so 01:30 happens twice): the earlier instant is
 *   returned. A punch at the first 01:30 and a punch at the second are therefore different, which
 *   is what the person experienced.
 * - **Non-existent local time** (clocks jump forward, so 02:30 never happens): the first instant
 *   after the gap is returned. A shift that starts inside the gap starts when the clock resumes
 *   rather than an hour earlier.
 *
 * @param {{ year: number, month: number, day: number, hour?: number, minute?: number }} local
 * @param {{ timeZone?: string }} [options]
 * @returns {Date}
 */
export function zonedWallClockToInstant(local, { timeZone = BUSINESS_TIMEZONE } = {}) {
  const { year, month, day, hour = 0, minute = 0 } = local
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute)

  const firstOffset = zoneOffsetMs(timeZone, new Date(localAsUtc))
  const firstCandidate = localAsUtc - firstOffset

  const secondOffset = zoneOffsetMs(timeZone, new Date(firstCandidate))
  if (secondOffset === firstOffset) return new Date(firstCandidate)

  const secondCandidate = localAsUtc - secondOffset
  const thirdOffset = zoneOffsetMs(timeZone, new Date(secondCandidate))
  if (thirdOffset === secondOffset) return new Date(secondCandidate)

  // Neither candidate reproduces the requested wall clock: the time falls in a gap.
  return new Date(Math.max(firstCandidate, secondCandidate))
}

/** A `@db.Time` column as `{ hour, minute }`, read from the UTC parts Prisma returns. */
export function wallClockOfTimeColumn(value) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new TypeError('Expected a Date for a time column')
  }

  return { hour: value.getUTCHours(), minute: value.getUTCMinutes() }
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isValidWallClock(value) {
  return typeof value === 'string' && TIME_PATTERN.test(value)
}

export function wallClockToObject(value) {
  const match = TIME_PATTERN.exec(value)
  if (match === null) throw new TypeError(`Invalid wall-clock time: ${value}`)

  return { hour: Number(match[1]), minute: Number(match[2]) }
}

export function wallClockToMinutes(value) {
  const { hour, minute } = wallClockToObject(value)

  return hour * 60 + minute
}

/**
 * Length of a shift window in wall-clock minutes, independent of any DST transition inside it.
 *
 * A 22:00–06:00 shift is 480 minutes whether or not the clocks changed that night: the schedule is
 * a wall-clock promise, so the half-day threshold must not move when the day is 23 or 25 hours long.
 */
export function windowMinutes(startTime, endTime, crossesMidnight) {
  const start = wallClockToMinutes(startTime)
  const end = wallClockToMinutes(endTime)

  if (crossesMidnight === true) return MINUTES_PER_DAY - start + end
  if (end > start) return end - start

  // Defensive: a stored shift that disagrees with its flag still yields a sane positive window.
  return MINUTES_PER_DAY - start + end
}

export function minutesBetween(earlier, later) {
  return Math.round((later.getTime() - earlier.getTime()) / MS_PER_MINUTE)
}
