import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createApp } from '../src/app.js'
import { resolveSelfEmployee } from '../src/authorization/employeeSelf.js'
import {
  assertSelfServiceWriteAllowed,
  selfServiceWriteBarrier,
} from '../src/authorization/selfServiceWrite.js'
import {
  EMPLOYMENT_BARRIER,
  assertPunchAllowed,
  employmentBarrier,
} from '../src/attendance/employmentState.js'
import { createAuthorizationGuards } from '../src/middleware/authorize.js'
import { createApprovalEngine } from '../src/services/approvalEngine.service.js'
import { createAuditService } from '../src/services/audit.service.js'
import { createAuthorizationService } from '../src/services/authorization.service.js'
import { createLeaveAccrualService } from '../src/services/leaveAccrual.service.js'
import { createLeaveAttendanceService } from '../src/services/leaveAttendance.service.js'
import { createLeaveLedgerService } from '../src/services/leaveLedger.service.js'
import { createLeaveReportService } from '../src/services/leaveReport.service.js'
import { createLeaveService } from '../src/services/leave.service.js'
import {
  EMPLOYEE,
  EMPLOYMENT_STATUS,
  NOW,
  TERMINAL_STATUS,
  USER,
  attendanceApp,
  auditRowsOf,
  createAttendanceHarness,
  storedRecord,
} from './support/attendanceHarness.js'
import { createFakeDb } from './support/fakeDb.js'
import {
  APPROVER,
  LEAVE_EMPLOYEE,
  LEAVE_TYPE,
  dateValue,
  leaveEmployeeRow,
  leaveSeed,
} from './support/leaveFixtures.js'
import { TEST_SESSION_COOKIE, stubAuthService, withServer } from './support/http.js'
import { uuidFor } from './support/authorizationFixtures.js'

/**
 * ESS-02.1: a terminated employee keeps read access and loses every self-service write (D2).
 *
 * These tests drive the API, because the restriction is a property of the route: the services are
 * shared with the administrative callers who are still allowed to act on a terminated employee's
 * record. Both modules are exercised with their real services over the in-memory fake — nothing
 * here is a PostgreSQL integration test.
 */

const API = '/api/v1'
const TODAY = '2026-12-21'
const HR_USER = { userId: APPROVER.hr }
const HR_ACTOR = { userId: APPROVER.hr, ipAddress: null, userAgent: null }

const ACTIVE_STATUS = { id: EMPLOYMENT_STATUS.active, isTerminal: false }
const TERMINAL = { id: TERMINAL_STATUS, isTerminal: true }
const MISSING_STATUS = uuidFor('employment-status:missing')

/** Every self-service write route that must be behind the write guard, and nothing else. */
const SELF_SERVICE_WRITE_ROUTES = [
  '/me/check-in',
  '/me/check-out',
  '/me/corrections',
  '/me/corrections/:id/cancel',
  '/me/requests',
  '/me/requests/:id',
  '/me/requests/:id/submit',
  '/me/requests/:id/withdraw',
]

/**
 * `POST /me/requests/preview` is a POST that changes nothing: it prices a request the employee is
 * considering. It is a read, so it keeps the plain guard and stays available after termination.
 */
const READ_ONLY_POSTS = ['/me/requests/preview']

function employee(overrides = {}) {
  return { id: EMPLOYEE.a1, ...overrides }
}

function selfEmployeeRow(overrides = {}) {
  return leaveEmployeeRow({ ...overrides })
}

/** The attendance app: real routes, real guards, real attendance services, stubbed session. */
function attendanceHarness({ employees = [employee()], now = NOW, extra = {} } = {}) {
  const harness = createAttendanceHarness({ employees, now, extra })

  return { harness, app: attendanceApp(harness) }
}

/**
 * The leave app. Sessions are stubbed (the session layer has its own tests) but the guards, the
 * authorization service and the leave service are the real ones over the fake database.
 */
