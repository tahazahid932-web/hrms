import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BRANCH,
  EMPLOYEE,
  TODAY,
  USER,
  attendanceApp,
  attendanceAssignment,
  createAttendanceHarness,
  storedRecord,
} from './support/attendanceHarness.js'
import { TEST_SESSION_COOKIE, withServer } from './support/http.js'

/**
 * A7.4 — attendance corrections.
 *
 * Every test drives real service code over the fake database. The correction invariants that the
 * migration enforces with CHECK constraints (`APPROVED` ⇒ `applied_at`, reviewer iff decided) are
 * asserted on the stored rows as well as the API result, because a service that writes the right
 * response but the wrong row would still fail on PostgreSQL.
 */

const IN_AT = new Date('2026-12-21T09:00:00.000Z')
const OUT_AT = new Date('2026-12-21T17:00:00.000Z')

const ACTOR = Object.freeze({ userId: USER.subject })
const ADMIN = Object.freeze({ userId: USER.admin })

function harnessWithAdmin(overrides = {}) {
  return createAttendanceHarness({
    assignments: [
      attendanceAssignment({ userId: USER.subject, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' }),
      attendanceAssignment({ userId: USER.admin, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' }),
    ],
    ...overrides,
  })
}

/** A finished day for the subject employee: 09:00 → 17:00 (20 minutes early). */
async function completedDay(harness) {
  const employee = await harness.selfEmployee(USER.subject)

  harness.setNow(IN_AT)
  await harness.attendance.checkIn({ employee, actor: ACTOR })
  harness.setNow(OUT_AT)
  await harness.attendance.checkOut({ employee, actor: ACTOR })

  return { employee, record: storedRecord(harness.db, employee.id, TODAY) }
}

function correctionPayload(overrides = {}) {
  return {
    workDate: TODAY,
    requestedClockOut: '2026-12-21T17:30:00.000Z',
    reason: 'I left after finishing the release, please correct the check-out',
    ...overrides,
  }
}

test('an employee can request a correction for their own record', async () => {
  const harness = harnessWithAdmin()
  const { employee, record } = await completedDay(harness)

  const { correction } = await harness.attendanceCorrection.request({
    employee,
    payload: correctionPayload(),
    actor: ACTOR,
  })

  assert.equal(correction.status, 'PENDING')
  assert.equal(correction.requestedByUserId, USER.subject)
  assert.equal(correction.appliedAt, null)
  assert.equal(correction.attendanceRecordId, record.id)
  assert.equal(correction.requestedClockOut.toISOString(), '2026-12-21T17:30:00.000Z')
  assert.equal(record.status, 'PRESENT')

  const audits = harness.db.$store.auditLog.filter((row) => row.entityId === correction.id)
  assert.equal(audits.length, 1)
  assert.equal(audits[0].action, 'CREATE')
  assert.equal(audits[0].entityType, 'att_attendance_correction')
})

test('a correction for a date with no record is refused', async () => {
  const harness = harnessWithAdmin()
  const employee = await harness.selfEmployee(USER.subject)

  await assert.rejects(
    harness.attendanceCorrection.request({
      employee,
      payload: correctionPayload({ workDate: '2026-12-20' }),
      actor: ACTOR,
    }),
    (error) => error.statusCode === 404,
  )
})

test('the 30-day self-service window is enforced at both boundaries', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)

  // Exactly 30 calendar days after the work date is still inside the window.
  harness.setNow(new Date('2027-01-20T09:00:00.000Z'))
  const { correction } = await harness.attendanceCorrection.request({
    employee,
    payload: correctionPayload(),
    actor: ACTOR,
  })
  assert.equal(correction.status, 'PENDING')

  // One day later the same request is outside it.
  harness.setNow(new Date('2027-01-21T09:00:00.000Z'))
  await assert.rejects(
    harness.attendanceCorrection.request({
      employee,
      payload: correctionPayload(),
      actor: ACTOR,
    }),
    (error) => error.statusCode === 409 && /30 calendar days/.test(error.message),
  )
})

test('a configurable window is honoured', async () => {
  const harness = harnessWithAdmin({ windowDays: 0 })
  const { employee } = await completedDay(harness)

  harness.setNow(new Date('2026-12-22T09:00:00.000Z'))
  await assert.rejects(
    harness.attendanceCorrection.request({
      employee,
      payload: correctionPayload(),
      actor: ACTOR,
    }),
    (error) => error.statusCode === 409,
  )
})

test('a future work date and a second pending request are refused', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)

  harness.setNow(new Date('2026-12-20T09:00:00.000Z'))
  await assert.rejects(
    harness.attendanceCorrection.request({
      employee,
      payload: correctionPayload({ workDate: '2026-12-21' }),
      actor: ACTOR,
    }),
    (error) => error.statusCode === 409,
  )

  harness.setNow(new Date('2026-12-21T18:00:00.000Z'))
  await harness.attendanceCorrection.request({ employee, payload: correctionPayload(), actor: ACTOR })

  await assert.rejects(
    harness.attendanceCorrection.request({ employee, payload: correctionPayload(), actor: ACTOR }),
    (error) => error.statusCode === 409 && /already pending/.test(error.message),
  )
})

