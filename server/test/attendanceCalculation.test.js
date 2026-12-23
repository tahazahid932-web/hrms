import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ATTENDANCE_STATUS,
  deriveAttendance,
  expectedWorkMinutes,
  halfDayThreshold,
  punchCountOf,
  statusAcceptsPunches,
} from '../src/attendance/calculation.js'
import {
  addDays,
  daysBetween,
  eachDate,
  isValidIsoDate,
  isoWeekdayOf,
  windowMinutes,
} from '../src/attendance/businessTime.js'
import { zonedWallClockToInstant } from '../src/attendance/zonedTime.js'
import { PLAN_REASON, resolveDayPlan } from '../src/attendance/schedulePlan.js'
import { BRANCH, SCHEDULE, SHIFT, createAttendanceHarness, dayShiftRow, nightShiftRow } from './support/attendanceHarness.js'

/**
 * A7.2 — attendance calculation engine.
 *
 * Everything here is either a pure function of its arguments or a plan resolved from a fake
 * database. No HTTP, no controller, no real clock. PostgreSQL is not involved.
 */

const DAY_SHIFT = dayShiftRow()
const NIGHT_SHIFT = nightShiftRow()

const at = (iso) => new Date(iso)

// --- shift arithmetic ---------------------------------------------------------------------

test('expected work minutes subtract the break from the wall-clock window', () => {
  assert.equal(windowMinutes('09:00', '17:30', false), 510)
  assert.equal(expectedWorkMinutes(DAY_SHIFT), 450)
  assert.equal(halfDayThreshold(DAY_SHIFT), 225)

  assert.equal(windowMinutes('22:00', '06:00', true), 480)
  assert.equal(expectedWorkMinutes(NIGHT_SHIFT), 435)
  assert.equal(halfDayThreshold(NIGHT_SHIFT), 217)
})

test('a shift length is a wall-clock promise, so a DST day does not move the threshold', () => {
  // 2026-03-08 is a 23-hour day in America/New_York; the shift is still 510 wall-clock minutes.
  assert.equal(windowMinutes('09:00', '17:30', false), 510)
  assert.equal(halfDayThreshold(DAY_SHIFT), 225)
})

// --- derivation ---------------------------------------------------------------------------

test('a full day is PRESENT with the break deducted', () => {
  const derived = deriveAttendance({
    shift: DAY_SHIFT,
    scheduledStart: at('2026-12-21T09:00:00.000Z'),
    scheduledEnd: at('2026-12-21T17:30:00.000Z'),
    firstClockInAt: at('2026-12-21T08:58:00.000Z'),
    lastClockOutAt: at('2026-12-21T17:32:00.000Z'),
  })

  assert.deepEqual(derived, {
    status: ATTENDANCE_STATUS.PRESENT,
    workedMinutes: 454,
    breakMinutes: 60,
    lateMinutes: 0,
    earlyDepartureMinutes: 0,
  })
})

test('lateness is measured after the grace period', () => {
  const onTime = deriveAttendance({
    shift: DAY_SHIFT,
    scheduledStart: at('2026-12-21T09:00:00.000Z'),
    scheduledEnd: at('2026-12-21T17:30:00.000Z'),
    firstClockInAt: at('2026-12-21T09:10:00.000Z'),
    lastClockOutAt: at('2026-12-21T17:30:00.000Z'),
  })
  assert.equal(onTime.status, ATTENDANCE_STATUS.PRESENT)
  assert.equal(onTime.lateMinutes, 0)

  const late = deriveAttendance({
    shift: DAY_SHIFT,
    scheduledStart: at('2026-12-21T09:00:00.000Z'),
    scheduledEnd: at('2026-12-21T17:30:00.000Z'),
    firstClockInAt: at('2026-12-21T09:30:00.000Z'),
    lastClockOutAt: at('2026-12-21T17:30:00.000Z'),
  })
  assert.equal(late.status, ATTENDANCE_STATUS.LATE)
  assert.equal(late.lateMinutes, 20)
})

test('an early departure is measured after the grace period', () => {
  const derived = deriveAttendance({
    shift: DAY_SHIFT,
    scheduledStart: at('2026-12-21T09:00:00.000Z'),
    scheduledEnd: at('2026-12-21T17:30:00.000Z'),
    firstClockInAt: at('2026-12-21T09:00:00.000Z'),
    lastClockOutAt: at('2026-12-21T17:00:00.000Z'),
  })

  // The window ends at 17:30; the 10-minute grace leaves 17:20, so 20 minutes are missing.
  assert.equal(derived.earlyDepartureMinutes, 20)
  assert.equal(derived.status, ATTENDANCE_STATUS.PRESENT)
})