function leaveHarness({ employees = [selfEmployeeRow()], extra = {} } = {}) {
  const db = createFakeDb({
    seed: {
      ...leaveSeed({
        employee: employees,
        employmentStatus: [
          { id: ACTIVE_STATUS.id, code: 'ACTIVE', name: 'Active', statusCategory: 'ACTIVE', ...ACTIVE_STATUS },
          { id: TERMINAL.id, code: 'TERMINATED', name: 'Terminated', statusCategory: 'TERMINAL', ...TERMINAL },
        ],
      }),
      ...extra,
    },
  })

  const ledger = createLeaveLedgerService({ getDb: () => db })
  const auditService = createAuditService({ getDb: () => db })
  const approvals = createApprovalEngine({ getDb: () => db, auditService })
  const attendance = createLeaveAttendanceService({ getDb: () => db, auditService })
  const accrual = createLeaveAccrualService({ getDb: () => db, ledger, auditService, today: () => TODAY })
  const reports = createLeaveReportService({ getDb: () => db, ledger })
  const leave = createLeaveService({
    getDb: () => db,
    ledger,
    accrual,
    approvals,
    attendance,
    auditService,
    now: () => new Date(`${TODAY}T09:00:00.000Z`),
    today: () => TODAY,
    fallbackWeeklyOffDays: [],
    retrospectiveWindowDays: 7,
  })

  return { db, ledger, accrual, reports, leave }
}

function appFor({ db, services, userId = USER.subject, now = NOW }) {
  const authz = createAuthorizationService({ getDb: () => db, now: () => now })
  const guards = createAuthorizationGuards({
    authorization: authz,
    resolveSelf: (input) => resolveSelfEmployee({ db, ...input }),
    assertSelfWrite: ({ employeeId }) => assertSelfServiceWriteAllowed({ db, employeeId, now }),
    logger: { warn() {} },
  })

  return createApp({
    guards,
    services: {
      auth: stubAuthService({
        principal: {
          id: userId,
          email: 'tester@example.com',
          username: 'tester',
          accountType: 'EMPLOYEE',
          mustChangePassword: false,
          lastLoginAt: null,
        },
      }),
      authorization: authz,
      ...services,
    },
  })
}

function leaveApp(harness, options = {}) {
  return appFor({
    db: harness.db,
    services: { leave: harness.leave, leaveAccrual: harness.accrual, leaveReport: harness.reports },
    ...options,
  })
}

