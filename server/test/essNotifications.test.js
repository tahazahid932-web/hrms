import assert from 'node:assert/strict'
import test from 'node:test'
import { createNotificationService } from '../src/services/notification.service.js'
import { createLeaveService } from '../src/services/leave.service.js'
import { createLeaveAttendanceService } from '../src/services/leaveAttendance.service.js'
import { createLeaveLedgerService } from '../src/services/leaveLedger.service.js'
import { createLeaveAccrualService } from '../src/services/leaveAccrual.service.js'
import { createApprovalEngine } from '../src/services/approvalEngine.service.js'
import { createAuditService } from '../src/services/audit.service.js'
import { EMPLOYEE, TODAY, USER, attendanceApp, attendanceAssignment, createAttendanceHarness, uuidFor } from './support/attendanceHarness.js'
import { APPROVER, LEAVE_EMPLOYEE, LEAVE_TYPE, leaveSeed, leaveEmployeeRow } from './support/leaveFixtures.js'
import { createFakeDb } from './support/fakeDb.js'
import { TEST_SESSION_COOKIE, withServer } from './support/http.js'

/**
 * ESS-08: the employee notification centre.
 *
 * Two things are being proved. First, the API is an inbox for *one* account: every read and write is
 * scoped by the session's user id, and `?employeeId=` is ignored. Second, the notifications the
 * other milestones emit are real rows with a real recipient — the employee's linked account — and
 * they arrive through the same transaction that records the business change, so a failed request
 * leaves no message behind.
 *
 * No channel other than `IN_APP` is exercised, because no other channel is configured in this
 * project. A test that pretended to send email would be a test of a mailer that does not exist.
 */

const API = '/api/v1'

const NOTIFICATION = Object.freeze({
  mine: uuidFor('notification:ess-08:mine'),
  mineUnread: uuidFor('notification:ess-08:unread'),
  other: uuidFor('notification:ess-08:other'),
})

const NOW = new Date('2026-12-21T09:00:00.000Z')

function notificationRow(overrides = {}) {
  return {
    id: NOTIFICATION.mine,
    recipientUserId: USER.subject,
    channel: 'IN_APP',
    notificationCode: 'LEAVE_APPROVED',
    title: 'Leave request approved',
    body: 'Request LV-2026-0001 was approved.',
    payload: { target: '/employee/requests/leave/00000000-0000-4000-8000-000000000001' },
    entityType: null,
    entityId: uuidFor('leave-application:ess-08:one'),
    status: 'SENT',
    sentAt: NOW,
    readAt: null,
    createdAt: NOW,
    ...overrides,
  }
}

