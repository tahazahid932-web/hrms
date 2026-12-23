import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { createAuthorizationGuards } from '../src/middleware/authorize.js'
import { resolveSelfEmployee } from '../src/authorization/employeeSelf.js'
import { assertSelfServiceWriteAllowed } from '../src/authorization/selfServiceWrite.js'
import { createAuthorizationService } from '../src/services/authorization.service.js'
import { createAuditService } from '../src/services/audit.service.js'
import { createApprovalEngine } from '../src/services/approvalEngine.service.js'
import { createLeaveAccrualService } from '../src/services/leaveAccrual.service.js'
import { createLeaveAttendanceService } from '../src/services/leaveAttendance.service.js'
import { availableDaysOf, createLeaveLedgerService } from '../src/services/leaveLedger.service.js'
import { createLeaveService } from '../src/services/leave.service.js'
import { createNotificationService } from '../src/services/notification.service.js'
import { createEssLeaveCancellationService } from '../src/services/essLeaveCancellation.service.js'
import { createFakeDb } from './support/fakeDb.js'
import {
  APPROVER,
  LEAVE_EMPLOYEE,
  leaveAssignmentRow,
  LEAVE_ROLE,
  LEAVE_TYPE,
  USER,
  dateValue,
  leaveEmployeeRow,
  leaveRbacRows,
  leaveSeed,
} from './support/leaveFixtures.js'
import { EMPLOYEE, EMPLOYMENT_STATUS } from './support/employeeFixtures.js'
import { TEST_PRINCIPAL, TEST_SESSION_COOKIE, stubAuthService, withServer } from './support/http.js'

/**
 * ESS-09(B): approved-leave cancellation requests.
 *
 * The API is driven end to end over the real services and the fake database: the employee's session
 * resolves to their own employee row, the submission writes a request, HR decides it through a
 * second app whose principal holds `leave.update`, and the approval runs the *existing* leave
 * cancellation so the ledger, the attendance projection and the audit trail are the real ones.
 *
 * What is being proved is the boundary: the employee cannot cancel, cannot read or touch another
 * employee's request, and cannot decide their own; HR cannot decide outside their scope; and a
 * second approval cannot restore the balance twice.
 */

const API = '/api/v1'
const TODAY = '2026-12-21'

const SELF_USER = USER.subject
const HR_USER = APPROVER.hr
const OTHER_USER = USER.other

const EMPLOYEE_ACTOR = { userId: SELF_USER, ipAddress: null, userAgent: null }
const HR_ACTOR = { userId: HR_USER, ipAddress: null, userAgent: null }

/** A Monday-to-Friday working week; 2026-12-21 is a Monday. */
function range(startDate = '2026-12-22', endDate = '2026-12-24') {
  return { leaveTypeId: LEAVE_TYPE.annual, startDate, endDate, reason: 'a family commitment abroad', portions: {} }
}

