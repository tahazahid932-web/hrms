import assert from 'node:assert/strict'
import test from 'node:test'
import { createAttendanceService } from '../src/services/attendance.service.js'
import { ClockEventType } from '@prisma/client'
import {
  EMPLOYEE,
  EMPLOYMENT_STATUS,
  SHIFT,
  TERMINAL_STATUS,
  TODAY,
  USER,
  attendanceApp,
  auditRowsOf,
  clockEventsOf,
  createAttendanceHarness,
  storedRecord,
} from './support/attendanceHarness.js'
import { TEST_SESSION_COOKIE, withServer } from './support/http.js'

/**
 * A7.3 — employee check-in and check-out.
 *
 * Service tests run against the fake database; the HTTP tests run the real router, the real guards
 * and the real services, with only the session stubbed. Concurrency here is sequential: the fake
 * cannot interleave two transactions, so the row lock itself remains a PostgreSQL-only guarantee.
 */

const CHECK_IN_AT = new Date('2026-12-21T08:58:00.000Z')
const CHECK_OUT_AT = new Date('2026-12-21T17:32:00.000Z')

async function self(harness) {
  return harness.selfEmployee()
}

/** The headers an authenticated JSON request carries. */
function jsonHeaders(cookie = TEST_SESSION_COOKIE) {
  return cookie === null ? {} : { 'content-type': 'application/json', cookie }
}

test('a check-in writes the record, the event and the audit row together', async () => {
  const harness = createAttendanceHarness({ now: CHECK_IN_AT })
  const employee = await self(harness)

  const { record, plan } = await harness.attendance.checkIn({
    employee,
    actor: { userId: USER.subject, ipAddress: '203.0.113.7' },
  })

  assert.equal(record.status, 'MISSING_PUNCH')
  assert.equal(record.source, 'WEB')
  assert.equal(record.workDate.toISOString(), `${TODAY}T00:00:00.000Z`)
  assert.equal(record.firstClockInAt.toISOString(), CHECK_IN_AT.toISOString())
  assert.equal(record.lastClockOutAt, null)
  assert.equal(record.scheduledStart.toISOString(), '2026-12-21T09:00:00.000Z')
  assert.equal(record.scheduledEnd.toISOString(), '2026-12-21T17:30:00.000Z')
  assert.equal(record.shiftId, SHIFT.day)
  assert.equal(plan.shift.code, 'DAY')

  const events = clockEventsOf(harness.db, employee.id)
  assert.equal(events.length, 1)
  assert.equal(events[0].eventType, 'CLOCK_IN')
  assert.equal(events[0].attendanceRecordId, record.id)
  assert.equal(events[0].source, 'WEB')
  assert.equal(events[0].occurredAt.toISOString(), CHECK_IN_AT.toISOString())

  const audits = auditRowsOf(harness.db, record.id)
  assert.equal(audits.length, 1)
  assert.equal(audits[0].action, 'CREATE')
  assert.equal(audits[0].actorUserId, USER.subject)
  assert.equal(audits[0].module, 'ATTENDANCE')

  assert.deepEqual(
    harness.db.rawQueries.map((entry) => entry.statement),
    ['employee FOR UPDATE'],
  )
})

test('a second check-in while one is open is refused', async () => {
  const harness = createAttendanceHarness({ now: CHECK_IN_AT })
  const employee = await self(harness)

  await harness.attendance.checkIn({ employee, actor: { userId: USER.subject } })
  harness.advanceMinutes(5)

  await assert.rejects(
    harness.attendance.checkIn({ employee, actor: { userId: USER.subject } }),
    (error) => error.statusCode === 409,
  )

  assert.equal(clockEventsOf(harness.db, employee.id).length, 1)
  assert.equal(harness.db.$store.attendanceRecord.length, 1)
})

test('a check-out completes the record with the derived minutes', async () => {
  const harness = createAttendanceHarness({ now: CHECK_IN_AT })
  const employee = await self(harness)

  await harness.attendance.checkIn({ employee, actor: { userId: USER.subject } })
  harness.setNow(CHECK_OUT_AT)

  const { record } = await harness.attendance.checkOut({
    employee,
    actor: { userId: USER.subject },
  })

  assert.equal(record.status, 'PRESENT')
  assert.equal(record.workedMinutes, 454)
  assert.equal(record.breakMinutes, 60)
  assert.equal(record.lateMinutes, 0)
  assert.equal(record.firstClockInAt.toISOString(), CHECK_IN_AT.toISOString())
  assert.equal(record.lastClockOutAt.toISOString(), CHECK_OUT_AT.toISOString())

  const events = clockEventsOf(harness.db, employee.id)
  assert.deepEqual(events.map((event) => event.eventType), ['CLOCK_IN', 'CLOCK_OUT'])

  const audits = auditRowsOf(harness.db, record.id)
  assert.deepEqual(audits.map((row) => row.action), ['CREATE', 'UPDATE'])
})

