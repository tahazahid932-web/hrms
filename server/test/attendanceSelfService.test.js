import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BRANCH,
  EMPLOYEE,
  EMPLOYMENT_STATUS,
  SCHEDULE,
  SHIFT,
  TERMINAL_STATUS,
  TODAY,
  USER,
  attendanceApp,
  attendanceAssignment,
  auditRowsOf,
  clockEventsOf,
  createAttendanceHarness,
  storedRecord,
  uuidFor,
} from './support/attendanceHarness.js'
import { TEST_SESSION_COOKIE, withServer } from './support/http.js'

/**
 * ESS-03 — employee attendance self-service.
 *
 * The screens are the client's own test surface; these tests are about what the API gives them and
 * what it refuses. Everything runs through the real router, the real guards and the real attendance
 * services over the fake database, with only the session stubbed.
 *
 * Three things are being checked repeatedly, because they are the whole security story of the
 * feature: the employee is the session's employee (never a request field), the schedule and history
 * are the employee's own, and a terminated employment loses every write while keeping every read.
 */

const IN_AT = new Date('2026-12-21T09:00:00.000Z')
const OUT_AT = new Date('2026-12-21T17:00:00.000Z')
const MISSING_STATUS = uuidFor('attendance:status:missing')

const ACTOR = Object.freeze({ userId: USER.subject })

function jsonHeaders(cookie = TEST_SESSION_COOKIE) {
  return cookie === null ? {} : { 'content-type': 'application/json', cookie }
}

function harnessWithAdmin(overrides = {}) {
  return createAttendanceHarness({
    assignments: [
      attendanceAssignment({ userId: USER.subject, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' }),
      attendanceAssignment({ userId: USER.admin, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' }),
    ],
    ...overrides,
  })
}

/** A finished day for the subject employee: 09:00 → 17:00. */
async function completedDay(harness) {
  const employee = await harness.selfEmployee(USER.subject)

  harness.setNow(IN_AT)
  await harness.attendance.checkIn({ employee, actor: ACTOR })
  harness.setNow(OUT_AT)
  await harness.attendance.checkOut({ employee, actor: ACTOR })
  harness.setNow(NOW_LATER)

  return { employee, record: storedRecord(harness.db, employee.id, TODAY) }
}

const NOW_LATER = new Date('2026-12-21T18:00:00.000Z')

function correctionBody(overrides = {}) {
  return {
    workDate: TODAY,
    requestedClockOut: '2026-12-21T17:30:00.000Z',
    reason: 'I left after finishing the release, please correct this punch',
    ...overrides,
  }
}

// ------------------------------------------------------------------ today and history

test('GET /attendance/me returns the caller own record and today plan (HTTP)', async () => {
  const harness = harnessWithAdmin()
  await completedDay(harness)

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance/me`, { headers: jsonHeaders() })
    assert.equal(response.status, 200)

    const body = await response.json()
    assert.equal(body.data.length, 1)
    assert.equal(body.data[0].employeeId, EMPLOYEE.a1)
    assert.equal(body.data[0].status, 'PRESENT')
    assert.equal(body.today.workDate, TODAY)
    assert.equal(body.today.record.status, 'PRESENT')
    // The shift is projected as configured: wall-clock strings the screen shows as written.
    assert.equal(body.today.plan.shift.code, 'DAY')
    assert.equal(body.today.plan.shift.startTime, '09:00')
    assert.equal(body.today.plan.shift.endTime, '17:30')
    assert.equal(body.today.plan.shift.breakMinutes, 60)
    assert.equal(body.today.plan.scheduled, true)
    assert.equal(body.today.plan.isWeeklyOff, false)
  })
})

test('an employee id in the query string selects nothing: the history stays the caller own', async () => {
  const harness = harnessWithAdmin()
  await completedDay(harness)

  // The other employee has their own completed day.
  harness.setNow(IN_AT)
  const other = await harness.selfEmployee(USER.other)
  await harness.attendance.checkIn({ employee: other, actor: { userId: USER.other } })

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/api/v1/attendance/me?employeeId=${EMPLOYEE.b1}&from=2026-12-01&to=2026-12-31`,
      { headers: jsonHeaders() },
    )
    assert.equal(response.status, 200)

    const body = await response.json()
    assert.equal(body.data.length, 1, 'only the caller records are returned')
    assert.equal(body.data.every((row) => row.employeeId === EMPLOYEE.a1), true)
  })
})

test('the history range is validated and bounded (HTTP)', async () => {
  const harness = harnessWithAdmin()

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const cases = [
      ['/api/v1/attendance/me?from=2026-12-21&to=2026-12-01', 'from after to'],
      ['/api/v1/attendance/me?from=2026-01-01&to=2027-06-01', 'more than a year'],
      ['/api/v1/attendance/me?from=21-12-2026', 'not an ISO date'],
      ['/api/v1/attendance/me?from=2026-02-30', 'not a calendar date'],
    ]

    for (const [path, label] of cases) {
      const response = await fetch(`${baseUrl}${path}`, { headers: jsonHeaders() })
      assert.equal(response.status, 400, label)
    }
  })
})