function createHarness({ seed = {}, today = TODAY, employees = null } = {}) {
  const db = createFakeDb({
    seed: {
      ...leaveSeed({
        employee:
          employees ?? [
            leaveEmployeeRow({ id: LEAVE_EMPLOYEE.standard, userId: SELF_USER }),
            leaveEmployeeRow({ id: EMPLOYEE.b1, employeeNumber: 'EMP-0202', userId: OTHER_USER }),
          ],
        // The self-service write barrier reads the employment status and fails closed without one.
        scheduleAssignment: [
          leaveAssignmentRow(),
          leaveAssignmentRow({ employeeId: EMPLOYEE.b1, assignedByUserId: HR_USER }),
        ],
        employmentStatus: [
          { id: EMPLOYMENT_STATUS.active, code: 'ACTIVE', name: 'Active', statusCategory: 'ACTIVE', isTerminal: false, isActive: true },
        ],
        ...seed,
      }),
    },
  })

  const clock = { now: new Date(`${today}T09:00:00.000Z`) }
  const auditService = createAuditService({ getDb: () => db })
  const ledger = createLeaveLedgerService({ getDb: () => db })
  const accrual = createLeaveAccrualService({ getDb: () => db, ledger, auditService, today: () => today })
  const approvals = createApprovalEngine({ getDb: () => db, auditService })
  const attendance = createLeaveAttendanceService({ getDb: () => db, auditService })
  const notifications = createNotificationService({ getDb: () => db })
  const authorization = createAuthorizationService({ getDb: () => db, now: () => clock.now })

  const leave = createLeaveService({
    getDb: () => db,
    ledger,
    accrual,
    approvals,
    attendance,
    auditService,
    authorization,
    notifications,
    now: () => clock.now,
    today: () => today,
    fallbackWeeklyOffDays: [],
    retrospectiveWindowDays: 7,
  })

  const cancellations = createEssLeaveCancellationService({
    getDb: () => db,
    leave,
    auditService,
    notifications,
    authorization,
    now: () => clock.now,
    today: () => today,
  })

  const guards = createAuthorizationGuards({
    authorization,
    resolveSelf: (input) => resolveSelfEmployee({ db, ...input }),
    assertSelfWrite: ({ employeeId }) => assertSelfServiceWriteAllowed({ db, employeeId, now: clock.now }),
    logger: { warn() {} },
  })

  const appFor = (userId) =>
    createApp({
      guards,
      services: {
        auth: stubAuthService({ principal: { ...TEST_PRINCIPAL, id: userId } }),
        authorization,
        leave,
        essLeaveCancellations: cancellations,
      },
    })

  return {
    db,
    leave,
    ledger,
    accrual,
    approvals,
    attendance,
    notifications,
    cancellations,
    employeeApp: appFor(SELF_USER),
    otherApp: appFor(OTHER_USER),
    hrApp: appFor(HR_USER),
    setNow(date) {
      clock.now = date
    },
  }
}

/** Give the employee a balance so a submission is not refused for want of entitlement. */
async function grantBalance(harness, { employeeId = LEAVE_EMPLOYEE.standard, days = 21 } = {}) {
  await harness.accrual.recordOpeningBalance({
    user: { userId: HR_USER },
    actor: HR_ACTOR,
    employeeId,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days,
  })
}

/** An approved leave application for `employeeId`, created through the real lifecycle. */
async function approvedLeave(harness, { employeeId = LEAVE_EMPLOYEE.standard, dates = range(), actor = EMPLOYEE_ACTOR } = {}) {
  const created = await harness.leave.create({ employeeId, actor, input: dates })
  await harness.leave.submit({ employeeId, actor, applicationId: created.application.id })
  await harness.leave.approve({
    applicationId: created.application.id,
    user: { userId: HR_USER },
    actor: HR_ACTOR,
    comment: 'approved for the test',
  })

  return created.application.id
}