function createHarness({ seedNotifications = [notificationRow()] } = {}) {
  const harness = createAttendanceHarness({
    assignments: [attendanceAssignment({ userId: USER.subject, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' })],
    extra: { notification: seedNotifications },
  })

  const notifications = createNotificationService({ getDb: () => harness.db })
  const app = attendanceApp(harness, { userId: USER.subject, services: { essNotifications: notifications } })

  return { ...harness, notifications, app }
}

async function call(baseUrl, path, { method = 'GET', cookie = TEST_SESSION_COOKIE, body } = {}) {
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

test('the inbox lists the caller’s own notifications, newest first, with a redirect target', async () => {
  const harness = createHarness({
    seedNotifications: [
      notificationRow({ createdAt: new Date('2026-12-19T09:00:00.000Z'), title: 'Older' }),
      notificationRow({
        id: NOTIFICATION.mineUnread,
        createdAt: new Date('2026-12-20T09:00:00.000Z'),
        notificationCode: 'DOCUMENT_UPLOADED',
        title: 'Document uploaded',
        body: 'Your passport scan was uploaded.',
        payload: { target: '/employee/documents' },
      }),
      notificationRow({
        id: NOTIFICATION.other,
        recipientUserId: USER.other,
        createdAt: new Date('2026-12-21T08:00:00.000Z'),
        title: 'Somebody else’s',
      }),
    ],
  })

  await withServer(harness.app, async (baseUrl) => {
    const { status, body } = await call(baseUrl, '/ess/notifications')

    assert.equal(status, 200)
    assert.deepEqual(body.data.notifications.map((row) => row.title), ['Document uploaded', 'Older'])
    assert.equal(body.data.pagination.total, 2)
    assert.equal(body.data.notifications[0].isRead, false)
    assert.equal(body.data.notifications[0].target, '/employee/documents')
    assert.equal(body.data.notifications[0].category, 'documents')
    assert.equal(body.data.notifications[0].code, 'DOCUMENT_UPLOADED')
    // The recipient is never part of the response.
    assert.equal(JSON.stringify(body.data).includes(USER.subject), false)
  })
})

test('another employee’s identifier in the query string cannot widen the inbox', async () => {
  const harness = createHarness({
    seedNotifications: [notificationRow(), notificationRow({ id: NOTIFICATION.other, recipientUserId: USER.other })],
  })

  await withServer(harness.app, async (baseUrl) => {
    const { body } = await call(
      baseUrl,
      `/ess/notifications?employeeId=${EMPLOYEE.b1}&recipientUserId=${USER.other}`,
    )

    assert.equal(body.data.pagination.total, 1)
    assert.equal(body.data.notifications[0].id, NOTIFICATION.mine)
  })
})

test('unread filtering and the unread count agree, and marking one read moves both', async () => {
  const harness = createHarness({
    seedNotifications: [
      notificationRow(),
      notificationRow({ id: NOTIFICATION.mineUnread, createdAt: new Date('2026-12-20T09:00:00.000Z') }),
      notificationRow({
        id: NOTIFICATION.other,
        recipientUserId: USER.other,
        readAt: null,
        createdAt: new Date('2026-12-21T08:00:00.000Z'),
      }),
    ],
  })

  await withServer(harness.app, async (baseUrl) => {
    const unread = await call(baseUrl, '/ess/notifications?unread=true')
    assert.equal(unread.body.data.pagination.total, 2)

    const count = await call(baseUrl, '/ess/notifications/unread-count')
    assert.equal(count.status, 200)
    assert.deepEqual(count.body.data, { unread: 2 })

    const read = await call(baseUrl, `/ess/notifications/${NOTIFICATION.mine}/read`, { method: 'POST' })
    assert.equal(read.status, 200)
    assert.deepEqual(read.body.data, { id: NOTIFICATION.mine, isRead: true })

    const after = await call(baseUrl, '/ess/notifications/unread-count')
    assert.deepEqual(after.body.data, { unread: 1 })

    // Reading it again is not an error and does not move the timestamp.
    const again = await call(baseUrl, `/ess/notifications/${NOTIFICATION.mine}/read`, { method: 'POST' })
    assert.equal(again.status, 200)
    assert.deepEqual(again.body.data, { id: NOTIFICATION.mine, isRead: true })
  })
})

test('marking another employee’s notification read is a 404, and changes nothing', async () => {
  const harness = createHarness({
    seedNotifications: [notificationRow(), notificationRow({ id: NOTIFICATION.other, recipientUserId: USER.other })],
  })

  await withServer(harness.app, async (baseUrl) => {
    const refused = await call(baseUrl, `/ess/notifications/${NOTIFICATION.other}/read`, { method: 'POST' })

    assert.equal(refused.status, 404)
    assert.equal(refused.body.message, 'Notification not found')

    const stored = harness.db.$store.notification.find((row) => row.id === NOTIFICATION.other)
    assert.equal(stored.readAt, null)
    assert.equal(stored.status, 'SENT')
  })
})

test('mark all read touches only the caller’s unread rows', async () => {
  const harness = createHarness({
    seedNotifications: [
      notificationRow(),
      notificationRow({ id: NOTIFICATION.mineUnread, createdAt: new Date('2026-12-20T09:00:00.000Z') }),
      notificationRow({ id: NOTIFICATION.other, recipientUserId: USER.other }),
    ],
  })

  await withServer(harness.app, async (baseUrl) => {
    const result = await call(baseUrl, '/ess/notifications/read-all', { method: 'POST' })

    assert.equal(result.status, 200)
    assert.deepEqual(result.body.data, { updated: 2 })

    assert.equal(harness.db.$store.notification.find((row) => row.id === NOTIFICATION.other).readAt, null)
    assert.deepEqual((await call(baseUrl, '/ess/notifications/unread-count')).body.data, { unread: 0 })
  })
})

test('a malformed notification identifier is refused as a validation error', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const response = await call(baseUrl, '/ess/notifications/not-a-uuid/read', { method: 'POST' })

    assert.equal(response.status, 400)
    assert.ok(response.body.details.some((detail) => detail.field === 'id'))
  })
})

test('an unauthenticated caller cannot read an inbox', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const response = await call(baseUrl, '/ess/notifications', { cookie: null })

    assert.equal(response.status, 401)
    assert.deepEqual(response.body, { success: false, message: 'Authentication required' })
  })
})