async function request(baseUrl, path, { method = 'GET', body = null, cookie = TEST_SESSION_COOKIE } = {}) {
  const response = await fetch(`${baseUrl}${API}${path}`, {
    method,
    headers: {
      cookie,
      ...(body === null ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === null ? {} : { body: JSON.stringify(body) }),
  })

  return { status: response.status, body: await response.json() }
}

/** Terminate an employee between two requests, the way a lifecycle decision would. */
function terminateNow(db, employeeId = LEAVE_EMPLOYEE.standard, endedOn = TODAY) {
  const row = db.$store.employee.find((candidate) => candidate.id === employeeId)
  assert.ok(row, 'the employee row exists')
  row.terminationDate = dateValue(endedOn)
}

// ---------------------------------------------------------------------------------------------
// The rule itself
// ---------------------------------------------------------------------------------------------

test('the write barrier is the attendance rule plus a fail-closed status check', () => {
  const active = { employee: { isActive: true, terminationDate: null }, status: ACTIVE_STATUS }
  assert.equal(selfServiceWriteBarrier(active, NOW), null)
  assert.equal(employmentBarrier(active, NOW), null)

  assert.deepEqual(selfServiceWriteBarrier({ ...active, employee: { ...active.employee, isActive: false } }, NOW), {
    code: EMPLOYMENT_BARRIER.INACTIVE,
  })

  assert.deepEqual(selfServiceWriteBarrier({ ...active, status: TERMINAL }, NOW), {
    code: EMPLOYMENT_BARRIER.TERMINAL_STATUS,
  })

  assert.deepEqual(
    selfServiceWriteBarrier(
      { ...active, employee: { ...active.employee, terminationDate: dateValue(TODAY) } },
      NOW,
    ),
    { code: EMPLOYMENT_BARRIER.TERMINATION_DATE_REACHED, endedOn: TODAY },
  )

  // The day before the termination date still allows a write.
  const before = new Date('2026-12-20T09:00:00.000Z')
  assert.equal(
    selfServiceWriteBarrier(
      { ...active, employee: { ...active.employee, terminationDate: dateValue(TODAY) } },
      before,
    ),
    null,
  )

  // Fail closed: no status row means no way to establish that employment is live.
  assert.deepEqual(selfServiceWriteBarrier({ ...active, status: null }, NOW), { code: 'UNRESOLVED_STATUS' })
  assert.deepEqual(selfServiceWriteBarrier({ ...active, status: undefined }, NOW), { code: 'UNRESOLVED_STATUS' })
})

test('the punch refusal keeps the messages attendance already published', () => {
  const state = (overrides) => ({ employee: { isActive: true, terminationDate: null }, status: ACTIVE_STATUS, ...overrides })

  assert.throws(
    () => assertPunchAllowed(state({ employee: { isActive: false, terminationDate: null } }), NOW),
    (error) => error.statusCode === 409 && /inactive employment record/.test(error.message),
  )
  assert.throws(
    () => assertPunchAllowed(state({ status: TERMINAL }), NOW),
    (error) => error.statusCode === 409 && /terminal employment status/.test(error.message),
  )
  assert.throws(
    () => assertPunchAllowed(state({ employee: { isActive: true, terminationDate: dateValue(TODAY) } }), NOW),
    (error) => error.statusCode === 409 && /on or after the termination date/.test(error.message),
  )
  assert.equal(assertPunchAllowed(state({ status: null }), NOW), undefined)
})

test('the helper refuses by id and reports a missing record as not found', async () => {
  const { db } = attendanceHarness().harness

  await assert.rejects(
    assertSelfServiceWriteAllowed({ db, employeeId: uuidFor('employee:missing'), now: NOW }),
    (error) => error.statusCode === 404,
  )
})

// ---------------------------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------------------------

test('an active employee can check in and check out', async () => {
  const { harness, app } = attendanceHarness()

  await withServer(app, async (baseUrl) => {
    const checkIn = await request(baseUrl, '/attendance/me/check-in', { method: 'POST' })
    assert.equal(checkIn.status, 201)

    harness.setNow(new Date(NOW.getTime() + 9 * 60 * 60 * 1000))

    const checkOut = await request(baseUrl, '/attendance/me/check-out', { method: 'POST' })
    assert.equal(checkOut.status, 200)

    assert.ok(storedRecord(harness.db, EMPLOYEE.a1, TODAY), 'the punch was stored')
  })
})

test('a terminated employee keeps read access to their own attendance', async () => {
  const { app } = attendanceHarness({ employees: [employee({ terminationDate: dateValue(TODAY) })] })

  await withServer(app, async (baseUrl) => {
    assert.equal((await request(baseUrl, '/attendance/me')).status, 200)
    assert.equal((await request(baseUrl, '/attendance/me/corrections')).status, 200)
  })
})

test('a terminated employee cannot check in, and nothing is recorded', async () => {
  const { harness, app } = attendanceHarness({ employees: [employee({ terminationDate: dateValue(TODAY) })] })

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, '/attendance/me/check-in', { method: 'POST' })

    assert.equal(response.status, 409)
    assert.match(response.body.message, new RegExp(`employment ended on ${TODAY}`))
    assert.equal(storedRecord(harness.db, EMPLOYEE.a1, TODAY), undefined)
    assert.deepEqual(auditRowsOf(harness.db, EMPLOYEE.a1), [])
  })
})