async function call(baseUrl, path, { method = 'GET', body, cookie = TEST_SESSION_COOKIE } = {}) {
  const response = await fetch(`${baseUrl}${API}${path}`, {
    method,
    headers: {
      ...(cookie === null ? {} : { cookie }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

  return { status: response.status, body: await response.json() }
}

const submit = (baseUrl, payload) => call(baseUrl, '/ess/leave/cancellations', { method: 'POST', body: payload })

/** The stored balance row, so a release is asserted on the cache and not only on a derived read. */
async function balanceOf(harness, employeeId = LEAVE_EMPLOYEE.standard) {
  const stored = await harness.ledger.findBalance(harness.db, {
    employeeId,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })

  // Available is derived, never stored (D-12), so it is computed here rather than read.
  return { ...stored, availableDays: availableDaysOf(stored) }
}

test('the employee sees only their own approved, un-ended leaves, with the pending request marked', async () => {
  const harness = createHarness()

  await grantBalance(harness)
  const mine = await approvedLeave(harness)
  const past = await approvedLeave(harness, { dates: range('2026-12-17', '2026-12-18') })

  // A leave of the other employee must not appear, and neither must a draft of this one.
  await grantBalance(harness, { employeeId: EMPLOYEE.b1 })
  await approvedLeave(harness, { employeeId: EMPLOYEE.b1, actor: { userId: OTHER_USER } })
  await harness.leave.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, input: range('2026-12-29', '2026-12-30') })

  await withServer(harness.employeeApp, async (baseUrl) => {
    const response = await call(baseUrl, '/ess/leave/cancellations/eligible')
    assert.equal(response.status, 200)

    const ids = response.body.data.leaves.map((row) => row.id)
    assert.deepEqual(ids, [mine])
    assert.equal(ids.includes(past), false)
    assert.equal(response.body.data.leaves[0].canRequestCancellation, true)
    assert.equal(response.body.data.leaves[0].pendingRequestId, null)
    assert.equal(response.body.data.leaves[0].leaveType.code, 'ANNUAL')
    // The employee never sees the employee id: the session already says who they are.
    assert.equal(JSON.stringify(response.body.data).includes(LEAVE_EMPLOYEE.standard), false)

    const filed = await submit(baseUrl, { leaveApplicationId: mine, reason: 'My plans changed and I no longer need it' })
    assert.equal(filed.status, 201)

    const again = await call(baseUrl, '/ess/leave/cancellations/eligible')
    assert.equal(again.body.data.leaves[0].pendingRequestId, filed.body.data.id)
    // The form must not offer it a second time: one live request per leave.
    assert.equal(again.body.data.leaves[0].canRequestCancellation, false)
  })
})

test('a submission is stored as PENDING with its reason, audited and announced in the inbox', async () => {
  const harness = createHarness()
  await grantBalance(harness)
  const applicationId = await approvedLeave(harness)

  await withServer(harness.employeeApp, async (baseUrl) => {
    const { status, body } = await submit(baseUrl, {
      leaveApplicationId: applicationId,
      reason: 'The project was cancelled, so I will not be away',
    })

    assert.equal(status, 201)
    assert.equal(body.data.status, 'PENDING')
    assert.equal(body.data.isOpen, true)
    assert.equal(body.data.leave.id, applicationId)

    const stored = harness.db.$store.leaveCancellationRequest
    assert.equal(stored.length, 1)
    assert.equal(stored[0].employeeId, LEAVE_EMPLOYEE.standard)
    assert.equal(stored[0].requestedByUserId, SELF_USER)

    const audits = harness.db.$store.auditLog.filter((row) => row.entityId === body.data.id)
    assert.deepEqual(audits.map((row) => row.action), ['CREATE'])
    assert.equal(audits[0].actorUserId, SELF_USER)

    const notices = harness.db.$store.notification.filter((row) => row.entityId === body.data.id)
    assert.deepEqual(notices.map((row) => row.notificationCode), ['LEAVE_CANCELLATION_SUBMITTED'])
    assert.equal(notices[0].recipientUserId, SELF_USER)
    assert.equal(notices[0].payload.target, '/employee/leave/cancellations')

    // The leave itself has not moved: a request is not a cancellation.
    const application = harness.db.$store.leaveApplication.find((row) => row.id === applicationId)
    assert.equal(application.status, 'APPROVED')
    assert.equal(application.cancelledAt, null)
  })
})

test('the submission refuses a reason that is missing or too short, and an unknown field', async () => {
  const harness = createHarness()
  await grantBalance(harness)
  const applicationId = await approvedLeave(harness)

  await withServer(harness.employeeApp, async (baseUrl) => {
    const missing = await submit(baseUrl, { leaveApplicationId: applicationId })
    assert.equal(missing.status, 400)
    assert.ok(missing.body.details.some((detail) => detail.field === 'reason'))

    const short = await submit(baseUrl, { leaveApplicationId: applicationId, reason: 'no' })
    assert.equal(short.status, 400)

    const smuggled = await submit(baseUrl, {
      leaveApplicationId: applicationId,
      reason: 'A perfectly good reason to cancel',
      employeeId: EMPLOYEE.b1,
    })
    assert.equal(smuggled.status, 400)
    assert.ok(smuggled.body.details.some((detail) => detail.field === 'employeeId'))

    const badId = await submit(baseUrl, { leaveApplicationId: 'not-a-uuid', reason: 'A perfectly good reason' })
    assert.equal(badId.status, 400)

    assert.equal(harness.db.$store.leaveCancellationRequest.length, 0)
  })
})

test('a second request for the same leave is refused, and another employee’s leave is simply missing', async () => {
  const harness = createHarness()
  await grantBalance(harness)
  const applicationId = await approvedLeave(harness)

  await grantBalance(harness, { employeeId: EMPLOYEE.b1 })
  const theirs = await harness.leave.create({
    employeeId: EMPLOYEE.b1,
    actor: { userId: OTHER_USER },
    input: range(),
  })
  await harness.leave.submit({
    employeeId: EMPLOYEE.b1,
    actor: { userId: OTHER_USER },
    applicationId: theirs.application.id,
  })
  await harness.leave.approve({
    applicationId: theirs.application.id,
    user: { userId: HR_USER },
    actor: HR_ACTOR,
  })

  await withServer(harness.employeeApp, async (baseUrl) => {
    const first = await submit(baseUrl, { leaveApplicationId: applicationId, reason: 'I no longer need the time off' })
    assert.equal(first.status, 201)

    const duplicate = await submit(baseUrl, { leaveApplicationId: applicationId, reason: 'Asking a second time anyway' })
    assert.equal(duplicate.status, 409)
    assert.equal(harness.db.$store.leaveCancellationRequest.length, 1)

    // The other employee's approved leave is not addressable from this session at all.
    const foreign = await submit(baseUrl, {
      leaveApplicationId: theirs.application.id,
      reason: 'Trying to cancel somebody else’s leave',
    })
    assert.equal(foreign.status, 404)
    assert.equal(harness.db.$store.leaveCancellationRequest.length, 1)

    const unknown = await submit(baseUrl, {
      leaveApplicationId: '00000000-0000-4000-8000-0000000009ff',
      reason: 'A leave that does not exist anywhere',
    })
    assert.equal(unknown.status, 404)
  })
})

test('a leave that is not approved, or has ended, cannot be requested', async () => {
  const harness = createHarness()
  await grantBalance(harness)

  const draft = await harness.leave.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, input: range() })
  const past = await approvedLeave(harness, { dates: range('2026-12-17', '2026-12-18') })

  await withServer(harness.employeeApp, async (baseUrl) => {
    const draftAttempt = await submit(baseUrl, {
      leaveApplicationId: draft.application.id,
      reason: 'Asking before it was approved',
    })
    assert.equal(draftAttempt.status, 409)
    assert.match(draftAttempt.body.message, /only an approved leave/i)

    const pastAttempt = await submit(baseUrl, {
      leaveApplicationId: past,
      reason: 'Asking after the leave already ended',
    })
    assert.equal(pastAttempt.status, 409)
    assert.match(pastAttempt.body.message, /already ended/i)

    assert.equal(harness.db.$store.leaveCancellationRequest.length, 0)
  })
})