test('BD-05: work below half of the expected minutes is a HALF_DAY', () => {
  const derived = deriveAttendance({
    shift: DAY_SHIFT,
    scheduledStart: at('2026-12-21T09:00:00.000Z'),
    scheduledEnd: at('2026-12-21T17:30:00.000Z'),
    firstClockInAt: at('2026-12-21T09:00:00.000Z'),
    lastClockOutAt: at('2026-12-21T13:00:00.000Z'),
  })

  assert.equal(derived.breakMinutes, 60)
  assert.equal(derived.workedMinutes, 180)
  assert.equal(derived.status, ATTENDANCE_STATUS.HALF_DAY)
})

test('exactly the half-day threshold is not a half day', () => {
  // 225 worked minutes: 09:00 → 13:45 is 285 minutes, minus the 60-minute break.
  const derived = deriveAttendance({
    shift: DAY_SHIFT,
    scheduledStart: at('2026-12-21T09:00:00.000Z'),
    scheduledEnd: at('2026-12-21T17:30:00.000Z'),
    firstClockInAt: at('2026-12-21T09:00:00.000Z'),
    lastClockOutAt: at('2026-12-21T13:45:00.000Z'),
  })

  assert.equal(derived.workedMinutes, 225)
  assert.equal(derived.status, ATTENDANCE_STATUS.PRESENT)
})

test('the break never exceeds the time actually worked', () => {
  const derived = deriveAttendance({
    shift: DAY_SHIFT,
    scheduledStart: at('2026-12-21T09:00:00.000Z'),
    scheduledEnd: at('2026-12-21T17:30:00.000Z'),
    firstClockInAt: at('2026-12-21T09:00:00.000Z'),
    lastClockOutAt: at('2026-12-21T09:30:00.000Z'),
  })

  assert.equal(derived.breakMinutes, 30)
  assert.equal(derived.workedMinutes, 0)
  assert.equal(derived.status, ATTENDANCE_STATUS.HALF_DAY)
})

test('an unscheduled employee who works is still present, without a threshold', () => {
  const derived = deriveAttendance({
    firstClockInAt: at('2026-12-21T09:00:00.000Z'),
    lastClockOutAt: at('2026-12-21T11:00:00.000Z'),
  })

  assert.equal(derived.workedMinutes, 120)
  assert.equal(derived.breakMinutes, 0)
  assert.equal(derived.status, ATTENDANCE_STATUS.PRESENT)
})

test('BD-03: one punch is MISSING_PUNCH, never ABSENT', () => {
  const derived = deriveAttendance({
    shift: DAY_SHIFT,
    scheduledStart: at('2026-12-21T09:00:00.000Z'),
    scheduledEnd: at('2026-12-21T17:30:00.000Z'),
    firstClockInAt: at('2026-12-21T09:00:00.000Z'),
    lastClockOutAt: null,
  })

  assert.equal(derived.status, ATTENDANCE_STATUS.MISSING_PUNCH)
  assert.equal(derived.workedMinutes, 0)
})

test('silence is not absence: no punch yields no status without a calendar fact', () => {
  const silent = deriveAttendance({ shift: DAY_SHIFT })
  assert.equal(silent.status, null)

  const holiday = deriveAttendance({ shift: DAY_SHIFT, isHoliday: true })
  assert.equal(holiday.status, ATTENDANCE_STATUS.HOLIDAY)

  const off = deriveAttendance({ shift: DAY_SHIFT, isWeeklyOff: true })
  assert.equal(off.status, ATTENDANCE_STATUS.WEEKLY_OFF)

  const both = deriveAttendance({ shift: DAY_SHIFT, isHoliday: true, isWeeklyOff: true })
  assert.equal(both.status, ATTENDANCE_STATUS.HOLIDAY)
})

test('the status-to-punch matrix mirrors the database CHECK', () => {
  assert.equal(statusAcceptsPunches('PRESENT', 2), true)
  assert.equal(statusAcceptsPunches('LATE', 2), true)
  assert.equal(statusAcceptsPunches('HALF_DAY', 2), true)
  assert.equal(statusAcceptsPunches('MISSING_PUNCH', 1), true)
  assert.equal(statusAcceptsPunches('ABSENT', 0), true)
  assert.equal(statusAcceptsPunches('WEEKLY_OFF', 0), true)
  assert.equal(statusAcceptsPunches('HOLIDAY', 0), true)

  assert.equal(statusAcceptsPunches('PRESENT', 1), false)
  assert.equal(statusAcceptsPunches('ABSENT', 2), false)
  assert.equal(statusAcceptsPunches('MISSING_PUNCH', 2), false)
  assert.equal(statusAcceptsPunches('NOT_A_STATUS', 2), false)
  assert.equal(punchCountOf({ firstClockInAt: at('2026-12-21T09:00:00Z'), lastClockOutAt: null }), 1)
})