test('the default history window is thirty days and the response carries the range it used', async () => {
  const harness = harnessWithAdmin()

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance/me`, { headers: jsonHeaders() })
    const body = await response.json()

    assert.equal(body.to, TODAY)
    assert.equal(body.from, '2026-11-21')
    // No server-side pagination: the range is the bound, and it is short by default.
    assert.equal(body.pagination, undefined)
  })
})

// ------------------------------------------------------------------ punches

test('check-in and check-out are the caller own punches, stamped by the server (HTTP)', async () => {
  const harness = harnessWithAdmin()
  harness.setNow(IN_AT)

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const checkIn = await fetch(`${baseUrl}/api/v1/attendance/me/check-in`, {
      method: 'POST',
      headers: jsonHeaders(),
      // A client that tries to name someone else, or to choose its own time, is ignored.
      body: JSON.stringify({
        employeeId: EMPLOYEE.b1,
        occurredAt: '2020-01-01T00:00:00.000Z',
        firstClockInAt: '2020-01-01T00:00:00.000Z',
        status: 'PRESENT',
      }),
    })

    assert.equal(checkIn.status, 201)
    const started = await checkIn.json()
    assert.equal(started.data.record.employeeId, EMPLOYEE.a1)
    assert.equal(started.data.record.firstClockInAt, IN_AT.toISOString())
    assert.equal(started.data.record.status, 'MISSING_PUNCH')

    harness.setNow(OUT_AT)

    const checkOut = await fetch(`${baseUrl}/api/v1/attendance/me/check-out`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ employeeId: EMPLOYEE.b1 }),
    })

    assert.equal(checkOut.status, 200)
    const finished = await checkOut.json()
    assert.equal(finished.data.record.employeeId, EMPLOYEE.a1)
    assert.equal(finished.data.record.lastClockOutAt, OUT_AT.toISOString())
    assert.equal(finished.data.record.status, 'PRESENT')
  })

  const employee = await harness.selfEmployee(USER.subject)
  assert.deepEqual(
    clockEventsOf(harness.db, employee.id).map((event) => event.eventType),
    ['CLOCK_IN', 'CLOCK_OUT'],
  )
  assert.equal(clockEventsOf(harness.db, EMPLOYEE.b1).length, 0, 'nothing was written for the other employee')
})

test('a duplicate check-in and an orphan check-out are refused with the business reason (HTTP)', async () => {
  const harness = harnessWithAdmin()
  harness.setNow(IN_AT)

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const first = await fetch(`${baseUrl}/api/v1/attendance/me/check-in`, {
      method: 'POST',
      headers: jsonHeaders(),
    })
    assert.equal(first.status, 201)

    const second = await fetch(`${baseUrl}/api/v1/attendance/me/check-in`, {
      method: 'POST',
      headers: jsonHeaders(),
    })
    assert.equal(second.status, 409)
    assert.match((await second.json()).message, /already open/)
  })

  const orphan = harnessWithAdmin()
  orphan.setNow(OUT_AT)

  await withServer(attendanceApp(orphan), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance/me/check-out`, {
      method: 'POST',
      headers: jsonHeaders(),
    })
    assert.equal(response.status, 409)
    assert.match((await response.json()).message, /No open check-in/)
  })
})