test('the employee cannot cancel approved leave directly', async () => {
  const harness = createHarness()
  await grantBalance(harness)
  const applicationId = await approvedLeave(harness)

  await withServer(harness.employeeApp, async (baseUrl) => {
    const direct = await call(baseUrl, `/leave/requests/${applicationId}/cancel`, {
      method: 'POST',
      body: { reason: 'I will cancel it myself' },
    })

    assert.equal(direct.status, 403)
    const application = harness.db.$store.leaveApplication.find((row) => row.id === applicationId)
    assert.equal(application.status, 'APPROVED')

    // Nor can they reach the review queue or decide a request.
    const queue = await call(baseUrl, '/leave/cancellation-requests')
    assert.equal(queue.status, 403)
  })
})

test('a pending request can be withdrawn, and a decided one cannot', async () => {
  const harness = createHarness()
  await grantBalance(harness)
  const applicationId = await approvedLeave(harness)

  await withServer(harness.employeeApp, async (baseUrl) => {
    const filed = await submit(baseUrl, { leaveApplicationId: applicationId, reason: 'I may still take the leave' })
    const id = filed.body.data.id

    const withdrawn = await call(baseUrl, `/ess/leave/cancellations/${id}/withdraw`, { method: 'POST' })
    assert.equal(withdrawn.status, 200)
    assert.equal(withdrawn.body.data.status, 'WITHDRAWN')
    assert.equal(withdrawn.body.data.isOpen, false)
    assert.ok(withdrawn.body.data.withdrawnAt)

    const again = await call(baseUrl, `/ess/leave/cancellations/${id}/withdraw`, { method: 'POST' })
    assert.equal(again.status, 409)

    const audits = harness.db.$store.auditLog.filter((row) => row.entityId === id)
    assert.deepEqual(audits.map((row) => row.action), ['CREATE', 'UPDATE'])

    // The leave is untouched by a withdrawal, and the employee may ask again.
    const application = harness.db.$store.leaveApplication.find((row) => row.id === applicationId)
    assert.equal(application.status, 'APPROVED')

    const refiled = await submit(baseUrl, { leaveApplicationId: applicationId, reason: 'Asking once more, with feeling' })
    assert.equal(refiled.status, 201)
  })
})

