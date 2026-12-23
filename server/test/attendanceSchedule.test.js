import assert from 'node:assert/strict'
import test from 'node:test'
import { PLAN_REASON, resolveDayPlan } from '../src/attendance/schedulePlan.js'
import { BRANCH } from './support/authorizationFixtures.js'
import {
  ASSIGNMENT,
  EMPLOYEE,
  HOLIDAY,
  SCHEDULE,
  SHIFT,
  USER,
  attendanceApp,
  attendanceAssignment,
  createAttendanceHarness,
} from './support/attendanceHarness.js'
import { TEST_SESSION_COOKIE, withServer } from './support/http.js'

/**
 * A7.6 — shifts, work schedules, schedule assignments and holidays.
 *
 * These are configuration endpoints, so the tests are about refusing configurations that would make
 * attendance ambiguous: a shift whose window contradicts its flag, a pattern with two Mondays, a
 * working day with no shift, overlapping assignments, and a holiday attached to a branch that does
 * not exist. The last test connects the configured pieces back to the A7.2 planner.
 */

const ADMIN = Object.freeze({ userId: USER.admin })

/**
 * A third employee with no schedule assignment, so assignment and planning tests have somewhere to
 * start that is not already covered by the seeded open-ended assignment.
 */
const UNASSIGNED = Object.freeze({
  id: EMPLOYEE.a1child,
  employeeNumber: 'EMP-0003',
  firstName: 'Nora',
  lastName: 'Newstart',
  userId: null,
})