test('a correction must carry a meaningful reason and something to change', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)

  await assert.rejects(
    harness.attendanceCorrection.request({
      employee,
      payload: correctionPayload({ reason: 'fixed' }),
      actor: ACTOR,
    }),
    (error) => error.statusCode === 400,
  )

  await assert.rejects(
    harness.attendanceCorrection.request({
      employee,
      payload: {
        workDate: TODAY,
        requestedClockIn: null,
        reason: 'No change is being requested but the text is long enough',
      },
      actor: ACTOR,
    }),
    (error) => error.statusCode === 400,
  )
})

test('an absent status cannot be requested through a correction', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)

  await assert.rejects(
    harness.attendanceCorrection.request({
      employee,
      payload: correctionPayload({ requestedStatus: 'ABSENT' }),
      actor: ACTOR,
    }),
    (error) => error.statusCode === 400,
  )
})

test('an employee sees only their own corrections', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)
  await harness.attendanceCorrection.request({ employee, payload: correctionPayload(), actor: ACTOR })

  const mine = await harness.attendanceCorrection.listMine({ employee })
  assert.equal(mine.data.length, 1)

  const other = await harness.selfEmployee(USER.other)
  const theirs = await harness.attendanceCorrection.listMine({ employee: other })
  assert.equal(theirs.data.length, 0)
})

test('an employee can cancel their own pending request, but not a decided one', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)

  const first = await harness.attendanceCorrection.request({
    employee,
    payload: correctionPayload(),
    actor: ACTOR,
  })
  const cancelled = await harness.attendanceCorrection.cancel({
    employee,
    id: first.correction.id,
    actor: ACTOR,
  })
  assert.equal(cancelled.correction.status, 'CANCELLED')
  assert.equal(cancelled.correction.appliedAt, null)
  assert.equal(cancelled.correction.reviewedAt, null)

  await assert.rejects(
    harness.attendanceCorrection.cancel({ employee, id: first.correction.id, actor: ACTOR }),
    (error) => error.statusCode === 409,
  )

  // Another employee cannot cancel it either — and is told only that it does not exist.
  const other = await harness.selfEmployee(USER.other)
  const second = await harness.attendanceCorrection.request({
    employee,
    payload: correctionPayload({ reason: 'Second request with a different justification' }),
    actor: ACTOR,
  })
  await assert.rejects(
    harness.attendanceCorrection.cancel({ employee: other, id: second.correction.id, actor: { userId: USER.other } }),
    (error) => error.statusCode === 404,
  )
})

test('a requester cannot cancel a correction somebody else raised', async () => {
  const harness = harnessWithAdmin()
  const { employee, record } = await completedDay(harness)

  // A direct edit by the administrator creates an already-applied correction for this record.
  const direct = await harness.attendanceCorrection.directEdit(
    record.id,
    { status: 'LATE', reason: 'Supervisor confirmed the late arrival in person' },
    ADMIN,
  )

  await assert.rejects(
    harness.attendanceCorrection.cancel({ employee, id: direct.correction.id, actor: ACTOR }),
    (error) => error.statusCode === 403,
  )
})

test('approval applies the change and marks the correction applied, atomically', async () => {
  const harness = harnessWithAdmin()
  const { employee, record } = await completedDay(harness)
  harness.setNow(new Date('2026-12-21T18:00:00.000Z'))

  const { correction } = await harness.attendanceCorrection.request({
    employee,
    payload: correctionPayload(),
    actor: ACTOR,
  })

  const result = await harness.attendanceCorrection.review(correction.id, {
    decision: 'approve',
    payload: { reviewComment: 'Confirmed with the release log' },
    actor: ADMIN,
  })

  assert.equal(result.correction.status, 'APPROVED')
  assert.equal(result.correction.reviewedByUserId, USER.admin)
  assert.notEqual(result.correction.reviewedAt, null)
  assert.notEqual(result.correction.appliedAt, null)
  assert.equal(result.correction.reviewComment, 'Confirmed with the release log')

  assert.equal(result.record.lastClockOutAt.toISOString(), '2026-12-21T17:30:00.000Z')
  assert.equal(result.record.earlyDepartureMinutes, 0)
  assert.equal(result.record.isCorrected, true)

  const stored = storedRecord(harness.db, EMPLOYEE.a1, TODAY)
  assert.equal(stored.firstClockInAt.toISOString(), IN_AT.toISOString())
  assert.equal(stored.lastClockOutAt.toISOString(), '2026-12-21T17:30:00.000Z')
  assert.equal(stored.id, record.id)

  // CREATE and UPDATE came from the punch flow; the approval appends the third.
  const recordAudits = harness.db.$store.auditLog.filter((row) => row.entityId === record.id)
  assert.deepEqual(recordAudits.map((row) => row.action), ['CREATE', 'UPDATE', 'UPDATE'])

  const correctionAudits = harness.db.$store.auditLog.filter((row) => row.entityId === correction.id)
  assert.deepEqual(correctionAudits.map((row) => row.action), ['CREATE', 'APPROVE'])
})