test('another employee cannot read, withdraw or decide a request', async () => {
  const harness = createHarness()
  await grantBalance(harness)
  const applicationId = await approvedLeave(harness)

  let requestId
  await withServer(harness.employeeApp, async (baseUrl) => {
    const filed = await submit(baseUrl, { leaveApplicationId: applicationId, reason: 'A reason that belongs to me' })
    requestId = filed.body.data.id
  })

  await withServer(harness.otherApp, async (baseUrl) => {
    const read = await call(baseUrl, `/ess/leave/cancellations/${requestId}`)
    assert.equal(read.status, 404)

    const withdraw = await call(baseUrl, `/ess/leave/cancellations/${requestId}/withdraw`, { method: 'POST' })
    assert.equal(withdraw.status, 404)

    const decide = await call(baseUrl, `/leave/cancellation-requests/${requestId}/approve`, {
      method: 'POST',
      body: {},
    })
    assert.equal(decide.status, 403)

    const list = await call(baseUrl, '/ess/leave/cancellations')
    assert.equal(list.status, 200)
    assert.equal(list.body.data.pagination.total, 0)
  })

  assert.equal(harness.db.$store.leaveCancellationRequest[0].status, 'PENDING')
})

test('HR approval cancels the leave, restores the balance and records the decision once', async () => {
  const harness = createHarness()
  await grantBalance(harness)
  const applicationId = await approvedLeave(harness)

  const before = await balanceOf(harness)
  assert.equal(before.usedDays, 3)

  let requestId
  await withServer(harness.employeeApp, async (baseUrl) => {
    const filed = await submit(baseUrl, { leaveApplicationId: applicationId, reason: 'The trip is off, so please cancel' })
    requestId = filed.body.data.id
  })

  await withServer(harness.hrApp, async (baseUrl) => {
    const queue = await call(baseUrl, '/leave/cancellation-requests?status=PENDING')
    assert.equal(queue.status, 200)
    assert.deepEqual(queue.body.data.requests.map((row) => row.id), [requestId])

    const approved = await call(baseUrl, `/leave/cancellation-requests/${requestId}/approve`, {
      method: 'POST',
      body: { comment: 'Cancelled within the notice period' },
    })

    assert.equal(approved.status, 200)
    assert.equal(approved.body.data.request.status, 'APPROVED')
    assert.equal(approved.body.data.request.decisionComment, 'Cancelled within the notice period')
    assert.equal(approved.body.data.leave.status, 'CANCELLED')

    // The decision is final: a second approval is refused and changes nothing.
    const again = await call(baseUrl, `/leave/cancellation-requests/${requestId}/approve`, { method: 'POST', body: {} })
    assert.equal(again.status, 409)
  })

  const application = harness.db.$store.leaveApplication.find((row) => row.id === applicationId)
  assert.equal(application.status, 'CANCELLED')
  assert.ok(application.cancelledAt)

  const after = await balanceOf(harness)
  assert.equal(after.usedDays, 0)
  assert.equal(after.pendingDays, 0)
  assert.equal(after.availableDays, 21)

  const audits = harness.db.$store.auditLog.filter((row) => row.entityId === requestId)
  assert.deepEqual(audits.map((row) => row.action), ['CREATE', 'APPROVE'])

  const notices = harness.db.$store.notification
    .filter((row) => row.entityId === requestId)
    .map((row) => row.notificationCode)
  assert.deepEqual(notices, ['LEAVE_CANCELLATION_SUBMITTED', 'LEAVE_CANCELLATION_APPROVED'])
})