test('a terminated employee cannot check out of a punch they opened before the termination', async () => {
  const { harness, app } = attendanceHarness()

  await withServer(app, async (baseUrl) => {
    assert.equal((await request(baseUrl, '/attendance/me/check-in', { method: 'POST' })).status, 201)

    terminateNow(harness.db, EMPLOYEE.a1)

    const response = await request(baseUrl, '/attendance/me/check-out', { method: 'POST' })
    assert.equal(response.status, 409)
    assert.match(response.body.message, /employment ended on/)

    const record = storedRecord(harness.db, EMPLOYEE.a1, TODAY)
    assert.equal(record.lastClockOutAt, null, 'the punch is still open')
  })
})

test('a terminal employment status blocks check-in and correction requests', async () => {
  const { app } = attendanceHarness({ employees: [employee({ employmentStatusId: TERMINAL_STATUS })] })

  await withServer(app, async (baseUrl) => {
    const checkIn = await request(baseUrl, '/attendance/me/check-in', { method: 'POST' })
    assert.equal(checkIn.status, 409)
    assert.match(checkIn.body.message, /employment status is terminal/)

    const correction = await request(baseUrl, '/attendance/me/corrections', {
      method: 'POST',
      body: { workDate: TODAY, reason: 'forgot to punch out yesterday' },
    })
    assert.equal(correction.status, 409)
    assert.match(correction.body.message, /employment status is terminal/)
  })
})

test('an inactive employment record blocks check-in', async () => {
  const { app } = attendanceHarness({ employees: [employee({ isActive: false })] })

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, '/attendance/me/check-in', { method: 'POST' })

    assert.equal(response.status, 409)
    assert.match(response.body.message, /employment record is inactive/)
  })
})

test('an employment status that cannot be read blocks every write', async () => {
  const { app } = attendanceHarness({ employees: [employee({ employmentStatusId: MISSING_STATUS })] })

  await withServer(app, async (baseUrl) => {
    const checkIn = await request(baseUrl, '/attendance/me/check-in', { method: 'POST' })
    assert.equal(checkIn.status, 409)
    assert.match(checkIn.body.message, /employment state could not be resolved/)

    // The read still works: it never asks the question.
    assert.equal((await request(baseUrl, '/attendance/me')).status, 200)
  })
})

test('a terminated employee can neither request nor cancel a correction', async () => {
  const { harness, app } = attendanceHarness()

  await withServer(app, async (baseUrl) => {
    assert.equal((await request(baseUrl, '/attendance/me/check-in', { method: 'POST' })).status, 201)

    const requested = await request(baseUrl, '/attendance/me/corrections', {
      method: 'POST',
      body: {
        workDate: TODAY,
        requestedClockOut: `${TODAY}T18:00:00.000Z`,
        reason: 'forgot to punch out yesterday',
      },
    })
    assert.equal(requested.status, 201, 'the active employee can request a correction')
    const correctionId = requested.body.data.correction.id

    terminateNow(harness.db, EMPLOYEE.a1)

    const cancel = await request(baseUrl, `/attendance/me/corrections/${correctionId}/cancel`, { method: 'POST' })
    assert.equal(cancel.status, 409)
    assert.match(cancel.body.message, /employment ended on/)

    const second = await request(baseUrl, '/attendance/me/corrections', {
      method: 'POST',
      body: { workDate: TODAY, reason: 'one more correction attempt' },
    })
    assert.equal(second.status, 409)
  })
})

test('an account with no employee record is refused every self-service write', async () => {
  const { app } = attendanceHarness({ employees: [employee({ userId: null })] })

  await withServer(app, async (baseUrl) => {
    const checkIn = await request(baseUrl, '/attendance/me/check-in', { method: 'POST' })
    assert.equal(checkIn.status, 403)

    const correction = await request(baseUrl, '/attendance/me/corrections', {
      method: 'POST',
      body: { workDate: TODAY, reason: 'no employee record behind this account' },
    })
    assert.equal(correction.status, 403)
  })
})