// --- timezone -----------------------------------------------------------------------------

test('a wall clock is converted with the zone rule in force on that date', () => {
  const instant = zonedWallClockToInstant(
    { year: 2026, month: 12, day: 21, hour: 9 },
    { timeZone: 'America/New_York' },
  )
  assert.equal(instant.toISOString(), '2026-12-21T14:00:00.000Z')

  const summer = zonedWallClockToInstant(
    { year: 2026, month: 7, day: 1, hour: 9 },
    { timeZone: 'America/New_York' },
  )
  assert.equal(summer.toISOString(), '2026-07-01T13:00:00.000Z')
})

test('a local time inside the spring-forward gap resolves forward, not backward', () => {
  // 2026-03-08 02:30 does not exist in New York; the clock jumps from 02:00 to 03:00.
  const instant = zonedWallClockToInstant(
    { year: 2026, month: 3, day: 8, hour: 2, minute: 30 },
    { timeZone: 'America/New_York' },
  )

  assert.equal(instant.toISOString(), '2026-03-08T07:30:00.000Z')
  assert.equal(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
    }).format(instant),
    '03:30',
  )
})

test('an ambiguous local time resolves to the earlier of the two instants', () => {
  // 2026-11-01 01:30 happens twice in New York.
  const instant = zonedWallClockToInstant(
    { year: 2026, month: 11, day: 1, hour: 1, minute: 30 },
    { timeZone: 'America/New_York' },
  )

  assert.equal(instant.toISOString(), '2026-11-01T05:30:00.000Z')
})

test('date maths does not drift across month, year or leap boundaries', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
  assert.equal(addDays('2028-03-01', -1), '2028-02-29')
  assert.equal(daysBetween('2026-11-21', '2026-12-21'), 30)
  assert.equal(isoWeekdayOf('2026-12-21'), 1)
  assert.equal(isoWeekdayOf('2026-12-26'), 6)
  assert.deepEqual(eachDate('2026-12-30', '2027-01-02'), [
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
  ])
  assert.equal(isValidIsoDate('2026-02-30'), false)
  assert.equal(isValidIsoDate('2026-02-28'), true)
})

// --- schedule resolution ------------------------------------------------------------------

test('a working day resolves assignment, shift and an overnight-aware window', async () => {
  const harness = createAttendanceHarness()
  const employee = harness.db.$store.employee.find((row) => row.userId !== null)

  const plan = await resolveDayPlan(harness.db, { employee, workDate: '2026-12-21' })

  assert.equal(plan.scheduled, true)
  assert.equal(plan.reason, null)
  assert.equal(plan.shift.code, 'DAY')
  assert.equal(plan.scheduledStart.toISOString(), '2026-12-21T09:00:00.000Z')
  assert.equal(plan.scheduledEnd.toISOString(), '2026-12-21T17:30:00.000Z')
  assert.equal(plan.windowMinutes, 510)
  assert.equal(plan.isHoliday, false)
  assert.equal(plan.isWeeklyOff, false)
})

test('an unassigned employee is unscheduled, not absent', async () => {
  const harness = createAttendanceHarness()
  const employee = { id: '00000000-0000-4000-8000-00000000aaaa', branchId: BRANCH.a }

  const plan = await resolveDayPlan(harness.db, { employee, workDate: '2026-12-21' })

  assert.equal(plan.scheduled, false)
  assert.equal(plan.reason, PLAN_REASON.NO_ASSIGNMENT)
})

test('a weekday with no row in the pattern is a weekly off', async () => {
  const harness = createAttendanceHarness()
  const employee = harness.db.$store.employee.find((row) => row.userId !== null)

  const plan = await resolveDayPlan(harness.db, { employee, workDate: '2026-12-26' })

  assert.equal(plan.scheduled, false)
  assert.equal(plan.isWeeklyOff, true)
  assert.equal(plan.reason, PLAN_REASON.WEEKLY_OFF)
})