function harnessWithAdmin(overrides = {}) {
  return createAttendanceHarness({
    assignments: [attendanceAssignment({ userId: USER.admin, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' })],
    employees: [UNASSIGNED],
    ...overrides,
  })
}

function shiftPayload(overrides = {}) {
  return {
    code: 'EVE',
    name: 'Evening shift',
    startTime: '14:00',
    endTime: '22:30',
    breakMinutes: 30,
    graceMinutes: 5,
    ...overrides,
  }
}

// --- shifts ------------------------------------------------------------------------------

test('a shift is created with its window, break and grace', async () => {
  const harness = harnessWithAdmin()

  const shift = await harness.shifts.create(shiftPayload(), ADMIN)

  assert.equal(shift.code, 'EVE')
  assert.equal(shift.startTime.toISOString(), '1970-01-01T14:00:00.000Z')
  assert.equal(shift.endTime.toISOString(), '1970-01-01T22:30:00.000Z')
  assert.equal(shift.crossesMidnight, false)
  assert.equal(shift.breakMinutes, 30)
  assert.equal(shift.graceMinutes, 5)
  assert.equal(shift.isActive, true)

  const audits = harness.db.$store.auditLog.filter((row) => row.entityId === shift.id)
  assert.deepEqual(audits.map((row) => row.action), ['CREATE'])
})

test('a window that contradicts crossesMidnight is refused', async () => {
  const harness = harnessWithAdmin()

  await assert.rejects(
    harness.shifts.create(shiftPayload({ startTime: '22:00', endTime: '06:00' }), ADMIN),
    (error) => error.statusCode === 400,
  )

  await assert.rejects(
    harness.shifts.create(shiftPayload({ startTime: '22:00', endTime: '23:00', crossesMidnight: true }), ADMIN),
    (error) => error.statusCode === 400,
  )

  const overnight = await harness.shifts.create(
    shiftPayload({ code: 'NIGHT2', startTime: '22:00', endTime: '06:00', crossesMidnight: true }),
    ADMIN,
  )
  assert.equal(overnight.crossesMidnight, true)
})

test('a shift update validates the merged window, not just the patched field', async () => {
  const harness = harnessWithAdmin()

  await assert.rejects(
    harness.shifts.update(SHIFT.day, { endTime: '08:00' }, ADMIN),
    (error) => error.statusCode === 400 && JSON.stringify(error.details).includes('endTime'),
  )

  const updated = await harness.shifts.update(SHIFT.day, { breakMinutes: 45 }, ADMIN)
  assert.equal(updated.breakMinutes, 45)
  assert.equal(updated.startTime.toISOString(), '1970-01-01T09:00:00.000Z')
})

test('a duplicate shift code is a conflict, not a driver error', async () => {
  const harness = harnessWithAdmin()

  await assert.rejects(
    harness.shifts.create(shiftPayload({ code: 'day' }), ADMIN),
    (error) => error.statusCode === 409,
  )
})

test('shifts list with filters and reject an unknown sort field', async () => {
  const harness = harnessWithAdmin()

  const all = await harness.shifts.list()
  assert.equal(all.pagination.total, 2)
  assert.deepEqual(all.data.map((shift) => shift.code), ['DAY', 'NIGHT'])

  const filtered = await harness.shifts.list({ isActive: 'true', sort: 'name' })
  assert.equal(filtered.data.length, 2)

  await assert.rejects(
    harness.shifts.list({ sort: 'startTime' }),
    (error) => error.statusCode === 400,
  )
})

test('shift writes need shift.create / shift.update (HTTP)', async () => {
  const harness = createAttendanceHarness({
    grants: [['HR_ADMIN', 'shift.read']],
    assignments: [attendanceAssignment({ userId: USER.admin, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' })],
  })

  await withServer(attendanceApp(harness, { userId: USER.admin }), async (baseUrl) => {
    const created = await fetch(`${baseUrl}/api/v1/shifts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: TEST_SESSION_COOKIE },
      body: JSON.stringify(shiftPayload()),
    })
    assert.equal(created.status, 403)

    const read = await fetch(`${baseUrl}/api/v1/shifts`, { headers: { cookie: TEST_SESSION_COOKIE } })
    assert.equal(read.status, 200)
  })
})

// --- work schedules ----------------------------------------------------------------------

function schedulePayload(overrides = {}) {
  return {
    code: 'PART_TIME',
    name: 'Part time',
    days: [
      { dayOfWeek: 1, isWorkingDay: true, shiftId: SHIFT.day },
      { dayOfWeek: 3, isWorkingDay: true, shiftId: SHIFT.day },
    ],
    ...overrides,
  }
}

test('a schedule is created with its weekly pattern', async () => {
  const harness = harnessWithAdmin()

  const schedule = await harness.workSchedules.create(schedulePayload(), ADMIN)

  assert.equal(schedule.code, 'PART_TIME')
  assert.deepEqual(schedule.days.map((day) => day.dayOfWeek), [1, 3])
  assert.equal(schedule.days[0].shift.code, 'DAY')
  assert.equal(schedule.days[0].shift.crossesMidnight, false)
})

test('a pattern with a repeated weekday is refused', async () => {
  const harness = harnessWithAdmin()

  await assert.rejects(
    harness.workSchedules.create(
      schedulePayload({
        days: [
          { dayOfWeek: 2, isWorkingDay: true, shiftId: SHIFT.day },
          { dayOfWeek: 2, isWorkingDay: true, shiftId: SHIFT.day },
        ],
      }),
      ADMIN,
    ),
    (error) => error.statusCode === 400,
  )
})

test('a working day must name a shift and an off day must not', async () => {
  const harness = harnessWithAdmin()

  await assert.rejects(
    harness.workSchedules.create(
      schedulePayload({ days: [{ dayOfWeek: 1, isWorkingDay: true }] }),
      ADMIN,
    ),
    (error) => error.statusCode === 400,
  )

  await assert.rejects(
    harness.workSchedules.create(
      schedulePayload({
        days: [{ dayOfWeek: 1, isWorkingDay: false, shiftId: SHIFT.day }],
      }),
      ADMIN,
    ),
    (error) => error.statusCode === 400,
  )
})

test('a pattern cannot reference a missing or inactive shift', async () => {
  const harness = harnessWithAdmin()
  harness.db.$store.shift.find((row) => row.code === 'NIGHT').isActive = false

  await assert.rejects(
    harness.workSchedules.create(
      schedulePayload({ days: [{ dayOfWeek: 1, isWorkingDay: true, shiftId: SHIFT.night }] }),
      ADMIN,
    ),
    (error) => error.statusCode === 400,
  )

  await assert.rejects(
    harness.workSchedules.create(
      schedulePayload({
        days: [{ dayOfWeek: 1, isWorkingDay: true, shiftId: '00000000-0000-4000-8000-0000000000aa' }],
      }),
      ADMIN,
    ),
    (error) => error.statusCode === 400,
  )
})

test('updating days replaces the pattern in place', async () => {
  const harness = harnessWithAdmin()

  const updated = await harness.workSchedules.update(
    SCHEDULE.standard,
    {
      days: [
        { dayOfWeek: 1, isWorkingDay: true, shiftId: SHIFT.night },
        { dayOfWeek: 6, isWorkingDay: true, shiftId: SHIFT.night },
      ],
    },
    ADMIN,
  )

  assert.deepEqual(updated.days.map((day) => day.dayOfWeek), [1, 6])
  assert.equal(
    harness.db.$store.workScheduleDay.filter((row) => row.workScheduleId === SCHEDULE.standard).length,
    2,
  )
})

test('a duplicate schedule code is a conflict', async () => {
  const harness = harnessWithAdmin()

  await assert.rejects(
    harness.workSchedules.create(schedulePayload({ code: 'standard' }), ADMIN),
    (error) => error.statusCode === 409,
  )
})

// --- assignments -------------------------------------------------------------------------

function assignmentPayload(overrides = {}) {
  return {
    employeeId: EMPLOYEE.a1child,
    workScheduleId: SCHEDULE.standard,
    effectiveFrom: '2026-06-01',
    ...overrides,
  }
}

test('an assignment records who made it and does not overlap', async () => {
  const harness = harnessWithAdmin()

  const assignment = await harness.scheduleAssignments.create(
    assignmentPayload(),
    ADMIN,
  )

  assert.equal(assignment.employeeId, EMPLOYEE.a1child)
  assert.equal(assignment.assignedByUserId, USER.admin)
  assert.equal(assignment.effectiveTo, null)

  const audits = harness.db.$store.auditLog.filter((row) => row.entityId === assignment.id)
  assert.deepEqual(audits.map((row) => row.action), ['ASSIGN'])

  await assert.rejects(
    harness.scheduleAssignments.create(assignmentPayload({ effectiveFrom: '2026-07-01' }), ADMIN),
    (error) => error.statusCode === 400 && /overlaps/.test(JSON.stringify(error.details)),
  )
})

test('adjacent assignments are allowed', async () => {
  const harness = harnessWithAdmin()

  const first = await harness.scheduleAssignments.create(
    assignmentPayload({ effectiveTo: '2026-06-30' }),
    ADMIN,
  )
  assert.notEqual(first.id, undefined)

  const second = await harness.scheduleAssignments.create(
    assignmentPayload({ effectiveFrom: '2026-07-01' }),
    ADMIN,
  )
  assert.equal(second.effectiveFrom.toISOString(), '2026-07-01T00:00:00.000Z')
})

test('an assignment outside the caller scope is refused', async () => {
  const harness = createAttendanceHarness({
    assignments: [
      attendanceAssignment({
        userId: USER.admin,
        roleCode: 'HR_ADMIN',
        scopeType: 'BRANCH',
        branchId: BRANCH.a,
      }),
    ],
  })

  await assert.rejects(
    harness.scheduleAssignments.create(
      assignmentPayload({ employeeId: EMPLOYEE.b1, effectiveFrom: '2026-06-01' }),
      ADMIN,
    ),
    (error) => error.statusCode === 403,
  )
})

test('an assignment is closed by setting its last effective date', async () => {
  const harness = harnessWithAdmin()
  const assignment = await harness.scheduleAssignments.create(
    assignmentPayload(),
    ADMIN,
  )

  const closed = await harness.scheduleAssignments.close(
    assignment.id,
    { effectiveTo: '2026-06-30' },
    ADMIN,
  )
  assert.equal(closed.effectiveTo.toISOString(), '2026-06-30T00:00:00.000Z')

  await assert.rejects(
    harness.scheduleAssignments.close(assignment.id, { effectiveTo: '2026-05-31' }, ADMIN),
    (error) => error.statusCode === 400,
  )
})

test('an inactive schedule cannot be assigned', async () => {
  const harness = harnessWithAdmin()
  harness.db.$store.workSchedule.find((row) => row.code === 'STANDARD').isActive = false

  await assert.rejects(
    harness.scheduleAssignments.create(assignmentPayload(), ADMIN),
    (error) => error.statusCode === 400,
  )
})

test('listing assignments requires an employee (HTTP)', async () => {
  const harness = harnessWithAdmin()

  await withServer(attendanceApp(harness, { userId: USER.admin }), async (baseUrl) => {
    const missing = await fetch(`${baseUrl}/api/v1/schedule-assignments`, {
      headers: { cookie: TEST_SESSION_COOKIE },
    })
    assert.equal(missing.status, 400)

    const listed = await fetch(
      `${baseUrl}/api/v1/schedule-assignments?employeeId=${EMPLOYEE.a1}`,
      { headers: { cookie: TEST_SESSION_COOKIE } },
    )
    assert.equal(listed.status, 200)
    const body = await listed.json()
    assert.equal(body.data.length, 1)
    assert.equal(body.data[0].workSchedule.code, 'STANDARD')
  })
})

// --- holidays ----------------------------------------------------------------------------

test('a branch holiday applies to that branch only, and an organisation holiday to all', async () => {
  const harness = harnessWithAdmin()

  const company = await harness.holidays.create(
    {
      name: 'Foundation day',
      holidayDate: '2026-12-28',
      holidayType: 'COMPANY',
    },
    ADMIN,
  )
  assert.equal(company.branchId, null)

  const branchHoliday = await harness.holidays.create(
    {
      name: 'Branch B anniversary',
      holidayDate: '2026-12-29',
      holidayType: 'RESTRICTED',
      branchId: BRANCH.b,
    },
    ADMIN,
  )
  assert.equal(branchHoliday.branchId, BRANCH.b)

  const branchA = await harness.holidays.create(
    {
      name: 'Branch A only',
      holidayDate: '2026-12-30',
      holidayType: 'OPTIONAL',
      branchId: BRANCH.a,
    },
    ADMIN,
  )
  assert.equal(branchA.branchId, BRANCH.a)

  const branchACalendar = await harness.holidays.list({ branchId: BRANCH.a })
  const branchADates = branchACalendar.data.map((row) => row.holidayDate.toISOString().slice(0, 10))
  assert.ok(branchADates.includes('2026-12-28'))
  assert.ok(branchADates.includes('2026-12-30'))
  assert.ok(!branchADates.includes('2026-12-29'))

  const filtered = await harness.holidays.list({ holidayType: 'PUBLIC' })
  assert.deepEqual(filtered.data.map((row) => row.id), [HOLIDAY.yearEnd])
})

test('a holiday for an unknown branch is refused', async () => {
  const harness = harnessWithAdmin()

  await assert.rejects(
    harness.holidays.create(
      {
        name: 'Ghost branch day',
        holidayDate: '2026-12-28',
        holidayType: 'PUBLIC',
        branchId: '00000000-0000-4000-8000-0000000000bb',
      },
      ADMIN,
    ),
    (error) => error.statusCode === 400,
  )
})

test('holiday writes reuse the shift permissions (HTTP)', async () => {
  const harness = createAttendanceHarness({
    grants: [['HR_ADMIN', 'shift.read']],
    assignments: [attendanceAssignment({ userId: USER.admin, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' })],
  })

  await withServer(attendanceApp(harness, { userId: USER.admin }), async (baseUrl) => {
    const read = await fetch(`${baseUrl}/api/v1/holidays`, { headers: { cookie: TEST_SESSION_COOKIE } })
    assert.equal(read.status, 200)

    const write = await fetch(`${baseUrl}/api/v1/holidays`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: TEST_SESSION_COOKIE },
      body: JSON.stringify({ name: 'Extra', holidayDate: '2026-12-31', holidayType: 'PUBLIC' }),
    })
    assert.equal(write.status, 403)
  })
})

// --- the pieces connect ------------------------------------------------------------------

test('a configured schedule reaches the attendance planner', async () => {
  const harness = harnessWithAdmin()
  const employee = harness.db.$store.employee.find((row) => row.id === EMPLOYEE.a1child)

  const before = await resolveDayPlan(harness.db, { employee, workDate: '2026-12-21' })
  assert.equal(before.scheduled, false)
  assert.equal(before.reason, PLAN_REASON.NO_ASSIGNMENT)

  const schedule = await harness.workSchedules.create(
    schedulePayload({
      days: [{ dayOfWeek: 1, isWorkingDay: true, shiftId: SHIFT.night }],
    }),
    ADMIN,
  )
  await harness.scheduleAssignments.create(
    {
      employeeId: EMPLOYEE.a1child,
      workScheduleId: schedule.id,
      effectiveFrom: '2026-12-01',
    },
    ADMIN,
  )

  const after = await resolveDayPlan(harness.db, { employee, workDate: '2026-12-21' })
  assert.equal(after.scheduled, true)
  assert.equal(after.shift.code, 'NIGHT')
  assert.equal(after.scheduledStart.toISOString(), '2026-12-21T22:00:00.000Z')
  assert.equal(after.scheduledEnd.toISOString(), '2026-12-22T06:00:00.000Z')
  assert.notEqual(after.assignmentId, ASSIGNMENT.self)
})
