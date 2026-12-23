import { randomUUID } from 'node:crypto'
import { EMPLOYEE } from './employeeFixtures.js'
import { USER, uuidFor } from './authorizationFixtures.js'

/**
 * Fixtures for the attendance foundation (A7.1).
 *
 * Times are stored as `Date` values with a neutral date, the way Prisma represents `@db.Time`.
 * A `Date` is also used for `@db.Date` columns (`workDate`, `effectiveFrom`), so the fake
 * database compares them by instant.
 */

export const SHIFT = Object.freeze({
  day: uuidFor('shift:day'),
  night: uuidFor('shift:night'),
})

export const WORK_SCHEDULE = Object.freeze({
  standard: uuidFor('schedule:standard'),
})

export const SCHEDULE_ASSIGNMENT = Object.freeze({
  current: uuidFor('schedule-assignment:current'),
})

export const RECORD = Object.freeze({
  today: uuidFor('attendance-record:today'),
  yesterday: uuidFor('attendance-record:yesterday'),
})

export const DAY = new Date('2026-12-21T00:00:00.000Z')
export const NEXT_DAY = new Date('2026-12-22T00:00:00.000Z')
export const PREVIOUS_DAY = new Date('2026-12-20T00:00:00.000Z')

const time = (hours, minutes = 0) => new Date(Date.UTC(1970, 0, 1, hours, minutes))

/** 09:00–17:30, 60-minute break, 10-minute grace. */
export function shiftRow(overrides = {}) {
  return {
    id: SHIFT.day,
    code: 'DAY',
    name: 'Day shift',
    startTime: time(9),
    endTime: time(17, 30),
    crossesMidnight: false,
    breakMinutes: 60,
    graceMinutes: 10,
    isActive: true,
    ...overrides,
  }
}

/** 22:00–06:00, ends on the following day (BD-07). */
export function nightShiftRow(overrides = {}) {
  return shiftRow({
    id: SHIFT.night,
    code: 'NIGHT',
    name: 'Night shift',
    startTime: time(22),
    endTime: time(6),
    crossesMidnight: true,
    breakMinutes: 45,
    graceMinutes: 15,
    ...overrides,
  })
}

export function workScheduleRow(overrides = {}) {
  return {
    id: WORK_SCHEDULE.standard,
    code: 'STANDARD',
    name: 'Standard week',
    branchId: null,
    isActive: true,
    ...overrides,
  }
}

export function workScheduleDayRow(overrides = {}) {
  return {
    id: randomUUID(),
    workScheduleId: WORK_SCHEDULE.standard,
    dayOfWeek: 1,
    shiftId: SHIFT.day,
    isWorkingDay: true,
    ...overrides,
  }
}

export function scheduleAssignmentRow(overrides = {}) {
  return {
    id: randomUUID(),
    employeeId: EMPLOYEE.a1,
    workScheduleId: WORK_SCHEDULE.standard,
    effectiveFrom: DAY,
    effectiveTo: null,
    assignedByUserId: USER.subject,
    ...overrides,
  }
}

export function attendanceRecordRow(overrides = {}) {
  return {
    id: RECORD.today,
    employeeId: EMPLOYEE.a1,
    workDate: DAY,
    shiftId: SHIFT.day,
    scheduledStart: new Date('2026-12-21T09:00:00.000Z'),
    scheduledEnd: new Date('2026-12-21T17:30:00.000Z'),
    firstClockInAt: new Date('2026-12-21T08:58:00.000Z'),
    lastClockOutAt: new Date('2026-12-21T17:32:00.000Z'),
    workedMinutes: 454,
    breakMinutes: 60,
    lateMinutes: 0,
    earlyDepartureMinutes: 0,
    status: 'PRESENT',
    source: 'WEB',
    isCorrected: false,
    remarks: null,
    ...overrides,
  }
}

export function clockEventRow(overrides = {}) {
  return {
    id: randomUUID(),
    employeeId: EMPLOYEE.a1,
    eventType: 'CLOCK_IN',
    occurredAt: new Date('2026-12-21T08:58:00.000Z'),
    source: 'WEB',
    attendanceRecordId: RECORD.today,
    isManual: false,
    recordedByUserId: null,
    ipAddress: null,
    ...overrides,
  }
}

export function correctionRow(overrides = {}) {
  return {
    id: randomUUID(),
    attendanceRecordId: RECORD.today,
    requestedByUserId: USER.subject,
    requestedClockIn: new Date('2026-12-21T09:00:00.000Z'),
    requestedClockOut: null,
    requestedStatus: null,
    reason: 'Forgot to clock out',
    status: 'PENDING',
    reviewedByUserId: null,
    reviewedAt: null,
    reviewComment: null,
    appliedAt: null,
    ...overrides,
  }
}
