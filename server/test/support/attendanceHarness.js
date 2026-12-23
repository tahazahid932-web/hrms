import { resolveSelfEmployee } from '../../src/authorization/employeeSelf.js'
import { assertSelfServiceWriteAllowed } from '../../src/authorization/selfServiceWrite.js'
import { createAttendanceCorrectionService } from '../../src/services/attendanceCorrection.service.js'
import { createHolidayService } from '../../src/services/holiday.service.js'
import { createScheduleAssignmentService } from '../../src/services/scheduleAssignment.service.js'
import { createShiftService } from '../../src/services/shift.service.js'
import { createWorkScheduleService } from '../../src/services/workSchedule.service.js'
import { createAttendanceService } from '../../src/services/attendance.service.js'
import { createAuditService } from '../../src/services/audit.service.js'
import { createAuthorizationService } from '../../src/services/authorization.service.js'
import {
  BRANCH,
  DEPARTMENT,
  USER,
  assignmentRow,
  grantRow,
  organisationSeed,
  permissionRow,
  roleRow,
  userRows,
  uuidFor,
} from './authorizationFixtures.js'
import {
  EMPLOYEE,
  EMPLOYMENT_STATUS,
  POSITION,
  EMPLOYMENT_TYPE,
  employeeRow,
} from './employeeFixtures.js'
import { createApp } from '../../src/app.js'
import { createAuthorizationGuards } from '../../src/middleware/authorize.js'
import { createFakeDb } from './fakeDb.js'
import { TEST_PRINCIPAL, stubAuthService } from './http.js'

/**
 * Fixtures for the attendance milestones (A7.2–A7.7).
 *
 * The organisation, users and employees are the same branch-A/branch-B world the A5 and A6 tests
 * use, so an attendance test and an employee test describe the same company. What this module adds
 * is the attendance configuration: two shifts, a Monday-to-Friday schedule, the assignments that put
 * employees on it, and one public holiday.
 *
 * The clock is injected everywhere. Nothing in these tests depends on the real date, so a test can
 * sit exactly on a DST boundary or one day past the correction window.
 */

export const TODAY = '2026-12-21'
export const TODAY_WEEKDAY = 1
export const NOW = new Date('2026-12-21T08:00:00.000Z')

export const ATTENDANCE_PERMISSIONS = Object.freeze([
  'attendance.read',
  'attendance.update',
  'attendance.approve',
  'shift.read',
  'shift.create',
  'shift.update',
  'work_schedule.create',
  'work_schedule.update',
  'schedule.assign',
])

export const SHIFT = Object.freeze({
  day: uuidFor('attendance:shift:day'),
  night: uuidFor('attendance:shift:night'),
})

export const SCHEDULE = Object.freeze({
  standard: uuidFor('attendance:schedule:standard'),
})

export const ASSIGNMENT = Object.freeze({
  self: uuidFor('attendance:assignment:self'),
  branchB: uuidFor('attendance:assignment:branch-b'),
})

export const HOLIDAY = Object.freeze({
  yearEnd: uuidFor('attendance:holiday:year-end'),
})

export const TERMINAL_STATUS = uuidFor('employment-status:terminal')

/**
 * A role assignment that is already in force.
 *
 * The shared fixture's default `effectiveFrom` is one day before its own 2026-12-22 START, which is
 * *after* the attendance clock. Attendance tests reason about 2026-12-21 and earlier, so they need a
 * grant that was effective before the first day they examine.
 */
export function attendanceAssignment(options = {}) {
  return assignmentRow({ effectiveFrom: new Date('2026-01-01T00:00:00.000Z'), ...options })
}
export const NO_LINK_EMPLOYEE = uuidFor('attendance:employee:no-link')

const timeColumn = (hour, minute = 0) => new Date(Date.UTC(1970, 0, 1, hour, minute))
const dateColumn = (isoDate) => new Date(`${isoDate}T00:00:00.000Z`)

export function dayShiftRow(overrides = {}) {
  return {
    id: SHIFT.day,
    code: 'DAY',
    name: 'Day shift',
    startTime: timeColumn(9),
    endTime: timeColumn(17, 30),
    crossesMidnight: false,
    breakMinutes: 60,
    graceMinutes: 10,
    isActive: true,
    ...overrides,
  }
}