test('an ambiguous employee link is refused every self-service write', async () => {
  const { app } = attendanceHarness({
    employees: [
      employee(),
      employee({ id: uuidFor('employee:duplicate'), employeeNumber: 'EMP-0009', userId: USER.subject }),
    ],
  })

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, '/attendance/me/check-in', { method: 'POST' })
    assert.equal(response.status, 403)
  })
})

// ---------------------------------------------------------------------------------------------
// Leave
// ---------------------------------------------------------------------------------------------

async function grantBalance(harness, days = 21) {
  await harness.accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days,
    note: 'opening balance for the test',
  })
}

const DRAFT_RANGE = { leaveTypeId: LEAVE_TYPE.annual, startDate: '2026-12-21', endDate: '2026-12-22' }

test('an active employee can create, edit, submit and withdraw their own request', async () => {
  const harness = leaveHarness()
  await grantBalance(harness)

  await withServer(leaveApp(harness), async (baseUrl) => {
    const created = await request(baseUrl, '/leave/me/requests', {
      method: 'POST',
      body: { ...DRAFT_RANGE, reason: 'family visit' },
    })
    assert.equal(created.status, 201)
    const id = created.body.data.application.id

    const edited = await request(baseUrl, `/leave/me/requests/${id}`, {
      method: 'PATCH',
      body: { reason: 'family visit, amended' },
    })
    assert.equal(edited.status, 200)

    const submitted = await request(baseUrl, `/leave/me/requests/${id}/submit`, { method: 'POST' })
    assert.equal(submitted.status, 200)

    const withdrawn = await request(baseUrl, `/leave/me/requests/${id}/withdraw`, {
      method: 'POST',
      body: { reason: 'plans changed' },
    })
    assert.equal(withdrawn.status, 200)
    assert.equal(withdrawn.body.data.status, 'WITHDRAWN')
  })
})

test('a terminated employee cannot create a leave request, even for dates before the termination', async () => {
  const harness = leaveHarness({ employees: [selfEmployeeRow({ terminationDate: dateValue(TODAY) })] })
  await grantBalance(harness)

  await withServer(leaveApp(harness), async (baseUrl) => {
    // These dates are inside the employment window, so the service's own check would allow them:
    // only the self-service guard refuses this write.
    const response = await request(baseUrl, '/leave/me/requests', {
      method: 'POST',
      body: { ...DRAFT_RANGE, startDate: '2026-12-14', endDate: '2026-12-15', reason: 'backdated request' },
    })

    assert.equal(response.status, 409)
    assert.match(response.body.message, /employment ended on/)

    const stored = await harness.db.leaveApplication.findMany({ where: { employeeId: LEAVE_EMPLOYEE.standard } })
    assert.deepEqual(stored, [], 'no application was created')
  })
})

test('a terminated employee cannot edit, submit or withdraw their own request', async () => {
  const harness = leaveHarness()
  await grantBalance(harness)

  await withServer(leaveApp(harness), async (baseUrl) => {
    const created = await request(baseUrl, '/leave/me/requests', {
      method: 'POST',
      body: { ...DRAFT_RANGE, reason: 'family visit' },
    })
    assert.equal(created.status, 201)
    const id = created.body.data.application.id

    terminateNow(harness.db)

    const edited = await request(baseUrl, `/leave/me/requests/${id}`, {
      method: 'PATCH',
      body: { reason: 'edited after termination' },
    })
    assert.equal(edited.status, 409)

    const submitted = await request(baseUrl, `/leave/me/requests/${id}/submit`, { method: 'POST' })
    assert.equal(submitted.status, 409)

    const withdrawn = await request(baseUrl, `/leave/me/requests/${id}/withdraw`, {
      method: 'POST',
      body: { reason: 'withdraw after termination' },
    })
    assert.equal(withdrawn.status, 409)
    assert.match(withdrawn.body.message, /employment ended on/)

    const row = await harness.db.leaveApplication.findFirst({ where: { id } })
    assert.equal(row.status, 'DRAFT', 'the request is untouched')
  })
})

