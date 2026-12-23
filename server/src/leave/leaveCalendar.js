import { eachDate, isoWeekdayOf } from '../attendance/businessTime.js'
import { dateColumnValue } from '../attendance/schedulePlan.js'
import { isoDateOf } from '../utils/businessDate.js'
import { ValidationError } from '../utils/AppError.js'

/**
 * Leave calendar resolution (LM-4, LD-29).
 *
 * A leave duration is only meaningful against the employee's actual working pattern: the weekly
 * offs come from the work schedule assigned on each date, and the holidays from `org_holiday`
 * (global rows plus the employee's branch). Nothing here duplicates the A7 schedule model.
 *
 * **No silent seven-day week.** When a date inside the range has no schedule assignment, the
 * calculation is refused with a message naming the date, unless the deployment has explicitly
 * configured an establishment default (`LEAVE_FALLBACK_WEEKLY_OFF_DAYS`). Treating every date as a
 * working day would charge an employee for weekends and public holidays.
 */

export const CALENDAR_SOURCE = Object.freeze({
  SCHEDULE: 'SCHEDULE',
  FALLBACK: 'FALLBACK',
})

function covers(assignment, isoDate) {
  const date = dateColumnValue(isoDate).getTime()
  const from = dateColumnValue(isoDateOf(assignment.effectiveFrom)).getTime()
  const to = assignment.effectiveTo ? dateColumnValue(isoDateOf(assignment.effectiveTo)).getTime() : Infinity

  return date >= from && date <= to
}

function patternOf(days, scheduleId) {
  const pattern = new Map()
  for (const day of days) {
    if (day.workScheduleId !== scheduleId) continue
    pattern.set(day.dayOfWeek, day.isWorkingDay === true && day.shiftId != null)
  }

  return pattern
}

/**
 * Resolve the calendar for a range.
 *
 * Returns a `calendar` with the same shape `buildLeaveDays` expects, plus the dates it derived from
 * a fallback week (so a caller can warn) and the working dates, which entitlement pro-rating needs.
 */
export async function resolveLeaveCalendar(db, { employee, from, to, fallbackWeeklyOffDays = [] }) {
  const dates = eachDate(from, to)

  const assignments = await db.scheduleAssignment.findMany({
    where: {
      employeeId: employee.id,
      effectiveFrom: { lte: dateColumnValue(to) },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: dateColumnValue(from) } }],
    },
    orderBy: { effectiveFrom: 'desc' },
    select: { id: true, workScheduleId: true, effectiveFrom: true, effectiveTo: true },
  })

  const scheduleIds = [...new Set(assignments.map((assignment) => assignment.workScheduleId))]
  const days =
    scheduleIds.length === 0
      ? []
      : await db.workScheduleDay.findMany({
          where: { workScheduleId: { in: scheduleIds } },
          select: { workScheduleId: true, dayOfWeek: true, isWorkingDay: true, shiftId: true },
        })

  const holidays = await db.holiday.findMany({
    where: {
      isActive: true,
      holidayDate: { gte: dateColumnValue(from), lte: dateColumnValue(to) },
      OR: [{ branchId: null }, { branchId: employee.branchId ?? null }],
    },
    select: { holidayDate: true },
  })

  const holidayDates = new Set(holidays.map((holiday) => isoDateOf(holiday.holidayDate)))
  const weeklyOffByDate = new Map()
  const unassignedDates = []
  const fallbackDates = []

  for (const date of dates) {
    const assignment = assignments.find((candidate) => covers(candidate, date))

    if (assignment === undefined) {
      if (fallbackWeeklyOffDays.length === 0) {
        unassignedDates.push(date)
        continue
      }
      weeklyOffByDate.set(date, fallbackWeeklyOffDays.includes(isoWeekdayOf(date)))
      fallbackDates.push(date)
      continue
    }

    const pattern = patternOf(days, assignment.workScheduleId)
    // A date the schedule does not list is a weekly off, matching A7's derivation.
    const working = pattern.get(isoWeekdayOf(date)) === true
    weeklyOffByDate.set(date, !working)
  }

  if (unassignedDates.length > 0) {
    throw new ValidationError('Validation failed', [
      {
        field: 'startDate',
        message: `no work schedule assignment covers ${unassignedDates[0]}, so the leave duration cannot be calculated`,
      },
    ])
  }

  const calendar = Object.freeze({
    holidayDates,
    isHoliday: (isoDate) => holidayDates.has(isoDate),
    isWeeklyOff: (isoDate) => weeklyOffByDate.get(isoDate) === true,
    isWorkingDay: (isoDate) =>
      !holidayDates.has(isoDate) && weeklyOffByDate.get(isoDate) !== true,
  })

  return {
    calendar,
    dates,
    holidayDates,
    workingDates: dates.filter((date) => calendar.isWorkingDay(date)),
    usedFallback: fallbackDates.length > 0,
    fallbackDates,
    source: fallbackDates.length > 0 ? CALENDAR_SOURCE.FALLBACK : CALENDAR_SOURCE.SCHEDULE,
  }
}

/** Working dates in one calendar month, used to pro-rate an accrual in working-day units. */
export async function workingDatesInMonth(db, { employee, year, month, fallbackWeeklyOffDays = [] }) {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const from = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`
  const to = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`

  const { workingDates } = await resolveLeaveCalendar(db, {
    employee,
    from,
    to,
    fallbackWeeklyOffDays,
  })

  return workingDates
}