test('a terminated employee cannot punch, and the refusal names no record (HTTP)', async () => {
  const harness = harnessWithAdmin({
    employees: [{ id: EMPLOYEE.a1, terminationDate: new Date(`${TODAY}T00:00:00.000Z`) }],
  })
  harness.setNow(IN_AT)

  await withServer(attendanceApp(harness), async (baseUrl) => {
    for (const path of ['/api/v1/attendance/me/check-in', '/api/v1/attendance/me/check-out']) {
      const response = await fetch(`${baseUrl}${path}`, { method: 'POST', headers: jsonHeaders() })
      assert.equal(response.status, 409, path)
    }
  })

  assert.equal(harness.db.$store.clockEvent.length, 0)
})

test('an inactive employment and an unreadable status both fail closed on a write (HTTP)', async () => {
  const inactive = harnessWithAdmin({ employees: [{ id: EMPLOYEE.a1, isActive: false }] })
  const unknown = harnessWithAdmin({ employees: [{ id: EMPLOYEE.a1, employmentStatusId: MISSING_STATUS }] })

  for (const harness of [inactive, unknown]) {
    await withServer(attendanceApp(harness), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/v1/attendance/me/check-in`, {
        method: 'POST',
        headers: jsonHeaders(),
      })
      assert.equal(response.status, 409)
    })
  }
})

test('a terminated employee keeps every read (HTTP)', async () => {
  const harness = harnessWithAdmin({ employees: [{ id: EMPLOYEE.a1, employmentStatusId: TERMINAL_STATUS }] })

  await withServer(attendanceApp(harness), async (baseUrl) => {
    for (const path of ['/api/v1/attendance/me', '/api/v1/attendance/me/schedule', '/api/v1/attendance/me/corrections']) {
      const response = await fetch(`${baseUrl}${path}`, { headers: jsonHeaders() })
      assert.equal(response.status, 200, path)
    }
  })
})

test('no session is refused on every attendance self-service route (HTTP)', async () => {
  const harness = harnessWithAdmin()

  await withServer(attendanceApp(harness), async (baseUrl) => {
    for (const [path, method] of [
      ['/api/v1/attendance/me', 'GET'],
      ['/api/v1/attendance/me/schedule', 'GET'],
      ['/api/v1/attendance/me/check-in', 'POST'],
      ['/api/v1/attendance/me/check-out', 'POST'],
      ['/api/v1/attendance/me/corrections', 'GET'],
      ['/api/v1/attendance/me/corrections', 'POST'],
    ]) {
      const response = await fetch(`${baseUrl}${path}`, { method, headers: jsonHeaders(null) })
      assert.equal(response.status, 401, `${method} ${path}`)
    }
  })
})

// ------------------------------------------------------------------ schedule

test('GET /attendance/me/schedule describes the caller own assignment and window (HTTP)', async () => {
  const harness = harnessWithAdmin()

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance/me/schedule`, { headers: jsonHeaders() })
    assert.equal(response.status, 200)

    const body = await response.json()
    assert.equal(body.today, TODAY)
    assert.equal(body.from, TODAY)
    assert.equal(body.to, '2027-01-04', 'today plus fourteen days by default')
    assert.equal(body.days.length, 15)

    assert.equal(body.assignment.workSchedule.code, 'STANDARD')
    assert.equal(body.assignment.effectiveFrom, '2026-01-01')
    assert.equal(body.assignment.effectiveTo, null)
    assert.deepEqual(body.assignment.days.map((day) => day.dayOfWeek), [1, 2, 3, 4, 5])
    assert.equal(body.assignment.days[0].shift.startTime, '09:00')
    assert.equal(body.assignment.days[0].shift.breakMinutes, 60)
  })
})