test('an explicitly non-working day is also a weekly off', async () => {
  const harness = createAttendanceHarness()
  const monday = harness.db.$store.workScheduleDay.find((row) => row.dayOfWeek === 1)
  monday.isWorkingDay = false
  monday.shiftId = null

  const employee = harness.db.$store.employee.find((row) => row.userId !== null)
  const plan = await resolveDayPlan(harness.db, { employee, workDate: '2026-12-21' })

  assert.equal(plan.scheduled, false)
  assert.equal(plan.isWeeklyOff, true)
  assert.equal(plan.reason, PLAN_REASON.WEEKLY_OFF)
})

test('a holiday is detected for the employee branch', async () => {
  const harness = createAttendanceHarness()
  const employee = harness.db.$store.employee.find((row) => row.userId !== null)

  const plan = await resolveDayPlan(harness.db, { employee, workDate: '2026-12-25' })

  assert.equal(plan.isHoliday, true)
  assert.equal(plan.scheduled, true)
})

test('a holiday that belongs to another branch does not apply', async () => {
  const harness = createAttendanceHarness({
    seed: {
      holiday: [
        {
          id: '00000000-0000-4000-8000-00000000e001',
          name: 'Branch B only',
          holidayDate: new Date('2026-12-24T00:00:00.000Z'),
          holidayType: 'PUBLIC',
          branchId: BRANCH.b,
          isRecurringAnnually: false,
          isActive: true,
        },
      ],
    },
  })
  const employee = harness.db.$store.employee.find((row) => row.branchId === BRANCH.a)

  const plan = await resolveDayPlan(harness.db, { employee, workDate: '2026-12-24' })
  assert.equal(plan.isHoliday, false)

  const otherEmployee = harness.db.$store.employee.find((row) => row.branchId === BRANCH.b)
  const otherPlan = await resolveDayPlan(harness.db, { employee: otherEmployee, workDate: '2026-12-24' })
  assert.equal(otherPlan.isHoliday, true)
})

test('an inactive shift makes the day unscheduled rather than absent', async () => {
  const harness = createAttendanceHarness()
  harness.db.$store.shift.find((row) => row.code === 'DAY').isActive = false
  const employee = harness.db.$store.employee.find((row) => row.userId !== null)

  const plan = await resolveDayPlan(harness.db, { employee, workDate: '2026-12-21' })

  assert.equal(plan.scheduled, false)
  assert.equal(plan.reason, PLAN_REASON.SHIFT_UNAVAILABLE)
})

test('an assignment that has expired does not apply', async () => {
  const harness = createAttendanceHarness({
    seed: {
      scheduleAssignment: [
        {
          id: '00000000-0000-4000-8000-00000000f001',
          employeeId: '00000000-0000-4000-8000-00000000f002',
          workScheduleId: SCHEDULE.standard,
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: new Date('2026-11-30T00:00:00.000Z'),
          assignedByUserId: null,
        },
      ],
      employee: [
        {
          id: '00000000-0000-4000-8000-00000000f002',
          employeeNumber: 'EMP-9002',
          firstName: 'Expired',
          lastName: 'Assignment',
          branchId: BRANCH.a,
          departmentId: null,
          positionId: null,
          employmentTypeId: null,
          employmentStatusId: null,
          userId: null,
          hireDate: new Date('2026-01-01T00:00:00.000Z'),
          terminationDate: null,
          isActive: true,
          deletedAt: null,
        },
      ],
    },
  })
  const employee = harness.db.$store.employee.find((row) => row.id === '00000000-0000-4000-8000-00000000f002')

  const plan = await resolveDayPlan(harness.db, { employee, workDate: '2026-12-21' })
  assert.equal(plan.scheduled, false)
  assert.equal(plan.reason, PLAN_REASON.NO_ASSIGNMENT)

  const inside = await resolveDayPlan(harness.db, { employee, workDate: '2026-11-30' })
  assert.equal(inside.scheduled, true)
})

test('an overnight shift ends on the following calendar date', async () => {
  const harness = createAttendanceHarness()
  for (const row of harness.db.$store.workScheduleDay) row.shiftId = SHIFT.night

  const employee = harness.db.$store.employee.find((row) => row.userId !== null)

  const plan = await resolveDayPlan(harness.db, { employee, workDate: '2026-12-21' })

  assert.equal(plan.scheduled, true)
  assert.equal(plan.scheduledStart.toISOString(), '2026-12-21T22:00:00.000Z')
  assert.equal(plan.scheduledEnd.toISOString(), '2026-12-22T06:00:00.000Z')
  assert.equal(plan.windowMinutes, 480)
})
