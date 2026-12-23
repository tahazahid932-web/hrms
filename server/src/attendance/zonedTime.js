import { BUSINESS_TIMEZONE } from '../utils/businessDate.js'

/**
 * Wall-clock to instant conversion in a named timezone.
 *
 * Split out of `businessTime.js` so that module stays dependency-free: it is imported, through
 * `validation/attendance.validation.js`, by client contract tests that run without server
 * configuration. Only this file needs the configured business timezone — and only as a default,
 * since every caller in the services passes an explicit zone.
 */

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