test('a check-out without an open check-in is refused', async () => {
  const harness = createAttendanceHarness({ now: CHECK_OUT_AT })
  const employee = await self(harness)

  await assert.rejects(
    harness.attendance.checkOut({ employee, actor: { userId: USER.subject } }),
    (error) => error.statusCode === 409,
  )

  assert.equal(harness.db.$store.clockEvent.length, 0)
})

test('a second check-out for the same day is refused', async () => {
  const harness = createAttendanceHarness({ now: CHECK_IN_AT })
  const employee = await self(harness)

  await harness.attendance.checkIn({ employee, actor: { userId: USER.subject } })
  harness.setNow(CHECK_OUT_AT)
  await harness.attendance.checkOut({ employee, actor: { userId: USER.subject } })

  harness.advanceMinutes(10)
  await assert.rejects(
    harness.attendance.checkOut({ employee, actor: { userId: USER.subject } }),
    (error) => error.statusCode === 409,
  )

  // And the day is complete, so it cannot be reopened by a new check-in either.
  await assert.rejects(
    harness.attendance.checkIn({ employee, actor: { userId: USER.subject } }),
    (error) => error.statusCode === 409,
  )
})

test('punches from the termination date onwards are refused', async () => {
  const harness = createAttendanceHarness({
    employees: [{ id: EMPLOYEE.a1, terminationDate: new Date(`${TODAY}T00:00:00.000Z`) }],
    now: CHECK_IN_AT,
  })
  const employee = await self(harness)

  await assert.rejects(
    harness.attendance.checkIn({ employee, actor: { userId: USER.subject } }),
    (error) => error.statusCode === 409,
  )

  harness.advanceMinutes(-1440)
  // The day before the termination date is still allowed.
  const { record } = await harness.attendance.checkIn({
    employee,
    actor: { userId: USER.subject },
  })
  assert.equal(record.workDate.toISOString(), '2026-12-20T00:00:00.000Z')
})

test('a terminal employment status is refused', async () => {
  const harness = createAttendanceHarness({
    employees: [{ id: EMPLOYEE.a1, employmentStatusId: TERMINAL_STATUS }],
    now: CHECK_IN_AT,
  })
  const employee = await self(harness)

  await assert.rejects(
    harness.attendance.checkIn({ employee, actor: { userId: USER.subject } }),
    (error) => error.statusCode === 409,
  )
})

test('an inactive employment record is refused', async () => {
  const harness = createAttendanceHarness({
    employees: [{ id: EMPLOYEE.a1, isActive: false }],
    now: CHECK_IN_AT,
  })
  const employee = await self(harness)

  await assert.rejects(
    harness.attendance.checkIn({ employee, actor: { userId: USER.subject } }),
    (error) => error.statusCode === 409,
  )
})

test('an overnight shift keeps the starting business date through check-out', async () => {
  const harness = createAttendanceHarness({ now: new Date('2026-12-21T22:05:00.000Z') })
  for (const row of harness.db.$store.workScheduleDay) row.shiftId = SHIFT.night
  const employee = await self(harness)

  const checkedIn = await harness.attendance.checkIn({
    employee,
    actor: { userId: USER.subject },
  })
  assert.equal(checkedIn.record.workDate.toISOString(), `${TODAY}T00:00:00.000Z`)
  assert.equal(checkedIn.record.scheduledEnd.toISOString(), '2026-12-22T06:00:00.000Z')

  harness.setNow(new Date('2026-12-22T06:10:00.000Z'))
  const { record } = await harness.attendance.checkOut({
    employee,
    actor: { userId: USER.subject },
  })

  assert.equal(record.workDate.toISOString(), `${TODAY}T00:00:00.000Z`)
  assert.equal(record.status, 'PRESENT')
  assert.equal(record.workedMinutes, 485 - 45)
  assert.equal(record.lateMinutes, 0)
  assert.equal(record.earlyDepartureMinutes, 0)

  const stored = storedRecord(harness.db, employee.id, TODAY)
  assert.equal(stored.lastClockOutAt.toISOString(), '2026-12-22T06:10:00.000Z')
})