test('a request cannot be approved by the person who raised it', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)
  const { correction } = await harness.attendanceCorrection.request({
    employee,
    payload: correctionPayload(),
    actor: ACTOR,
  })

  await assert.rejects(
    harness.attendanceCorrection.review(correction.id, { decision: 'approve', actor: ACTOR }),
    (error) => error.statusCode === 403,
  )

  const stored = harness.db.$store.attendanceCorrection.find((row) => row.id === correction.id)
  assert.equal(stored.status, 'PENDING')
})

test('an administrator cannot review a correction about their own record', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)

  const { correction } = await harness.attendanceCorrection.request({
    employee,
    payload: correctionPayload(),
    actor: ACTOR,
  })

  // Point the employee at the administrator's account, as a self-linked admin would be.
  const storedEmployee = harness.db.$store.employee.find((row) => row.id === employee.id)
  storedEmployee.userId = USER.admin

  await assert.rejects(
    harness.attendanceCorrection.review(correction.id, { decision: 'approve', actor: ADMIN }),
    (error) => error.statusCode === 403,
  )
})

test('a decided correction cannot be decided again', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)
  const { correction } = await harness.attendanceCorrection.request({
    employee,
    payload: correctionPayload(),
    actor: ACTOR,
  })

  await harness.attendanceCorrection.review(correction.id, { decision: 'approve', actor: ADMIN })

  await assert.rejects(
    harness.attendanceCorrection.review(correction.id, { decision: 'reject', actor: ADMIN }),
    (error) => error.statusCode === 409,
  )
})

test('rejection records the decision without touching the record', async () => {
  const harness = harnessWithAdmin()
  const { employee, record } = await completedDay(harness)

  const { correction } = await harness.attendanceCorrection.request({
    employee,
    payload: correctionPayload(),
    actor: ACTOR,
  })

  const before = { ...storedRecord(harness.db, EMPLOYEE.a1, TODAY) }

  const result = await harness.attendanceCorrection.review(correction.id, {
    decision: 'reject',
    payload: { reviewComment: 'The register shows you left at 17:00' },
    actor: ADMIN,
  })

  assert.equal(result.correction.status, 'REJECTED')
  assert.equal(result.correction.appliedAt, null)
  assert.notEqual(result.correction.reviewedAt, null)

  const after = storedRecord(harness.db, EMPLOYEE.a1, TODAY)
  assert.equal(after.lastClockOutAt.toISOString(), before.lastClockOutAt.toISOString())
  assert.equal(after.id, record.id)
})

test('a direct administrative edit applies immediately and records itself', async () => {
  const harness = harnessWithAdmin()
  const { record } = await completedDay(harness)

  const { correction, record: updated } = await harness.attendanceCorrection.directEdit(
    record.id,
    {
      firstClockInAt: '2026-12-21T09:00:00.000Z',
      lastClockOutAt: '2026-12-21T17:30:00.000Z',
      reason: 'Register confirmed the full day; correcting an earlier keying error',
    },
    ADMIN,
  )

  assert.equal(correction.status, 'APPROVED')
  assert.equal(correction.requestedByUserId, USER.admin)
  assert.equal(correction.reviewedByUserId, USER.admin)
  assert.notEqual(correction.reviewedAt, null)
  assert.notEqual(correction.appliedAt, null)

  assert.equal(updated.lastClockOutAt.toISOString(), '2026-12-21T17:30:00.000Z')
  assert.equal(updated.isCorrected, true)
})

test('an administrator cannot edit their own attendance record', async () => {
  const harness = harnessWithAdmin()
  const { record, employee } = await completedDay(harness)

  const storedEmployee = harness.db.$store.employee.find((row) => row.id === employee.id)
  storedEmployee.userId = USER.admin

  await assert.rejects(
    harness.attendanceCorrection.directEdit(
      record.id,
      { status: 'LATE', reason: 'Trying to edit my own record' },
      ADMIN,
    ),
    (error) => error.statusCode === 403,
  )
})