test('a rejected request leaves the leave and the balance exactly as they were', async () => {
  const harness = createHarness()
  await grantBalance(harness)
  const applicationId = await approvedLeave(harness)
  const before = await balanceOf(harness)

  let requestId
  await withServer(harness.employeeApp, async (baseUrl) => {
    const filed = await submit(baseUrl, { leaveApplicationId: applicationId, reason: 'Please cancel the leave' })
    requestId = filed.body.data.id
  })

  await withServer(harness.hrApp, async (baseUrl) => {
    const rejected = await call(baseUrl, `/leave/cancellation-requests/${requestId}/reject`, {
      method: 'POST',
      body: { comment: 'Coverage cannot be arranged at short notice' },
    })

    assert.equal(rejected.status, 200)
    assert.equal(rejected.body.data.request.status, 'REJECTED')
    assert.equal(rejected.body.data.request.leave.status, 'APPROVED')

    const approveAfter = await call(baseUrl, `/leave/cancellation-requests/${requestId}/approve`, { method: 'POST', body: {} })
    assert.equal(approveAfter.status, 409)
  })

  const application = harness.db.$store.leaveApplication.find((row) => row.id === applicationId)
  assert.equal(application.status, 'APPROVED')
  assert.equal(application.cancelledAt, null)

  const after = await balanceOf(harness)
  assert.equal(after.usedDays, before.usedDays)
  assert.equal(after.availableDays, before.availableDays)

  // The employee is told, and the message names the leave rather than an identifier.
  const notice = harness.db.$store.notification.find((row) => row.notificationCode === 'LEAVE_CANCELLATION_REJECTED')
  assert.equal(notice.recipientUserId, SELF_USER)
  assert.match(notice.body, /LV-2026-/)
})

test('a reviewer cannot decide their own request', async () => {
  // The employee's own account also holds the leave administrator role, which is the one
  // arrangement where a grant is present and only the identity check can refuse.
  const harness = createHarness({
    seed: {
      userRoleAssignment: [
        leaveRbacRows().assignment,
        {
          id: '00000000-0000-4000-8000-0000000000aa',
          userId: SELF_USER,
          roleId: LEAVE_ROLE.hrAdmin,
          scopeType: 'GLOBAL',
          effectiveFrom: dateValue('2024-01-01'),
          isActive: true,
        },
      ],
    },
  })

  await grantBalance(harness)
  const applicationId = await approvedLeave(harness)

  let requestId
  await withServer(harness.employeeApp, async (baseUrl) => {
    const filed = await submit(baseUrl, { leaveApplicationId: applicationId, reason: 'I want to cancel my own leave' })
    requestId = filed.body.data.id
  })

  await withServer(harness.employeeApp, async (baseUrl) => {
    // The queue is readable — the grant is real — but the row is not decidable by its author.
    const queue = await call(baseUrl, '/leave/cancellation-requests')
    assert.equal(queue.status, 200)
    assert.ok(queue.body.data.requests.some((row) => row.id === requestId))

    const approved = await call(baseUrl, `/leave/cancellation-requests/${requestId}/approve`, { method: 'POST', body: {} })
    assert.equal(approved.status, 403)
    assert.match(approved.body.message, /cannot be decided by the employee/i)

    const rejected = await call(baseUrl, `/leave/cancellation-requests/${requestId}/reject`, { method: 'POST', body: {} })
    assert.equal(rejected.status, 403)
  })

  assert.equal(harness.db.$store.leaveCancellationRequest[0].status, 'PENDING')
  assert.equal(harness.db.$store.leaveApplication.find((row) => row.id === applicationId).status, 'APPROVED')
})