test('a terminated employee keeps read access to balances, requests and the preview', async () => {
  const harness = leaveHarness()
  await grantBalance(harness)

  await withServer(leaveApp(harness), async (baseUrl) => {
    const created = await request(baseUrl, '/leave/me/requests', {
      method: 'POST',
      body: { ...DRAFT_RANGE, reason: 'family visit' },
    })
    const id = created.body.data.application.id

    terminateNow(harness.db)

    assert.equal((await request(baseUrl, '/leave/me/requests')).status, 200)
    assert.equal((await request(baseUrl, '/leave/me/balances')).status, 200)
    assert.equal((await request(baseUrl, `/leave/me/requests/${id}`)).status, 200)

    const preview = await request(baseUrl, '/leave/me/requests/preview', {
      method: 'POST',
      body: { leaveTypeId: LEAVE_TYPE.annual, startDate: '2026-12-14', endDate: '2026-12-15' },
    })
    assert.equal(preview.status, 200, 'pricing a request is a read')
  })
})

test('a leave write is refused when the employment status cannot be read', async () => {
  const harness = leaveHarness({ employees: [selfEmployeeRow({ employmentStatusId: MISSING_STATUS })] })
  await grantBalance(harness)

  await withServer(leaveApp(harness), async (baseUrl) => {
    const response = await request(baseUrl, '/leave/me/requests', {
      method: 'POST',
      body: { ...DRAFT_RANGE, reason: 'no readable employment state' },
    })

    assert.equal(response.status, 409)
    assert.match(response.body.message, /employment state could not be resolved/)
  })
})

// ---------------------------------------------------------------------------------------------
// What must keep working
// ---------------------------------------------------------------------------------------------

test('an administrator can still cancel a terminated employee request', async () => {
  const harness = leaveHarness()
  await grantBalance(harness)

  await withServer(leaveApp(harness), async (baseUrl) => {
    const created = await request(baseUrl, '/leave/me/requests', {
      method: 'POST',
      body: { ...DRAFT_RANGE, reason: 'family visit' },
    })
    const id = created.body.data.application.id
    assert.equal((await request(baseUrl, `/leave/me/requests/${id}/submit`, { method: 'POST' })).status, 200)

    terminateNow(harness.db)
  })

  await withServer(leaveApp(harness, { userId: APPROVER.hr }), async (baseUrl) => {
    const applications = await harness.db.leaveApplication.findMany({ where: { employeeId: LEAVE_EMPLOYEE.standard } })
    const id = applications[0].id

    const cancelled = await request(baseUrl, `/leave/requests/${id}/cancel`, {
      method: 'POST',
      body: { reason: 'employment ended' },
    })

    assert.equal(cancelled.status, 200, 'the administrative route is untouched by D2')
    assert.equal(cancelled.body.data.status, 'CANCELLED')
  })
})

test('a terminated employee cannot use the administrative cancel route instead', async () => {
  const harness = leaveHarness()
  await grantBalance(harness)

  await withServer(leaveApp(harness), async (baseUrl) => {
    const created = await request(baseUrl, '/leave/me/requests', {
      method: 'POST',
      body: { ...DRAFT_RANGE, reason: 'family visit' },
    })
    const id = created.body.data.application.id

    terminateNow(harness.db)

    const cancelled = await request(baseUrl, `/leave/requests/${id}/cancel`, {
      method: 'POST',
      body: { reason: 'trying the administrator path' },
    })

    assert.equal(cancelled.status, 403, 'no leave.update grant, so the permission guard refuses')
  })
})

test('a refused self-service write writes no audit row', async () => {
  const harness = leaveHarness({ employees: [selfEmployeeRow({ terminationDate: dateValue(TODAY) })] })
  await grantBalance(harness)

  await withServer(leaveApp(harness), async (baseUrl) => {
    assert.equal(
      (await request(baseUrl, '/leave/me/requests', {
        method: 'POST',
        body: { ...DRAFT_RANGE, reason: 'refused write' },
      })).status,
      409,
    )
  })

  const applicationAudit = harness.db.$store.auditLog.filter((row) => row.entityType === 'leave_application')
  assert.deepEqual(applicationAudit, [], 'the refused write audited nothing')
})

