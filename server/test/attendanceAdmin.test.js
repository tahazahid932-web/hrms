import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ATTENDANCE_PERMISSIONS,
  BRANCH,
  EMPLOYEE,
  USER,
  attendanceApp,
  attendanceAssignment,
  createAttendanceHarness,
} from './support/attendanceHarness.js'
import { TEST_SESSION_COOKIE, withServer } from './support/http.js'

/**
 * A7.5 — administrative attendance: reads, reporting and absence finalization.
 *
 * The tests that matter most are the negative ones about finalization. Writing `ABSENT` is the only
 * way an attendance row can claim someone did not come to work, so every guard against writing it
 * wrongly — no schedule, holiday, weekly off, not yet hired, already terminated, already recorded,
 * out of scope, in the future — has its own test.
 */

const WEEK = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']
const NOW = new Date('2026-12-21T09:00:00.000Z')
const ADMIN = Object.freeze({ userId: USER.admin })

function harnessWithAdmin(overrides = {}) {
  return createAttendanceHarness({
    now: NOW,
    assignments: [
      attendanceAssignment({ userId: USER.subject, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' }),
      attendanceAssignment({ userId: USER.admin, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' }),
    ],
    ...overrides,
  })
}

function absences(harness) {
  return harness.db.$store.attendanceRecord.filter((row) => row.status === 'ABSENT')
}

// --- finalization -------------------------------------------------------------------------

test('finalization writes ABSENT for every scheduled employee and working day', async () => {
  const harness = harnessWithAdmin()

  const result = await harness.attendance.finalize({ from: WEEK[0], to: WEEK[4] }, ADMIN)

  assert.equal(result.created, 10)
  assert.equal(result.skipped, 0)
  assert.deepEqual(result.dates.map((entry) => entry.date), WEEK)

  const rows = absences(harness)
  assert.equal(rows.length, 10)
  for (const row of rows) {
    assert.equal(row.source, 'SYSTEM')
    assert.equal(row.workedMinutes, 0)
    assert.equal(row.firstClockInAt, null)
    assert.equal(row.lastClockOutAt, null)
    assert.equal(row.isCorrected, false)
    assert.equal(row.shiftId, harness.db.$store.shift.find((shift) => shift.code === 'DAY').id)
    assert.notEqual(row.scheduledStart, null)
    assert.notEqual(row.scheduledEnd, null)
  }

  assert.equal(new Set(rows.map((row) => row.employeeId)).size, 2)
  assert.equal(harness.db.$store.auditLog.length, 10)
  assert.ok(harness.db.$store.auditLog.every((row) => row.reason === 'Absence finalization'))
})

test('finalization is idempotent: a second identical call changes nothing', async () => {
  const harness = harnessWithAdmin()

  const first = await harness.attendance.finalize({ from: WEEK[0], to: WEEK[1] }, ADMIN)
  assert.equal(first.created, 4)

  const second = await harness.attendance.finalize({ from: WEEK[0], to: WEEK[1] }, ADMIN)
  assert.equal(second.created, 0)
  assert.equal(second.skipped, 4)
  assert.equal(absences(harness).length, 4)
  assert.equal(harness.db.$store.auditLog.length, 4)
})

test('a recorded day is never overwritten by finalization', async () => {
  const harness = harnessWithAdmin()
  const employee = await harness.selfEmployee(USER.subject)

  harness.setNow(new Date('2026-12-14T09:00:00.000Z'))
  await harness.attendance.checkIn({ employee, actor: { userId: USER.subject } })
  harness.setNow(new Date('2026-12-14T17:30:00.000Z'))
  await harness.attendance.checkOut({ employee, actor: { userId: USER.subject } })

  harness.setNow(NOW)
  const result = await harness.attendance.finalize({ from: WEEK[0], to: WEEK[0] }, ADMIN)

  assert.equal(result.created, 1)
  assert.equal(result.skipped, 1)

  const subjectRecord = harness.db.$store.attendanceRecord.find(
    (row) => row.employeeId === EMPLOYEE.a1,
  )
  assert.equal(subjectRecord.status, 'PRESENT')
  assert.equal(subjectRecord.workedMinutes, 450)
})

test('weekends and holidays are never absence', async () => {
  const harness = harnessWithAdmin()

  const weekend = await harness.attendance.finalize({ from: '2026-12-19', to: '2026-12-20' }, ADMIN)
  assert.equal(weekend.created, 0)
  assert.equal(weekend.skipped, 4)

  harness.setNow(new Date('2026-12-31T09:00:00.000Z'))
  const holiday = await harness.attendance.finalize({ from: '2026-12-25', to: '2026-12-25' }, ADMIN)
  assert.equal(holiday.created, 0)
  assert.equal(holiday.skipped, 2)

  assert.equal(absences(harness).length, 0)
})

test('employees who were not expected to work are never marked absent', async () => {
  const harness = harnessWithAdmin({
    employees: [
      {
        id: EMPLOYEE.a1child,
        employeeNumber: 'EMP-0003',
        firstName: 'Unassigned',
        lastName: 'Engineer',
        branchId: BRANCH.a,
        departmentId: null,
        positionId: null,
        employmentTypeId: null,
        employmentStatusId: null,
        userId: null,
        hireDate: new Date('2026-01-05T00:00:00.000Z'),
        terminationDate: null,
        isActive: true,
        deletedAt: null,
      },
      { id: EMPLOYEE.b1, terminationDate: new Date('2026-12-01T00:00:00.000Z') },
    ],
  })

  const result = await harness.attendance.finalize({ from: WEEK[0], to: WEEK[0] }, ADMIN)

  // Only the one active, assigned, in-scope employee gets a row.
  assert.equal(result.created, 1)
  assert.deepEqual(absences(harness).map((row) => row.employeeId), [EMPLOYEE.a1])
})

test('an employee hired after the date is not absent before their first day', async () => {
  const harness = harnessWithAdmin({
    employees: [{ id: EMPLOYEE.a1, hireDate: new Date('2026-12-17T00:00:00.000Z') }],
  })

  const result = await harness.attendance.finalize({ from: WEEK[0], to: WEEK[4] }, ADMIN)

  // Five working days for the branch-B employee, two for the one hired on the 17th.
  assert.equal(result.created, 2 + 5)
  assert.deepEqual(
    absences(harness)
      .filter((row) => row.employeeId === EMPLOYEE.a1)
      .map((row) => row.workDate.toISOString().slice(0, 10))
      .sort(),
    ['2026-12-17', '2026-12-18'],
  )
})

test('finalization respects the caller scope', async () => {
  const harness = createAttendanceHarness({
    now: NOW,
    assignments: [
      attendanceAssignment({ userId: USER.admin, roleCode: 'HR_ADMIN', scopeType: 'BRANCH', branchId: BRANCH.a, permissions: [] }),
    ],
  })

  const result = await harness.attendance.finalize({ from: WEEK[0], to: WEEK[0] }, ADMIN)

  assert.equal(result.created, 1)
  assert.equal(absences(harness)[0].employeeId, EMPLOYEE.a1)
})

test('finalization refuses a range it cannot police', async () => {
  const harness = harnessWithAdmin()

  await assert.rejects(
    harness.attendance.finalize({ from: '2026-12-14', to: '2026-12-22' }, ADMIN),
    (error) => error.statusCode === 400 && /within 7 days/.test(JSON.stringify(error.details)),
  )

  await assert.rejects(
    harness.attendance.finalize({ from: '2026-12-21', to: '2026-12-22' }, ADMIN),
    (error) => error.statusCode === 400 && /future/.test(JSON.stringify(error.details)),
  )

  await assert.rejects(
    harness.attendance.finalize({ from: '2026-12-18', to: '2026-12-14' }, ADMIN),
    (error) => error.statusCode === 400,
  )

  await assert.rejects(
    harness.attendance.finalize({ from: WEEK[0] }, ADMIN),
    (error) => error.statusCode === 400,
  )

  assert.equal(absences(harness).length, 0)
})

test('finalization requires attendance.update, not merely attendance.read', async () => {
  const harness = createAttendanceHarness({
    now: NOW,
    grants: [['HR_ADMIN', 'attendance.read']],
    assignments: [attendanceAssignment({ userId: USER.subject, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' })],
  })

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance/finalization`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: TEST_SESSION_COOKIE },
      body: JSON.stringify({ from: WEEK[0], to: WEEK[0] }),
    })

    assert.equal(response.status, 403)
    assert.equal(absences(harness).length, 0)
  })
})

test('finalization is only reachable by POST (HTTP)', async () => {
  const harness = harnessWithAdmin()

  await withServer(attendanceApp(harness, { userId: USER.admin }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance/finalization?from=2026-12-14&to=2026-12-14`, {
      headers: { cookie: TEST_SESSION_COOKIE },
    })

    // A GET on the finalization path falls through to `GET /:id`, which now refuses a non-UUID before
    // any query. What this test guarantees is unchanged: a GET writes nothing.
    assert.equal(response.status, 400)
    assert.equal(absences(harness).length, 0)

    const posted = await fetch(`${baseUrl}/api/v1/attendance/finalization`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: TEST_SESSION_COOKIE },
      body: JSON.stringify({ from: '2026-12-14', to: '2026-12-14' }),
    })

    assert.equal(posted.status, 200)
    const body = await posted.json()
    assert.equal(body.data.created, 2)
  })
})

// --- reads -------------------------------------------------------------------------------

test('the caller sees their own day and history', async () => {
  const harness = harnessWithAdmin()
  const employee = await harness.selfEmployee(USER.subject)

  harness.setNow(new Date('2026-12-21T09:05:00.000Z'))
  const before = await harness.attendance.today({ employee })
  assert.equal(before.workDate, '2026-12-21')
  assert.equal(before.plan.scheduled, true)
  assert.equal(before.plan.shift.code, 'DAY')
  assert.equal(before.record, null)

  await harness.attendance.checkIn({ employee, actor: { userId: USER.subject } })

  const after = await harness.attendance.today({ employee })
  assert.equal(after.record.status, 'MISSING_PUNCH')

  const history = await harness.attendance.listMine({ employee })
  assert.equal(history.data.length, 1)
  assert.equal(history.from, '2026-11-21')
  assert.equal(history.to, '2026-12-21')

  const narrowed = await harness.attendance.listMine({
    employee,
    query: { from: '2026-12-21', to: '2026-12-21' },
  })
  assert.equal(narrowed.data.length, 1)

  await assert.rejects(
    harness.attendance.listMine({ employee, query: { from: '2026-12-21', to: '2026-12-01' } }),
    (error) => error.statusCode === 400,
  )
})

test('administrative listing paginates, filters and sorts', async () => {
  const harness = harnessWithAdmin()
  await harness.attendance.finalize({ from: WEEK[0], to: WEEK[4] }, ADMIN)

  const page = await harness.attendance.listAdmin({ page: 1, pageSize: 4 }, { userId: USER.admin })
  assert.equal(page.data.length, 4)
  assert.equal(page.pagination.total, 10)
  assert.equal(page.pagination.totalPages, 3)
  assert.ok(page.data[0].employee !== null)
  assert.equal(page.data[0].workDate.toISOString().slice(0, 10), '2026-12-18')

  const filtered = await harness.attendance.listAdmin(
    { status: 'ABSENT', from: '2026-12-14', to: '2026-12-15', sort: 'workDate', order: 'asc' },
    { userId: USER.admin },
  )
  assert.equal(filtered.data.length, 4)
  assert.deepEqual(
    filtered.data.map((row) => row.workDate.toISOString().slice(0, 10)),
    ['2026-12-14', '2026-12-14', '2026-12-15', '2026-12-15'],
  )

  await assert.rejects(
    harness.attendance.listAdmin({ status: 'NOT_A_STATUS' }, { userId: USER.admin }),
    (error) => error.statusCode === 400,
  )

  await assert.rejects(
    harness.attendance.listAdmin({ sort: 'workedMinutes' }, { userId: USER.admin }),
    (error) => error.statusCode === 400,
  )
})

test('a scoped reader cannot see another branch', async () => {
  const harness = createAttendanceHarness({
    now: NOW,
    assignments: [
      attendanceAssignment({ userId: USER.subject, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' }),
      attendanceAssignment({ userId: USER.admin, roleCode: 'HR_ADMIN', scopeType: 'BRANCH', branchId: BRANCH.a }),
    ],
  })
  // Both branches are finalized by the global administrator; the scoped reader then sees only A.
  await harness.attendance.finalize({ from: WEEK[0], to: WEEK[0] }, { userId: USER.subject })

  const listed = await harness.attendance.listAdmin({}, { userId: USER.admin })
  assert.ok(listed.data.every((row) => row.employee.branchId === BRANCH.a))

  await assert.rejects(
    harness.attendance.listAdmin({ employeeId: EMPLOYEE.b1 }, { userId: USER.admin }),
    (error) => error.statusCode === 403,
  )

  const branchBRecord = harness.db.$store.attendanceRecord.find(
    (row) => row.employeeId === EMPLOYEE.b1,
  )
  await assert.rejects(
    harness.attendance.getById(branchBRecord.id, { userId: USER.admin }),
    (error) => error.statusCode === 403,
  )

  await assert.rejects(
    harness.attendance.employeeHistory(EMPLOYEE.b1, {}, { userId: USER.admin }),
    (error) => error.statusCode === 403,
  )
})

test('an unknown record is a 404, not a 403', async () => {
  const harness = harnessWithAdmin()

  await assert.rejects(
    harness.attendance.getById('00000000-0000-4000-8000-0000000000ff', { userId: USER.admin }),
    (error) => error.statusCode === 404,
  )
})

test('the summary counts by status, department and day', async () => {
  const harness = harnessWithAdmin()
  await harness.attendance.finalize({ from: WEEK[0], to: WEEK[1] }, ADMIN)

  const summary = await harness.attendance.summary(
    { from: '2026-12-14', to: '2026-12-15' },
    { userId: USER.admin },
  )
  assert.equal(summary.totals.records, 4)
  assert.equal(summary.byStatus.ABSENT, 4)
  assert.equal(summary.daily.length, 2)

  const byDepartment = await harness.attendance.summary(
    { from: '2026-12-14', to: '2026-12-15', groupBy: 'department' },
    { userId: USER.admin },
  )
  assert.equal(byDepartment.groups.length, 2)
  assert.equal(byDepartment.groups[0].records, 2)

  const byBranch = await harness.attendance.summary(
    { from: '2026-12-14', to: '2026-12-15', groupBy: 'branch' },
    { userId: USER.admin },
  )
  assert.deepEqual(byBranch.groups.map((group) => group.key).sort(), [BRANCH.a, BRANCH.b].sort())

  await assert.rejects(
    harness.attendance.summary({ from: '2026-12-14', to: '2026-12-15', groupBy: 'shift' }, { userId: USER.admin }),
    (error) => error.statusCode === 400,
  )

  await assert.rejects(
    harness.attendance.summary({ to: '2026-12-15' }, { userId: USER.admin }),
    (error) => error.statusCode === 400,
  )
})

test('the literal routes are not captured by the record identifier (HTTP)', async () => {
  const harness = harnessWithAdmin()

  await withServer(attendanceApp(harness, { userId: USER.admin }), async (baseUrl) => {
    const summary = await fetch(`${baseUrl}/api/v1/attendance/summary?from=2026-12-14&to=2026-12-14`, {
      headers: { cookie: TEST_SESSION_COOKIE },
    })
    assert.equal(summary.status, 200)

    const queue = await fetch(`${baseUrl}/api/v1/attendance/corrections`, {
      headers: { cookie: TEST_SESSION_COOKIE },
    })
    assert.equal(queue.status, 200)

    const me = await fetch(`${baseUrl}/api/v1/attendance/me`, {
      headers: { cookie: TEST_SESSION_COOKIE },
    })
    assert.equal(me.status, 403) // the admin principal has no employee record of its own

    const missing = await fetch(`${baseUrl}/api/v1/attendance/00000000-0000-4000-8000-0000000000ff`, {
      headers: { cookie: TEST_SESSION_COOKIE },
    })
    assert.equal(missing.status, 404)

    const notUuid = await fetch(`${baseUrl}/api/v1/attendance/not-a-uuid`, {
      headers: { cookie: TEST_SESSION_COOKIE },
    })
    assert.equal(notUuid.status, 400)
    assert.equal((await notUuid.json()).details[0].field, 'id')
  })
})

test('a malformed identifier is refused as validation, not answered as a server fault (HTTP)', async () => {
  const harness = harnessWithAdmin()

  await withServer(attendanceApp(harness, { userId: USER.admin }), async (baseUrl) => {
    const calls = [
      [`${baseUrl}/api/v1/attendance/employees/not-a-uuid`, undefined],
      [`${baseUrl}/api/v1/attendance/corrections/not-a-uuid/approve`, {}],
      [`${baseUrl}/api/v1/attendance/not-a-uuid/corrections`, { status: 'PRESENT', reason: 'probe' }],
    ]

    const statuses = []
    for (const [url, body] of calls) {
      const response = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers:
          body === undefined
            ? { cookie: TEST_SESSION_COOKIE }
            : { cookie: TEST_SESSION_COOKIE, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      statuses.push([url.replace(baseUrl, ''), response.status])
    }

    // Not 500: a driver that refuses the query must not turn the caller's typo into a server fault.
    assert.deepEqual(
      statuses.map(([, status]) => status),
      [400, 400, 400],
    )
  })
})

test('a read without attendance.read is refused before any query (HTTP)', async () => {
  const harness = createAttendanceHarness({
    now: NOW,
    grants: [['HR_ADMIN', 'employee.read']],
    assignments: [attendanceAssignment({ userId: USER.admin, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' })],
  })

  await withServer(attendanceApp(harness, { userId: USER.admin }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance`, {
      headers: { cookie: TEST_SESSION_COOKIE },
    })

    assert.equal(response.status, 403)
    assert.ok(ATTENDANCE_PERMISSIONS.includes('attendance.read'))
  })
})
