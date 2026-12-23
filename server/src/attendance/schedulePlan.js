import { BUSINESS_TIMEZONE } from '../utils/businessDate.js'
import {
  addDays,
  isoWeekdayOf,
  parseIsoDate,
  wallClockOfTimeColumn,
  windowMinutes,
} from './businessTime.js'
import { zonedWallClockToInstant } from './zonedTime.js'

/**
 * Schedule resolution for one employee and one business date (A7.2).
 *
 * The day is described by four independent facts, and they are resolved in a fixed order so the
 * answer is reproducible:
 *
 * 1. the schedule assignment in force on that date (effective-dated, overlap-free by constraint);
 * 2. the weekday row of that schedule — no row, or a row that is not a working day, means an off day;
 * 3. the shift on that row, which supplies the window, break and grace;
 * 4. whether the date is a public holiday for the employee's branch.
 *
 * An employee with no assignment is *unscheduled*, not absent: finalization only ever considers
 * employees who were expected to work, so an unassigned employee must never produce an `ABSENT` row.
 */

export const PLAN_REASON = Object.freeze({
  NO_ASSIGNMENT: 'NO_ASSIGNMENT',
  WEEKLY_OFF: 'WEEKLY_OFF',
  SHIFT_UNAVAILABLE: 'SHIFT_UNAVAILABLE',
})

const ASSIGNMENT_SELECT = Object.freeze({
  id: true,
  workScheduleId: true,
  effectiveFrom: true,
  effectiveTo: true,
})

const DAY_SELECT = Object.freeze({ id: true, dayOfWeek: true, shiftId: true, isWorkingDay: true })

const SHIFT_SELECT = Object.freeze({
  id: true,
  code: true,
  name: true,
  startTime: true,
  endTime: true,
  crossesMidnight: true,
  breakMinutes: true,
  graceMinutes: true,
  isActive: true,
})

/** A `@db.Date` column from a `YYYY-MM-DD` business date. */
export function dateColumnValue(workDate) {
  return new Date(`${workDate}T00:00:00.000Z`)
}

/**
 * The schedule assignment in force on a business date, or `null` when the employee has none.
 *
 * "In force" is the effective-dated window: it started on or before the date and has not ended.
 * Overlaps are excluded by a database constraint, so the latest start is the only candidate.
 */
export async function findAssignment(db, { employeeId, workDate }) {
  const dateValue = dateColumnValue(workDate)

  return db.scheduleAssignment.findFirst({
    where: {
      employeeId,
      effectiveFrom: { lte: dateValue },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: dateValue } }],
    },
    orderBy: { effectiveFrom: 'desc' },
    select: ASSIGNMENT_SELECT,
  })
}

/**
 * The holiday rows that apply to an employee: the global calendar plus their own branch.
 *
 * One definition, used both to resolve a single day and to list a window, so "is 25 December a
 * holiday for me" has the same answer however it is asked. A holiday pinned to another branch is
 * never applicable, which is also what keeps another branch's calendar out of a self-service read.
 */
export function holidayApplicability(employee) {
  return {
    isActive: true,
    OR: [{ branchId: null }, { branchId: employee.branchId ?? null }],
  }
}

/**
 * Resolve the plan for one employee on one business date.
 *
 * @param {object} db Prisma client or transaction client
 * @param {{ employee: { id: string, branchId?: string|null }, workDate: string, timeZone?: string }} input
 */
export async function resolveDayPlan(
  db,
  { employee, workDate, timeZone = BUSINESS_TIMEZONE },
) {
  const dateValue = dateColumnValue(workDate)

  const assignment = await findAssignment(db, { employeeId: employee.id, workDate })

  const holiday = await db.holiday.findFirst({
    where: { holidayDate: dateValue, ...holidayApplicability(employee) },
    select: { id: true },
  })

  const base = {
    workDate,
    isHoliday: holiday !== null && holiday !== undefined,
    holidayId: holiday?.id ?? null,
    scheduled: false,
    reason: PLAN_REASON.NO_ASSIGNMENT,
    assignmentId: null,
    workScheduleId: null,
    shiftId: null,
    shift: null,
    scheduledStart: null,
    scheduledEnd: null,
    windowMinutes: null,
  }

  if (assignment === null || assignment === undefined) return base

  const day = await db.workScheduleDay.findFirst({
    where: { workScheduleId: assignment.workScheduleId, dayOfWeek: isoWeekdayOf(workDate) },
    select: DAY_SELECT,
  })

  const isWeeklyOff = day === null || day === undefined || day.isWorkingDay !== true

  if (isWeeklyOff) {
    return {
      ...base,
      isWeeklyOff: true,
      reason: PLAN_REASON.WEEKLY_OFF,
      assignmentId: assignment.id,
      workScheduleId: assignment.workScheduleId,
    }
  }

  const shift = await db.shift.findFirst({
    where: { id: day.shiftId, isActive: true },
    select: SHIFT_SELECT,
  })

  if (shift === null || shift === undefined) {
    // An assignment whose shift has gone is drift, not a working day. Treating it as scheduled
    // would let finalization create an `ABSENT` row for someone nobody actually rostered.
    return {
      ...base,
      isWeeklyOff: false,
      reason: PLAN_REASON.SHIFT_UNAVAILABLE,
      assignmentId: assignment.id,
      workScheduleId: assignment.workScheduleId,
    }
  }

  const startClock = wallClockOfTimeColumn(shift.startTime)
  const endClock = wallClockOfTimeColumn(shift.endTime)
  const startParts = parseIsoDate(workDate)
  const endParts = parseIsoDate(shift.crossesMidnight === true ? addDays(workDate, 1) : workDate)

  const scheduledStart = zonedWallClockToInstant({ ...startParts, ...startClock }, { timeZone })
  const scheduledEnd = zonedWallClockToInstant({ ...endParts, ...endClock }, { timeZone })

  return {
    workDate,
    isHoliday: base.isHoliday,
    holidayId: base.holidayId,
    isWeeklyOff: false,
    scheduled: true,
    reason: null,
    assignmentId: assignment.id,
    workScheduleId: assignment.workScheduleId,
    shiftId: shift.id,
    shift,
    scheduledStart,
    scheduledEnd,
    windowMinutes: windowMinutes(
      formatClock(shift.startTime),
      formatClock(shift.endTime),
      shift.crossesMidnight === true,
    ),
  }
}

/**
 * A `@db.Time` column as `HH:MM`, in the wall clock it was stored in.
 *
 * Exported because the API projects a shift the same way it is configured: a self-service screen
 * must show "09:00" as written, not an instant the browser would re-render in its own timezone.
 */
export function formatClock(value) {
  const { hour, minute } = wallClockOfTimeColumn(value)

  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}