test('the schedule resolves working days, weekly offs and holidays per date (HTTP)', async () => {
  const harness = harnessWithAdmin()

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const body = await (
      await fetch(`${baseUrl}/api/v1/attendance/me/schedule?from=2026-12-21&to=2026-12-27`, {
        headers: jsonHeaders(),
      })
    ).json()

    const byDate = new Map(body.days.map((day) => [day.workDate, day]))

    assert.equal(byDate.get('2026-12-21').scheduled, true, 'a Monday is a working day')
    assert.equal(byDate.get('2026-12-25').isHoliday, true, 'the global holiday applies')
    assert.equal(byDate.get('2026-12-26').isWeeklyOff, true, 'Saturday has no pattern row')
    assert.equal(byDate.get('2026-12-27').isWeeklyOff, true, 'Sunday has no pattern row')
    assert.equal(byDate.get('2026-12-26').shift, null)
    // A holiday is an independent fact about the day, so a holiday that falls on a working day
    // still describes the shift the employee was rostered on.
    assert.equal(byDate.get('2026-12-25').shift.code, 'DAY')
    assert.equal(byDate.get('2026-12-25').scheduled, true)

    assert.deepEqual(body.holidays, [
      {
        name: 'Year end',
        holidayDate: '2026-12-25',
        holidayType: 'PUBLIC',
        isRecurringAnnually: false,
      },
    ])
  })
})

test('another branch holiday and another employee assignment are never returned', async () => {
  const harness = harnessWithAdmin({
    // Branch B keeps its own holiday; the calendar that applies to everyone stays as seeded.
    seed: {
      holiday: [
        {
          id: uuidFor('attendance:holiday:branch-b'),
          name: 'Branch B foundation day',
          holidayDate: new Date('2026-12-24T00:00:00.000Z'),
          holidayType: 'PUBLIC',
          branchId: BRANCH.b,
          isRecurringAnnually: false,
          isActive: true,
        },
      ],
    },
  })

  // The subject employee has no schedule assignment; the other employee keeps theirs.
  keepAssignmentsOf(harness, [EMPLOYEE.b1])

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const mine = await (
      await fetch(`${baseUrl}/api/v1/attendance/me/schedule?from=2026-12-21&to=2026-12-27`, {
        headers: jsonHeaders(),
      })
    ).json()

    assert.equal(mine.assignment, null, 'the other employee assignment is not mine')
    assert.equal(mine.days.every((day) => day.scheduled === false), true)
    assert.equal(mine.days.every((day) => day.reason === 'NO_ASSIGNMENT'), true)
    assert.deepEqual(
      mine.holidays.map((holiday) => holiday.name),
      ['Year end'],
      'branch B calendar is not mine',
    )
  })

  // The other employee sees their own assignment and both holidays.
  const other = await harness.selfEmployee(USER.other)
  const theirs = await harness.attendance.schedule({ employee: other, query: {} })
  assert.equal(theirs.assignment.workSchedule.code, 'STANDARD')
  assert.deepEqual(
    theirs.holidays.map((holiday) => holiday.name),
    ['Branch B foundation day', 'Year end'],
  )
})

test('the schedule window is bounded in both directions (HTTP)', async () => {
  const harness = harnessWithAdmin()

  await withServer(attendanceApp(harness), async (baseUrl) => {
    for (const [path, label] of [
      ['/api/v1/attendance/me/schedule?from=2026-12-01&to=2027-01-05', 'more than a month'],
      ['/api/v1/attendance/me/schedule?from=2026-12-21&to=2026-12-01', 'from after to'],
      ['/api/v1/attendance/me/schedule?from=2026-13-01', 'not a month'],
    ]) {
      const response = await fetch(`${baseUrl}${path}`, { headers: jsonHeaders() })
      assert.equal(response.status, 400, label)
    }
  })
})