// ---------------------------------------------------------------------------------------------
// The route inventory
// ---------------------------------------------------------------------------------------------

test('every self-service write route is behind the write guard', () => {
  const guarded = []

  for (const file of ['attendance.routes.js', 'leave.routes.js', 'ess.routes.js']) {
    const source = readFileSync(new URL(`../src/routes/${file}`, import.meta.url), 'utf8')

    for (const line of source.split('\n')) {
      const match = line.match(/router\.(post|patch|put|delete)\('(\/me[^']*)'/)
      if (match === null) continue

      const [, method, path] = match
      if (READ_ONLY_POSTS.includes(path)) continue

      assert.match(line, /selfWrite/, `${method.toUpperCase()} ${path} must use the write guard`)
      guarded.push(path)
    }
  }

  // A new self-service write route has to be added here on purpose, so it cannot be forgotten.
  assert.deepEqual(guarded.sort(), [...SELF_SERVICE_WRITE_ROUTES].sort())
})

/**
 * The ESS sub-routers register their own paths, so the scan above cannot see them. They are checked
 * here by name: a write to the employee's own record keeps the write guard, and the inventory lists
 * exactly the routes that exist.
 */
test('the ESS sub-routers keep their writes behind the write guard', () => {
  const ESS_WRITE_ROUTES = [
    { file: 'essProfileChange.routes.js', line: "router.post('/', selfWrite, controller.submit)" },
    { file: 'essDocumentUpload.routes.js', line: "router.post('/', selfWrite," },
    { file: 'essLeaveCancellation.routes.js', line: "router.post('/', selfWrite, controller.submit)" },
    { file: 'essLeaveCancellation.routes.js', line: "router.post('/:id/withdraw', selfWrite, controller.withdraw)" },
  ]

  for (const entry of ESS_WRITE_ROUTES) {
    const source = readFileSync(new URL(`../src/routes/${entry.file}`, import.meta.url), 'utf8')

    // Only the employee router is scanned: the review queue in the same file is an administrative
    // surface with its own grant, which is the correct guard there and a different rule.
    const employeeRouter = source
      .split('export function createProfileChangeReviewRoutes')[0]
      .split('export function createLeaveCancellationReviewRoutes')[0]
    const writes = employeeRouter.split('\n').filter((line) => /router\.(post|patch|put|delete)\('/.test(line))

    assert.ok(
      writes.some((line) => line.includes(entry.line)),
      `${entry.file} must register ${entry.line}`,
    )

    for (const line of writes) {
      assert.match(line, /selfWrite/, `${entry.file}: ${line.trim()} must use the write guard`)
    }
  }

  const review = readFileSync(new URL('../src/routes/essProfileChange.routes.js', import.meta.url), 'utf8')
  assert.match(review, /requirePermission\('employee\.update'/, 'the review queue proves employee.update')

  // ESS-09: cancelling an approved leave is `leave.update` — the grant the direct cancellation
  // needs — so a reviewer of a cancellation can always carry the decision out.
  const cancellationReview = readFileSync(
    new URL('../src/routes/essLeaveCancellation.routes.js', import.meta.url),
    'utf8',
  )
  assert.match(cancellationReview, /requirePermission\('leave\.update'/, 'the cancellation queue proves leave.update')

  // The inbox is the one ESS write that survives termination: marking a message read is not a write
  // to the employee record, and a leaver keeps every read (ESS-02.1). It uses the plain guard.
  const inbox = readFileSync(new URL('../src/routes/essNotification.routes.js', import.meta.url), 'utf8')
  assert.equal(inbox.includes('selfWrite'), false)
  assert.equal(inbox.includes('requireOwnEmployee({ write: true })'), false)
})