test('a direct edit that contradicts the punches is refused by the derivation rules', async () => {
  const harness = harnessWithAdmin()
  const { record } = await completedDay(harness)

  // MISSING_PUNCH is a legal correction status, but this record has two punches.
  await assert.rejects(
    harness.attendanceCorrection.directEdit(
      record.id,
      { status: 'MISSING_PUNCH', reason: 'Two punches cannot be a missing-punch day' },
      ADMIN,
    ),
    (error) => error.statusCode === 409,
  )

  // ABSENT is not a correction at all: absence is finalized, not asserted.
  await assert.rejects(
    harness.attendanceCorrection.directEdit(
      record.id,
      { status: 'ABSENT', reason: 'Marking a worked day as absent is not a correction' },
      ADMIN,
    ),
    (error) => error.statusCode === 400,
  )
})

test('the review queue is limited to the reviewer scope', async () => {
  const harness = createAttendanceHarness({
    assignments: [
      attendanceAssignment({ userId: USER.subject, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' }),
      attendanceAssignment({ userId: USER.admin, roleCode: 'HR_ADMIN', scopeType: 'BRANCH', branchId: BRANCH.a }),
    ],
  })

  const subject = await harness.selfEmployee(USER.subject)
  harness.setNow(IN_AT)
  await harness.attendance.checkIn({ employee: subject, actor: ACTOR })
  harness.setNow(OUT_AT)
  await harness.attendance.checkOut({ employee: subject, actor: ACTOR })
  const { correction } = await harness.attendanceCorrection.request({
    employee: subject,
    payload: correctionPayload(),
    actor: ACTOR,
  })

  const queue = await harness.attendanceCorrection.queue({}, { userId: USER.admin })
  assert.equal(queue.data.length, 1)
  assert.equal(queue.data[0].employee.id, EMPLOYEE.a1)

  // A correction about a branch-B employee is outside the branch-A reviewer's reach.
  const branchB = harness.db.$store.employee.find((row) => row.id === EMPLOYEE.b1)
  const branchBRecord = await harness.db.attendanceRecord.create({
    data: {
      employeeId: branchB.id,
      workDate: new Date(`${TODAY}T00:00:00.000Z`),
      status: 'MISSING_PUNCH',
      source: 'WEB',
      firstClockInAt: IN_AT,
      workedMinutes: 0,
      breakMinutes: 0,
      lateMinutes: 0,
      earlyDepartureMinutes: 0,
    },
  })

  const branchBCorrection = await harness.db.attendanceCorrection.create({
    data: {
      attendanceRecordId: branchBRecord.id,
      requestedByUserId: USER.other,
      requestedClockOut: OUT_AT,
      reason: 'Forgot to check out after the branch-B shift',
      status: 'PENDING',
    },
  })

  const scopedQueue = await harness.attendanceCorrection.queue({}, { userId: USER.admin })
  assert.deepEqual(scopedQueue.data.map((row) => row.id), [correction.id])

  await assert.rejects(
    harness.attendanceCorrection.review(branchBCorrection.id, {
      decision: 'approve',
      actor: ADMIN,
    }),
    (error) => error.statusCode === 403,
  )
})

test('a review locks the employee row before it decides', async () => {
  const harness = harnessWithAdmin()
  const { employee } = await completedDay(harness)
  const { correction } = await harness.attendanceCorrection.request({
    employee,
    payload: correctionPayload(),
    actor: ACTOR,
  })

  await harness.attendanceCorrection.review(correction.id, { decision: 'approve', actor: ADMIN })

  // The fake cannot interleave two transactions, so what is testable here is that the review takes
  // the row lock that makes concurrent decisions serialise on PostgreSQL. The single-decision
  // invariant is covered by the "decided correction cannot be decided again" test.
  assert.ok(
    harness.db.rawQueries.some((entry) => entry.statement === 'employee FOR UPDATE'),
  )
})

test('a correction request over HTTP uses the session employee (HTTP)', async () => {
  const harness = harnessWithAdmin()
  await completedDay(harness)

  await withServer(attendanceApp(harness), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance/me/corrections`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: TEST_SESSION_COOKIE },
      body: JSON.stringify(correctionPayload()),
    })

    assert.equal(response.status, 201)
    const body = await response.json()
    assert.equal(body.data.correction.requestedByUserId, USER.subject)
    assert.equal(
      body.data.correction.attendanceRecordId,
      storedRecord(harness.db, EMPLOYEE.a1, TODAY).id,
    )
  })

  // Naming another employee, or the requester, is not a writable field: the request is refused
  // rather than silently rewritten.
  await withServer(attendanceApp(harness), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/attendance/me/corrections`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: TEST_SESSION_COOKIE },
      body: JSON.stringify({
        ...correctionPayload({ reason: 'A second request with a different justification' }),
        employeeId: EMPLOYEE.b1,
        requestedByUserId: USER.admin,
      }),
    })

    assert.equal(response.status, 400)
  })
})