export function nightShiftRow(overrides = {}) {
  return {
    id: SHIFT.night,
    code: 'NIGHT',
    name: 'Night shift',
    startTime: timeColumn(22),
    endTime: timeColumn(6),
    crossesMidnight: true,
    breakMinutes: 45,
    graceMinutes: 15,
    isActive: true,
    ...overrides,
  }
}

/** Monday–Friday on the day shift; Saturday and Sunday are absent, which means off. */
export function workScheduleDayRows({ shiftId = SHIFT.day, scheduleId = SCHEDULE.standard } = {}) {
  return [1, 2, 3, 4, 5].map((dayOfWeek) => ({
    id: uuidFor(`attendance:schedule-day:${scheduleId}:${dayOfWeek}`),
    workScheduleId: scheduleId,
    dayOfWeek,
    shiftId,
    isWorkingDay: true,
  }))
}

export function assignmentRows({ from = '2026-01-01' } = {}) {
  return [
    {
      id: ASSIGNMENT.self,
      employeeId: EMPLOYEE.a1,
      workScheduleId: SCHEDULE.standard,
      effectiveFrom: dateColumn(from),
      effectiveTo: null,
      assignedByUserId: USER.admin,
    },
    {
      id: ASSIGNMENT.branchB,
      employeeId: EMPLOYEE.b1,
      workScheduleId: SCHEDULE.standard,
      effectiveFrom: dateColumn(from),
      effectiveTo: null,
      assignedByUserId: USER.admin,
    },
  ]
}

/** The default employees: one linked to the subject user, one in branch B, one unlinked. */
export function attendanceEmployees(overrides = []) {
  const base = [
    employeeRow({ userId: USER.subject }),
    employeeRow({
      id: EMPLOYEE.b1,
      employeeNumber: 'EMP-0002',
      firstName: 'Barbara',
      lastName: 'Liskov',
      workEmail: 'barbara@example.com',
      branchId: BRANCH.b,
      departmentId: DEPARTMENT.b1,
      positionId: POSITION.b1,
      userId: USER.other,
    }),
  ]

  const byId = new Map(base.map((employee) => [employee.id, employee]))
  for (const override of overrides) byId.set(override.id, { ...(byId.get(override.id) ?? employeeRow()), ...override })

  return [...byId.values()]
}

export function attendanceSeed({ employees = attendanceEmployees(), shifts = [dayShiftRow(), nightShiftRow()], days, assignments, holidays } = {}) {
  return {
    employmentStatus: [
      { id: EMPLOYMENT_STATUS.active, code: 'ACTIVE', name: 'Active', statusCategory: 'ACTIVE', isTerminal: false, isActive: true },
      { id: EMPLOYMENT_STATUS.probation, code: 'PROBATION', name: 'Probation', statusCategory: 'ACTIVE', isTerminal: false, isActive: true },
      { id: TERMINAL_STATUS, code: 'TERMINATED', name: 'Terminated', statusCategory: 'TERMINAL', isTerminal: true, isActive: true },
    ],
    employee: attendanceEmployees(employees),
    shift: shifts,
    workSchedule: [
      { id: SCHEDULE.standard, code: 'STANDARD', name: 'Standard week', branchId: null, isActive: true },
    ],
    workScheduleDay: days ?? workScheduleDayRows(),
    scheduleAssignment: assignments ?? assignmentRows(),
    holiday: holidays ?? [
      {
        id: HOLIDAY.yearEnd,
        name: 'Year end',
        holidayDate: dateColumn('2026-12-25'),
        holidayType: 'PUBLIC',
        branchId: null,
        isRecurringAnnually: false,
        isActive: true,
      },
    ],
  }
}

/**
 * Build a fake database with the full attendance configuration plus the services bound to it.
 *
 * @param {{ grants?: Array<[string, string]>, assignments?: object[], roles?: object[], employees?: object[], seed?: object, extra?: object, now?: Date }} config
 */