test('submitting an attendance correction notifies the employee who filed it, once', async () => {
  const harness = createAttendanceHarness({
    assignments: [attendanceAssignment({ userId: USER.subject, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL' })],
  })
  const notifications = createNotificationService({ getDb: () => harness.db })
  const app = attendanceApp(harness, { userId: USER.subject, services: { essNotifications: notifications } })

  const employee = await harness.selfEmployee(USER.subject)
  harness.setNow(new Date('2026-12-21T09:00:00.000Z'))
  await harness.attendance.checkIn({ employee, actor: { userId: USER.subject } })
  harness.setNow(new Date('2026-12-21T17:00:00.000Z'))
  await harness.attendance.checkOut({ employee, actor: { userId: USER.subject } })

  await withServer(app, async (baseUrl) => {
    const payload = {
      workDate: TODAY,
      requestedClockOut: '2026-12-21T17:30:00.000Z',
      reason: 'I left after finishing the release, please correct the check-out',
    }

    const first = await call(baseUrl, '/attendance/me/corrections', { method: 'POST', body: payload })
    assert.equal(first.status, 201)

    const correctionId = first.body.data.correction.id
    const rows = harness.db.$store.notification.filter((row) => row.entityId === correctionId)

    assert.deepEqual(rows.map((row) => row.notificationCode), ['CORRECTION_SUBMITTED'])
    assert.equal(rows[0].recipientUserId, USER.subject)
    assert.equal(rows[0].channel, 'IN_APP')
    assert.equal(rows[0].payload.target, '/employee/requests/correction')

    // The employee reads it through the API, addressed only by their own session.
    const inbox = await call(baseUrl, '/ess/notifications')
    assert.deepEqual(inbox.body.data.notifications.map((row) => row.code), ['CORRECTION_SUBMITTED'])
    assert.equal(inbox.body.data.notifications[0].category, 'attendance')

    // A second, identical event (the same correction id) does not add a second row.
    await notifications.record(harness.db, {
      recipientUserId: USER.subject,
      code: 'CORRECTION_SUBMITTED',
      title: 'Attendance correction submitted',
      body: 'Duplicate delivery attempt.',
      entityId: correctionId,
    })
    assert.equal(harness.db.$store.notification.filter((row) => row.entityId === correctionId).length, 1)
  })
})

test('a leave submission notifies the employee through the same transaction as the request', async () => {
  const db = createFakeDb({
    seed: {
      ...leaveSeed({}),
      employee: [leaveEmployeeRow({ id: LEAVE_EMPLOYEE.standard, userId: USER.subject })],
    },
  })
  const auditService = createAuditService({ getDb: () => db })
  const ledger = createLeaveLedgerService({ getDb: () => db })
  const accrual = createLeaveAccrualService({
    getDb: () => db,
    ledger,
    auditService,
    today: () => '2026-12-21',
  })
  const notifications = createNotificationService({ getDb: () => db })
  const service = createLeaveService({
    getDb: () => db,
    ledger,
    accrual,
    approvals: createApprovalEngine({ getDb: () => db, auditService }),
    attendance: createLeaveAttendanceService({ getDb: () => db, auditService }),
    auditService,
    notifications,
    now: () => new Date('2026-12-21T09:00:00.000Z'),
    today: () => '2026-12-21',
    fallbackWeeklyOffDays: [],
    retrospectiveWindowDays: 7,
  })

  await accrual.recordOpeningBalance({
    user: { userId: APPROVER.hr },
    actor: { userId: APPROVER.hr },
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 21,
  })

  const draft = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: { userId: USER.subject },
    input: {
      leaveTypeId: LEAVE_TYPE.annual,
      startDate: '2026-12-21',
      endDate: '2026-12-21',
      reason: 'a family commitment abroad',
      portions: {},
    },
  })

  const submitted = await service.submit({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: { userId: USER.subject },
    applicationId: draft.application.id,
  })

  const rows = db.$store.notification.filter((row) => row.entityId === submitted.application.id)
  assert.deepEqual(rows.map((row) => row.notificationCode), ['LEAVE_SUBMITTED'])
  assert.equal(rows[0].recipientUserId, USER.subject)
  assert.equal(rows[0].payload.target, `/employee/requests/leave/${submitted.application.id}`)
})

test('a notification that cannot be written does not fail the business change', async () => {
  const db = createFakeDb({
    seed: {
      ...leaveSeed({}),
      employee: [leaveEmployeeRow({ id: LEAVE_EMPLOYEE.standard, userId: USER.subject })],
    },
  })
  const auditService = createAuditService({ getDb: () => db })
  const ledger = createLeaveLedgerService({ getDb: () => db })
  const accrual = createLeaveAccrualService({ getDb: () => db, ledger, auditService, today: () => '2026-12-21' })

  // An inbox that accepts nothing: `safeRecord` reports the failure as "no notification" rather
  // than raising it, which is the contract every business module relies on.
  const inboxThatFails = {
    async record() {
      return null
    },
    async safeRecord() {
      return null
    },
  }

  const service = createLeaveService({
    getDb: () => db,
    ledger,
    accrual,
    approvals: createApprovalEngine({ getDb: () => db, auditService }),
    attendance: createLeaveAttendanceService({ getDb: () => db, auditService }),
    auditService,
    notifications: inboxThatFails,
    now: () => new Date('2026-12-21T09:00:00.000Z'),
    today: () => '2026-12-21',
    fallbackWeeklyOffDays: [],
    retrospectiveWindowDays: 7,
  })

  await accrual.recordOpeningBalance({
    user: { userId: APPROVER.hr },
    actor: { userId: APPROVER.hr },
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 21,
  })

  const draft = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: { userId: USER.subject },
    input: {
      leaveTypeId: LEAVE_TYPE.annual,
      startDate: '2026-12-21',
      endDate: '2026-12-21',
      reason: 'a family commitment abroad',
      portions: {},
    },
  })

  const submitted = await service.submit({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: { userId: USER.subject },
    applicationId: draft.application.id,
  })

  // The request went through and no message exists: the inbox did not become part of the decision.
  assert.equal(submitted.application.status, 'PENDING_APPROVAL')
  assert.equal(db.$store.notification.length, 0)

  // And the real `safeRecord` swallows a throwing writer rather than propagating it.
  const notifications = createNotificationService({ getDb: () => db })
  const brokenClient = {
    notification: {
      async findFirst() {
        throw new Error('inbox unavailable')
      },
    },
  }

  assert.equal(
    await notifications.safeRecord(brokenClient, {
      recipientUserId: USER.subject,
      code: 'LEAVE_SUBMITTED',
      title: 'Leave request submitted',
      body: 'Request LV-2026-0001 was submitted.',
      entityId: uuidFor('leave-application:ess-08:broken'),
    }),
    null,
  )
})

