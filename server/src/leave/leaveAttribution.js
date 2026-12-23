import { roundDays } from './leaveDays.js'

/**
 * Calendar-year attribution for leave (LM-R2 §5.3).
 *
 * A balance is kept per employee, type and *year*, so a request that crosses 31 December has to be
 * charged to both years. The per-day snapshots written at creation (`leave_application_day`) are the
 * authority: they already know which days are working days and which are half days, so summing them
 * by year is exact. Imported applications with no day rows fall back to a proportional split of
 * `totalDays` over the calendar-day overlap, with the last year taking the rounding remainder so the
 * parts always add up to the whole.
 */

export function yearOfIso(value) {
  return Number(String(value).slice(0, 4))
}

/** First and last instant of a calendar year, as the `Date` values the queries compare against. */
export function yearBounds(periodYear) {
  return { from: new Date(Date.UTC(periodYear, 0, 1)), to: new Date(Date.UTC(periodYear, 11, 31)) }
}

function isoOf(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).slice(0, 10)
}

function inclusiveDaysBetween(fromIso, toIso) {
  const from = Date.parse(`${fromIso}T00:00:00.000Z`)
  const to = Date.parse(`${toIso}T00:00:00.000Z`)
  return Math.floor((to - from) / 86_400_000) + 1
}

/** Every calendar year a range touches, ascending. */
export function yearsSpanned(startDate, endDate) {
  const first = yearOfIso(isoOf(startDate))
  const last = yearOfIso(isoOf(endDate))
  const years = []

  for (let year = first; year <= last; year += 1) years.push(year)

  return years
}

/**
 * Allocate a known total across the years a range touches, proportional to calendar-day overlap.
 *
 * Only used when the per-day snapshots are unavailable. The remainder goes to the final year so the
 * allocation is exact: the parts always sum to `totalDays`.
 */
export function allocateRangeByYear({ startDate, endDate, totalDays }) {
  const startIso = isoOf(startDate)
  const endIso = isoOf(endDate)
  const years = yearsSpanned(startIso, endIso)
  const total = roundDays(Number(totalDays))

  if (years.length === 1) return { [years[0]]: total }

  const span = inclusiveDaysBetween(startIso, endIso)
  const allocation = {}
  let assigned = 0

  years.forEach((year, index) => {
    const last = index === years.length - 1
    if (last) {
      allocation[year] = roundDays(total - assigned)
      return
    }

    const bounds = yearBounds(year)
    const segmentStart = startIso > isoOf(bounds.from) ? startIso : isoOf(bounds.from)
    const segmentEnd = endIso < isoOf(bounds.to) ? endIso : isoOf(bounds.to)
    const share = span === 0 ? 0 : roundDays((total * inclusiveDaysBetween(segmentStart, segmentEnd)) / span)

    allocation[year] = share
    assigned = roundDays(assigned + share)
  })

  return allocation
}

/**
 * Allocate an application to years using its day snapshots when it has them.
 *
 * `days` is `[{ leaveDate, days }]`. Days outside the application range are ignored, which keeps a
 * corrupt or hand-edited snapshot from moving balance into an unrelated year.
 */
export function allocateApplicationByYear({ startDate, endDate, totalDays, days = [] }) {
  if (!Array.isArray(days) || days.length === 0) {
    return allocateRangeByYear({ startDate, endDate, totalDays })
  }

  const allocation = {}

  for (const day of days) {
    const year = yearOfIso(isoOf(day.leaveDate))
    allocation[year] = roundDays((allocation[year] ?? 0) + Number(day.days ?? 0))
  }

  return allocation
}

/** The part of an allocation that belongs to one year. */
export function daysInYear(allocation, periodYear) {
  return roundDays(Number(allocation?.[periodYear] ?? 0))
}