export function createAttendanceHarness({
  grants = ATTENDANCE_PERMISSIONS.map((code) => ['HR_ADMIN', code]),
  assignments = [assignmentRow({ userId: USER.subject, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' })],
  roles = [roleRow({ code: 'HR_ADMIN' })],
  employees,
  seed = {},
  extra = {},
  now = NOW,
  windowDays = 30,
} = {}) {
  const codes = [...new Set(grants.map(([, code]) => code))].sort()
  const base = attendanceSeed(employees === undefined ? {} : { employees })

  const merged = { ...base }
  for (const [model, rows] of Object.entries({ ...seed, ...extra })) {
    merged[model] = [...(merged[model] ?? []), ...rows]
  }

  const db = createFakeDb({
    seed: {
      ...organisationSeed(),
      user: userRows(),
      role: roles,
      permission: codes.map(permissionRow),
      rolePermission: grants.map(([roleCode, code]) => grantRow(roleCode, code)),
      userRoleAssignment: assignments,
      ...merged,
    },
  })

  const clock = { now }
  const authz = createAuthorizationService({ getDb: () => db, now: () => clock.now })
  const audit = createAuditService({ getDb: () => db })
  const attendance = createAttendanceService({
    db,
    audit,
    authorization: authz,
    clock: () => clock.now,
  })
  const attendanceCorrection = createAttendanceCorrectionService({
    db,
    audit,
    authorization: authz,
    clock: () => clock.now,
    windowDays,
  })

  const shifts = createShiftService({ db, audit })
  const workSchedules = createWorkScheduleService({ db, audit })
  const scheduleAssignments = createScheduleAssignmentService({ db, audit, authorization: authz })
  const holidays = createHolidayService({ db, audit })

  return {
    db,
    authz,
    audit,
    shifts,
    workSchedules,
    scheduleAssignments,
    holidays,
    attendance,
    attendanceCorrection,
    clock,
    seed,
    setNow(date) {
      clock.now = date
    },
    /** Move the clock by whole minutes, the unit a punch test reasons in. */
    advanceMinutes(minutes) {
      clock.now = new Date(clock.now.getTime() + minutes * 60_000)
    },
    /** The employee a self-service request resolves to, exactly as the middleware resolves it. */
    async selfEmployee(userId = USER.subject) {
      const { employee } = await resolveSelfEmployee({ db, userId })

      return employee
    },
  }
}

/**
 * The real app, wired to this harness, speaking as one principal.
 *
 * Sessions are stubbed (the session layer is A2's own test surface) but the authorization resolver,
 * the guards and the attendance services are the real ones over the same fake database, so an HTTP
 * test exercises the route, the guard and the service together.
 */
export function attendanceApp(harness, { userId = USER.subject, services = {} } = {}) {
  const guards = createAuthorizationGuards({
    authorization: harness.authz,
    resolveSelf: (input) => resolveSelfEmployee({ db: harness.db, ...input }),
    assertSelfWrite: ({ employeeId }) =>
      assertSelfServiceWriteAllowed({ db: harness.db, employeeId, now: harness.clock.now }),
    logger: { warn() {} },
  })

  return createApp({
    guards,
    services: {
      auth: stubAuthService({ principal: { ...TEST_PRINCIPAL, id: userId } }),
      authorization: harness.authz,
      attendance: harness.attendance,
      attendanceCorrection: harness.attendanceCorrection,
      shift: harness.shifts,
      workSchedule: harness.workSchedules,
      scheduleAssignment: harness.scheduleAssignments,
      holiday: harness.holidays,
      ...services,
    },
  })
}

/** The attendance row a check-in at `instant` produces, for assertions on stored state. */
export function storedRecord(db, employeeId, isoDate) {
  return db.$store.attendanceRecord.find(
    (row) => row.employeeId === employeeId && row.workDate.getTime() === dateColumn(isoDate).getTime(),
  )
}

export function clockEventsOf(db, employeeId) {
  return db.$store.clockEvent.filter((row) => row.employeeId === employeeId)
}

export function auditRowsOf(db, entityId) {
  return db.$store.auditLog.filter((row) => row.entityId === entityId)
}

export { EMPLOYEE, EMPLOYMENT_TYPE, EMPLOYMENT_STATUS, POSITION, USER, BRANCH, DEPARTMENT, uuidFor }