test('working on a public holiday records work, not the holiday', async () => {
  const harness = createAttendanceHarness({
    now: new Date('2026-12-25T09:00:00.000Z'),
  })
  const employee = await self(harness)

  const { record, plan } = await harness.attendance.checkIn({
    employee,
    actor: { userId: USER.subject },
  })

  assert.equal(plan.isHoliday, true)
  assert.equal(record.status, 'MISSING_PUNCH')

  harness.setNow(new Date('2026-12-25T17:30:00.000Z'))
  const done = await harness.attendance.checkOut({
    employee,
    actor: { userId: USER.subject },
  })
  assert.equal(done.record.status, 'PRESENT')
})

test('a failed audit write rolls the punch back', async () => {
  const harness = createAttendanceHarness({ now: CHECK_IN_AT })
  const employee = await self(harness)

  const failingAudit = {
    async record() {
      throw new Error('audit storage unavailable')
    },
  }

  const service = createAttendanceService({
    db: harness.db,
    audit: failingAudit,
    authorization: harness.authz,
    clock: () => harness.clock.now,
  })

  await assert.rejects(
    service.checkIn({ employee, actor: { userId: USER.subject } }),
    /audit storage unavailable/,
  )

  assert.equal(harness.db.$store.attendanceRecord.length, 0)
  assert.equal(harness.db.$store.clockEvent.length, 0)
})

test('the session employee is the only employee a punch can touch (HTTP)', async () => {
  const harness = createAttendanceHarness({ now: CHECK_IN_AT })

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance/me/check-in`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        employeeId: EMPLOYEE.b1,
        occurredAt: '2020-01-01T00:00:00.000Z',
        status: 'PRESENT',
        workedMinutes: 999,
      }),
    })

    assert.equal(response.status, 201)
    const body = await response.json()
    assert.equal(body.data.record.employeeId, EMPLOYEE.a1)
    assert.equal(body.data.record.status, 'MISSING_PUNCH')
    assert.equal(body.data.record.occurredAt, undefined)
  })

  const events = harness.db.$store.clockEvent
  assert.equal(events.length, 1)
  assert.equal(events[0].employeeId, EMPLOYEE.a1)
  assert.equal(events[0].occurredAt.toISOString(), CHECK_IN_AT.toISOString())
  assert.equal(harness.db.$store.attendanceRecord.length, 1)
})

test('self-service endpoints refuse an anonymous caller (HTTP)', async () => {
  const harness = createAttendanceHarness()

  await withServer(attendanceApp(harness), async (baseUrl) => {
    for (const [path, method] of [
      ['/api/v1/attendance/me/check-in', 'POST'],
      ['/api/v1/attendance/me/check-out', 'POST'],
      ['/api/v1/attendance/me', 'GET'],
    ]) {
      const response = await fetch(`${baseUrl}${path}`, { method, headers: jsonHeaders(null) })
      assert.equal(response.status, 401, `${method} ${path}`)
      assert.equal(harness.db.$store.attendanceRecord.length, 0)
    }
  })
})

test('a principal without a live employee link gets a bare 403 (HTTP)', async () => {
  const harness = createAttendanceHarness()

  await withServer(attendanceApp(harness, { userId: USER.service }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance/me`, {
      headers: jsonHeaders(),
    })

    assert.equal(response.status, 403)
    const body = await response.json()
    assert.equal(body.message, 'Forbidden')
    assert.equal(body.data, undefined)
  })
})

test('a check-out response never leaks another employee', async () => {
  const harness = createAttendanceHarness({ now: CHECK_IN_AT })
  const employee = await self(harness)

  await harness.attendance.checkIn({ employee, actor: { userId: USER.subject } })
  harness.setNow(CHECK_OUT_AT)

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance/me/check-out`, {
      method: 'POST',
      headers: jsonHeaders(),
    })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.data.record.employeeId, EMPLOYEE.a1)
    assert.equal(body.data.record.workedMinutes, 454)
  })
})

test('the clock-event vocabulary is the approved pair', () => {
  assert.deepEqual(Object.values(ClockEventType).sort(), ['CLOCK_IN', 'CLOCK_OUT'])
  assert.notEqual(EMPLOYMENT_STATUS.active, undefined)
})