test('an unassigned employee is unscheduled, not absent, and the plan says why', async () => {
  const harness = harnessWithAdmin()
  keepAssignmentsOf(harness, [])

  const employee = await harness.selfEmployee(USER.subject)
  const schedule = await harness.attendance.schedule({ employee, query: {} })

  assert.equal(schedule.assignment, null)
  assert.equal(schedule.days.every((day) => day.scheduled === false), true)
  assert.equal(schedule.days.every((day) => day.reason === 'NO_ASSIGNMENT'), true)
})

test('a shift that no longer exists is reported as unavailable, not as a working day', async () => {
  const harness = harnessWithAdmin()
  harness.db.$store.shift.find((row) => row.id === SHIFT.day).isActive = false

  const employee = await harness.selfEmployee(USER.subject)
  const schedule = await harness.attendance.schedule({ employee, query: { from: TODAY, to: TODAY } })

  assert.equal(schedule.days[0].scheduled, false)
  assert.equal(schedule.days[0].reason, 'SHIFT_UNAVAILABLE')
  assert.equal(schedule.assignment.days[0].shift, null, 'the pattern does not offer a dead shift')
})

/** Keep the schedule assignments of these employees only. */
function keepAssignmentsOf(harness, employeeIds) {
  const rows = harness.db.$store.scheduleAssignment

  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (!employeeIds.includes(rows[index].employeeId)) rows.splice(index, 1)
  }
}

// ------------------------------------------------------------------ corrections

test('an employee can request a correction and sees it in their own list (HTTP)', async () => {
  const harness = harnessWithAdmin()
  await completedDay(harness)

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const created = await fetch(`${baseUrl}/api/v1/attendance/me/corrections`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify(correctionBody()),
    })
    assert.equal(created.status, 201)

    const body = await created.json()
    assert.equal(body.data.correction.status, 'PENDING')
    assert.equal(body.data.record.workDate, `${TODAY}T00:00:00.000Z`)

    // A correction body is validated, so an identifier is refused outright rather than ignored.
    const forged = await fetch(`${baseUrl}/api/v1/attendance/me/corrections`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ ...correctionBody(), employeeId: EMPLOYEE.b1 }),
    })
    assert.equal(forged.status, 400)

    const list = await fetch(`${baseUrl}/api/v1/attendance/me/corrections`, { headers: jsonHeaders() })
    const listed = await list.json()
    assert.equal(listed.data.length, 1)
    assert.equal(listed.data[0].record.workDate, `${TODAY}T00:00:00.000Z`)

    // The approver identity is not part of a self-service payload.
    assert.equal(listed.data[0].reviewedByUserId, undefined)
  })
})

test('a correction for a day with no record is refused, and the record is never edited directly', async () => {
  const harness = harnessWithAdmin()
  const employee = await harness.selfEmployee(USER.subject)

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance/me/corrections`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify(correctionBody({ workDate: '2026-12-14' })),
    })
    assert.equal(response.status, 404)
  })

  assert.equal(harness.db.$store.attendanceRecord.length, 0, 'nothing was created')
  assert.equal(harness.db.$store.attendanceCorrection.length, 0)
  assert.equal(employee.id, EMPLOYEE.a1)
})

test('an employee cannot cancel another employee correction (HTTP)', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)

  const { correction } = await harness.attendanceCorrection.request({
    employee,
    payload: correctionBody(),
    actor: ACTOR,
  })

  await withServer(attendanceApp(harness, { userId: USER.other }), async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/api/v1/attendance/me/corrections/${correction.id}/cancel`,
      { method: 'POST', headers: jsonHeaders() },
    )
    assert.equal(response.status, 404)
  })

  assert.equal(storedCorrection(harness, correction.id).status, 'PENDING')
})