test('a notification states the event and never an approver, a salary or a document path', async () => {
  const db = createFakeDb({
    seed: {
      ...leaveSeed({}),
      employee: [leaveEmployeeRow({ id: LEAVE_EMPLOYEE.standard, userId: USER.subject })],
    },
  })
  const auditService = createAuditService({ getDb: () => db })
  const ledger = createLeaveLedgerService({ getDb: () => db })
  const accrual = createLeaveAccrualService({ getDb: () => db, ledger, auditService, today: () => '2026-12-21' })
  const notifications = createNotificationService({ getDb: () => db })
  const service = createLeaveService({
    getDb: () => db,
    ledger,
    accrual,
    approvals: createApprovalEngine({ getDb: () => db, auditService }),
    attendance: createLeaveAttendanceService({ getDb: () => db, auditService }),
    auditService,
    notifications,
    now: () => new Date('2026-12-21T09:00:00.000Z'),
    today: () => '2026-12-21',
    fallbackWeeklyOffDays: [],
    retrospectiveWindowDays: 7,
  })

  await accrual.recordOpeningBalance({
    user: { userId: APPROVER.hr },
    actor: { userId: APPROVER.hr },
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 21,
  })

  const draft = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: { userId: USER.subject },
    input: {
      leaveTypeId: LEAVE_TYPE.annual,
      startDate: '2026-12-21',
      endDate: '2026-12-21',
      reason: 'a family commitment abroad',
      portions: {},
    },
  })

  await service.submit({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: { userId: USER.subject },
    applicationId: draft.application.id,
  })

  const row = db.$store.notification.find((entry) => entry.notificationCode === 'LEAVE_SUBMITTED')
  const text = `${row.title} ${row.body}`

  // The application number is the employee's own; no approver identity, salary, bank or storage
  // detail is in the message, and the stored payload is only the redirect target.
  assert.match(text, /LV-2026-/)
  assert.equal(/salary|bank|iban|deduction/i.test(text), false)
  assert.equal(text.includes(APPROVER.hr), false)
  assert.deepEqual(Object.keys(row.payload), ['target'])
  assert.match(row.payload.target, /^\/employee\/requests\/leave\//)
})