test('a terminated employee can read their history and cannot file or withdraw', async () => {
  const harness = createHarness()
  await grantBalance(harness)
  const applicationId = await approvedLeave(harness)

  let requestId
  await withServer(harness.employeeApp, async (baseUrl) => {
    const filed = await submit(baseUrl, { leaveApplicationId: applicationId, reason: 'Filing before I leave the company' })
    requestId = filed.body.data.id
  })

  // The employment ends today; the write barrier refuses everything that changes state.
  const employee = harness.db.$store.employee.find((row) => row.id === LEAVE_EMPLOYEE.standard)
  employee.terminationDate = dateValue('2026-12-01')

  await withServer(harness.employeeApp, async (baseUrl) => {
    const blocked = await submit(baseUrl, { leaveApplicationId: applicationId, reason: 'One more attempt after termination' })
    assert.equal(blocked.status, 409)
    assert.match(blocked.body.message, /Self-service writes are unavailable/)

    const withdraw = await call(baseUrl, `/ess/leave/cancellations/${requestId}/withdraw`, { method: 'POST' })
    assert.equal(withdraw.status, 409)

    const list = await call(baseUrl, '/ess/leave/cancellations')
    assert.equal(list.status, 200)
    assert.equal(list.body.data.pagination.total, 1)

    const detail = await call(baseUrl, `/ess/leave/cancellations/${requestId}`)
    assert.equal(detail.status, 200)
    assert.equal(detail.body.data.status, 'PENDING')
  })

  assert.equal(harness.db.$store.leaveCancellationRequest[0].status, 'PENDING')
})

test('an approval after the leave was cancelled elsewhere is refused, and restores nothing twice', async () => {
  const harness = createHarness()
  await grantBalance(harness)
  const applicationId = await approvedLeave(harness)

  let requestId
  await withServer(harness.employeeApp, async (baseUrl) => {
    const filed = await submit(baseUrl, { leaveApplicationId: applicationId, reason: 'Please cancel this approved leave' })
    requestId = filed.body.data.id
  })

  // HR cancels the leave directly, out of band, while the request is still pending.
  await harness.leave.cancel({
    user: { userId: HR_USER },
    actor: HR_ACTOR,
    applicationId,
    reason: 'Cancelled administratively before the request was reviewed',
  })

  const afterDirect = await balanceOf(harness)
  assert.equal(afterDirect.usedDays, 0)

  await withServer(harness.hrApp, async (baseUrl) => {
    const approved = await call(baseUrl, `/leave/cancellation-requests/${requestId}/approve`, { method: 'POST', body: {} })
    assert.equal(approved.status, 409)
    assert.match(approved.body.message, /already been cancelled/i)
  })

  // The balance was restored once, by the direct cancellation, and the request stayed pending.
  const afterAttempt = await balanceOf(harness)
  assert.equal(afterAttempt.usedDays, 0)
  assert.equal(harness.db.$store.leaveCancellationRequest[0].status, 'PENDING')
})

test('ordinary leave submission, withdrawal and administrative cancellation are unchanged', async () => {
  const harness = createHarness()
  await grantBalance(harness)

  const created = await harness.leave.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, input: range() })
  const submitted = await harness.leave.submit({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: EMPLOYEE_ACTOR,
    applicationId: created.application.id,
  })
  assert.equal(submitted.application.status, 'PENDING_APPROVAL')

  const withdrawn = await harness.leave.withdraw({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: EMPLOYEE_ACTOR,
    applicationId: created.application.id,
    reason: 'Changed my mind',
  })
  assert.equal(withdrawn.application.status, 'WITHDRAWN')

  const approvedId = await approvedLeave(harness)
  const cancelled = await harness.leave.cancel({
    user: { userId: HR_USER },
    actor: HR_ACTOR,
    applicationId: approvedId,
    reason: 'Cancelled by HR for operational reasons',
  })
  assert.equal(cancelled.application.status, 'CANCELLED')

  // `cancelWithin` is the same cancellation the route above used, and it refuses a closed leave.
  await assert.rejects(
    () =>
      harness.db.$transaction((tx) =>
        harness.leave.cancelWithin(tx, {
          application: { ...cancelled.application, status: 'CANCELLED' },
          actor: HR_ACTOR,
          reason: 'again',
        }),
      ),
    (error) => error.statusCode === 409,
  )
})

test('an unauthenticated caller is refused before any read', async () => {
  const harness = createHarness()

  await withServer(harness.employeeApp, async (baseUrl) => {
    const response = await call(baseUrl, '/ess/leave/cancellations', { cookie: null })

    assert.equal(response.status, 401)
    assert.deepEqual(response.body, { success: false, message: 'Authentication required' })
  })
})