test('an employee can withdraw their own pending request, once (HTTP)', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)

  const { correction } = await harness.attendanceCorrection.request({
    employee,
    payload: correctionBody(),
    actor: ACTOR,
  })

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const first = await fetch(`${baseUrl}/api/v1/attendance/me/corrections/${correction.id}/cancel`, {
      method: 'POST',
      headers: jsonHeaders(),
    })
    assert.equal(first.status, 200)
    assert.equal((await first.json()).data.correction.status, 'CANCELLED')

    const second = await fetch(`${baseUrl}/api/v1/attendance/me/corrections/${correction.id}/cancel`, {
      method: 'POST',
      headers: jsonHeaders(),
    })
    assert.equal(second.status, 409, 'a decided request cannot be withdrawn again')
  })

  const audits = auditRowsOf(harness.db, correction.id)
  assert.deepEqual(audits.map((row) => row.action), ['CREATE', 'UPDATE'])
})

test('a terminated employee can neither request nor withdraw a correction (HTTP)', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)

  const { correction } = await harness.attendanceCorrection.request({
    employee,
    payload: correctionBody(),
    actor: ACTOR,
  })

  // Termination happens after the request was filed.
  harness.db.$store.employee.find((row) => row.id === EMPLOYEE.a1).terminationDate = new Date(
    `${TODAY}T00:00:00.000Z`,
  )

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const create = await fetch(`${baseUrl}/api/v1/attendance/me/corrections`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify(correctionBody()),
    })
    assert.equal(create.status, 409)

    const cancel = await fetch(`${baseUrl}/api/v1/attendance/me/corrections/${correction.id}/cancel`, {
      method: 'POST',
      headers: jsonHeaders(),
    })
    assert.equal(cancel.status, 409)
  })

  assert.equal(storedCorrection(harness, correction.id).status, 'PENDING', 'the request survives')
})

test('the approval workflow is unchanged: an administrator applies the correction (HTTP)', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)

  const { correction } = await harness.attendanceCorrection.request({
    employee,
    payload: correctionBody({ requestedStatus: null }),
    actor: ACTOR,
  })

  await withServer(attendanceApp(harness, { userId: USER.admin }), async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/api/v1/attendance/corrections/${correction.id}/approve`,
      {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ reviewComment: 'Checked against the door log' }),
      },
    )
    assert.equal(response.status, 200)
  })

  const record = storedRecord(harness.db, employee.id, TODAY)
  assert.equal(record.lastClockOutAt.toISOString(), '2026-12-21T17:30:00.000Z')
  assert.equal(record.isCorrected, true)

  const stored = storedCorrection(harness, correction.id)
  assert.equal(stored.status, 'APPROVED')
  assert.notEqual(stored.appliedAt, null)
})

test('the administrator attendance list is unchanged: scoped, paginated, and still 403 without a grant', async () => {
  const harness = harnessWithAdmin()
  await completedDay(harness)

  await withServer(attendanceApp(harness, { userId: USER.admin }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance?status=PRESENT`, {
      headers: jsonHeaders(),
    })
    assert.equal(response.status, 200)

    const body = await response.json()
    assert.equal(body.data.length, 1)
    assert.equal(body.pagination.page, 1)
    assert.equal(body.pagination.total, 1)
  })

  // The subject holds the permission through the harness; a principal with no employee link but no
  // grant is refused on the administrative route, which is what "unchanged" means here.
  const unprivileged = createAttendanceHarness({ grants: [], assignments: [] })

  await withServer(attendanceApp(unprivileged, { userId: USER.service }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance`, { headers: jsonHeaders() })
    assert.equal(response.status, 403)
  })
})

function storedCorrection(harness, id) {
  return harness.db.$store.attendanceCorrection.find((row) => row.id === id)
}

// ------------------------------------------------------------------ statuses and employment

test('the employment statuses the schedule and punches depend on are the seeded ones', async () => {
  const harness = harnessWithAdmin()
  const employee = await harness.selfEmployee(USER.subject)

  assert.equal(employee.employmentStatusId, EMPLOYMENT_STATUS.active)
  assert.equal(harness.db.$store.workSchedule.find((row) => row.id === SCHEDULE.standard).code, 'STANDARD')
})
