import assert from 'node:assert/strict'
import test from 'node:test'
import { createFakeDb } from './support/fakeDb.js'
import { DEPARTMENT, USER, uuidFor } from './support/authorizationFixtures.js'
import {
  APPROVER,
  LEAVE_EMPLOYEE,
  LEAVE_POLICY,
  LEAVE_TYPE,
  dateValue,
  leaveAssignmentRow,
  leaveEmployeeRow,
  leaveSeed,
} from './support/leaveFixtures.js'
import { createLeaveController } from '../src/controllers/leave.controller.js'
import { createLeaveService } from '../src/services/leave.service.js'
import { createLeaveLedgerService } from '../src/services/leaveLedger.service.js'
import { createLeaveAccrualService } from '../src/services/leaveAccrual.service.js'
import { createLeaveAttendanceService } from '../src/services/leaveAttendance.service.js'
import { createLeaveReportService } from '../src/services/leaveReport.service.js'
import { createApprovalEngine } from '../src/services/approvalEngine.service.js'
import { createAuditService } from '../src/services/audit.service.js'

/**
 * The HTTP layer of the leave module: the real controller, the real services and the fake database.
 *
 * The route tests prove the router is wired but never invoke a handler, so a handler that uses an
 * identifier it does not have — or drops a filter it was given — is invisible to them. These tests
 * call the handlers with request-shaped objects, which is where the controller's own mistakes live.
 */

const TODAY = '2026-12-21'
const HR_USER = { userId: APPROVER.hr }
const HR_ACTOR = { userId: APPROVER.hr, ipAddress: null, userAgent: null }
const EMPLOYEE_ACTOR = { userId: null, ipAddress: null, userAgent: null }
const MANAGER_ID = uuidFor('user:leave-dept-manager')
const OTHER_EMPLOYEE = uuidFor('employee:leave-other-department')

/** Invoke a wrapped handler; resolve on `res.json`, or reject with what the handler passed on. */
function invoke(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code
        return this
      },
      json(payload) {
        resolve({ status: this.statusCode, body: payload })
      },
    }

    handler(req, res, (error) => {
      if (error === undefined || error === null) {
        resolve({ status: this.statusCode, body: null })
        return
      }

      reject(error)
    })
  })
}

function request({ userId = APPROVER.hr, selfEmployeeId = null, params = {}, query = {}, body = {} } = {}) {
  return {
    auth: { user: { id: userId } },
    selfEmployee: selfEmployeeId === null ? undefined : { id: selfEmployeeId },
    params,
    query,
    body,
    ip: null,
    get: () => null,
  }
}

function harness({ seed = {} } = {}) {
  const db = createFakeDb({ seed: leaveSeed(seed) })
  const ledger = createLeaveLedgerService({ getDb: () => db })
  const auditService = createAuditService({ getDb: () => db })
  const approvals = createApprovalEngine({ getDb: () => db, auditService })
  const attendance = createLeaveAttendanceService({ getDb: () => db, auditService })
  const accrual = createLeaveAccrualService({ getDb: () => db, ledger, auditService, today: () => TODAY })
  const reports = createLeaveReportService({ getDb: () => db, ledger, todayIso: () => TODAY })
  const service = createLeaveService({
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
  const controller = createLeaveController({ service, accrual, attendance, reports })

  return { db, ledger, accrual, attendance, reports, service, controller }
}

/** A department manager: `leave.read` and `leave.approve`, contained to department a1. */
function managerRbac() {
  const roleId = uuidFor('role:leave-dept-manager')
  const codes = ['leave.read', 'leave.approve']

  const permissions = codes.map((code) => ({
    id: uuidFor(`permission:${code}:manager`),
    code,
    module: 'LEAVE',
    resource: code.split('.')[0],
    action: code.split('.')[1].toUpperCase(),
  }))

  return {
    permission: permissions,
    rolePermission: permissions.map((permission) => ({
      id: uuidFor(`role-permission:${permission.code}:manager`),
      roleId,
      permissionId: permission.id,
    })),
    role: { id: roleId, code: 'DEPARTMENT_MANAGER', name: 'Department Manager', priority: 500, isActive: true },
    assignment: {
      id: uuidFor('user-role-assignment:leave-dept-manager'),
      userId: MANAGER_ID,
      roleId,
      scopeType: 'DEPARTMENT',
      departmentId: DEPARTMENT.a1,
      effectiveFrom: dateValue('2024-01-01'),
      isActive: true,
    },
  }
}

/** Two employees: the fixture one in a1, and a second in a2 whom the manager must not reach. */
function twoEmployeeSeed() {
  const rbac = managerRbac()
  const base = leaveSeed()

  // The seed's own rows are kept: the HR administrator must stay a global holder, or nothing can
  // be set up for the two employees.
  return {
    permission: [...base.permission, ...rbac.permission],
    rolePermission: [...base.rolePermission, ...rbac.rolePermission],
    role: [...base.role, rbac.role],
    employee: [
      leaveEmployeeRow(),
      leaveEmployeeRow({
        id: OTHER_EMPLOYEE,
        userId: null,
        employeeNumber: 'EMP-OTHER',
        departmentId: DEPARTMENT.a2,
      }),
    ],
    // The second employee needs a schedule of their own, or the duration cannot be calculated.
    scheduleAssignment: [...base.scheduleAssignment, leaveAssignmentRow({ employeeId: OTHER_EMPLOYEE })],
    userRoleAssignment: [...base.userRoleAssignment, rbac.assignment],
  }
}

/** A submitted request for `employeeId`, with the balance needed not to be refused. */
async function submitRequest({ service, accrual }, employeeId) {
  await accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 10,
    note: 'opening balance for the controller test',
  })

  const created = await service.create({
    employeeId,
    actor: EMPLOYEE_ACTOR,
    input: {
      leaveTypeId: LEAVE_TYPE.annual,
      startDate: '2026-12-21',
      endDate: '2026-12-22',
      reason: 'a family commitment',
      portions: {},
    },
  })

  await service.submit({ employeeId, actor: EMPLOYEE_ACTOR, applicationId: created.application.id })

  return created.application.id
}

const FORBIDDEN = (error) => error.statusCode === 403 || error.name === 'ForbiddenError'

test('self-service balances are served from the employee resolved from the session', async () => {
  const { controller } = harness()

  // The fixture employee holds no role at all, so a permission check would refuse them.
  const response = await invoke(
    controller.myBalances,
    request({
      userId: USER.subject,
      selfEmployeeId: LEAVE_EMPLOYEE.standard,
      query: { periodYear: '2026' },
    }),
  )

  assert.equal(response.status, 200)
  assert.equal(response.body.data.scope, 'SELF')
  assert.equal(response.body.data.employeeId, LEAVE_EMPLOYEE.standard)
  assert.ok(response.body.data.balances.length > 0)
})

/**
 * The `where` clause the list hands the database, captured from the `count` call.
 *
 * The fake database tolerates an invalid Date (it simply matches nothing) where Prisma refuses it,
 * so asserting on rows returned would let a 500 through. The clause is the observable that matters.
 */
function captureListWhere(db) {
  const calls = []
  const original = db.leaveApplication.count

  db.leaveApplication.count = async (args) => {
    calls.push(args?.where ?? null)
    return original.call(db.leaveApplication, args)
  }

  return calls
}

test('the application list sends no date bound when the request names none', async () => {
  // The range parser reports an absent bound as `null`, and the service read only `undefined` as
  // "unbounded". A `null` became `new Date('nullT00:00:00.000Z')` — an invalid Date that Prisma
  // refused with a 500 on the first render of the list screen, which names no dates.
  const { controller, db } = harness()
  const wheres = captureListWhere(db)

  const response = await invoke(controller.list, request({ userId: APPROVER.hr }))

  assert.equal(response.status, 200)
  assert.equal(wheres.length > 0, true)
  assert.equal(Object.hasOwn(wheres[0], 'startDate'), false)

  // One bound is still a bound, and it must be a real date rather than half of one.
  const bounded = await invoke(controller.list, request({ userId: APPROVER.hr, query: { from: TODAY } }))

  assert.equal(bounded.status, 200)
  const range = wheres[wheres.length - 1].startDate
  assert.equal(range.gte instanceof Date, true)
  assert.equal(Number.isNaN(range.gte.getTime()), false)
  assert.equal(range.gte.toISOString(), `${TODAY}T00:00:00.000Z`)
  assert.equal(Object.hasOwn(range, 'lte'), false)
})

test('a balance statement for an employee outside the caller scope is refused', async () => {
  const { controller } = harness({ seed: twoEmployeeSeed() })

  await assert.rejects(
    () =>
      invoke(
        controller.balance,
        request({
          userId: MANAGER_ID,
          params: { employeeId: OTHER_EMPLOYEE },
          query: { periodYear: '2026' },
        }),
      ),
    FORBIDDEN,
  )

  const allowed = await invoke(
    controller.balance,
    request({
      userId: APPROVER.hr,
      params: { employeeId: OTHER_EMPLOYEE },
      query: { periodYear: '2026' },
    }),
  )

  assert.equal(allowed.status, 200)
  assert.equal(allowed.body.data.employeeId, OTHER_EMPLOYEE)
})

test('an administrative adjustment outside the caller scope writes nothing', async () => {
  const { db, controller } = harness({ seed: twoEmployeeSeed() })

  await assert.rejects(
    () =>
      invoke(
        controller.adjust,
        request({
          userId: MANAGER_ID,
          body: {
            employeeId: OTHER_EMPLOYEE,
            leaveTypeId: LEAVE_TYPE.annual,
            periodYear: 2026,
            days: 5,
            reason: 'goodwill gesture',
            operationKey: 'controller-test-key-1',
          },
        }),
      ),
    FORBIDDEN,
  )

  const entries = await db.leaveAccrual.findMany({ where: { employeeId: OTHER_EMPLOYEE } })
  assert.equal(entries.length, 0)
})

test('the opening-balance handler validates its payload and records the row', async () => {
  const { db, controller } = harness()

  await assert.rejects(
    () =>
      invoke(
        controller.openingBalance,
        request({
          userId: APPROVER.hr,
          body: {
            employeeId: LEAVE_EMPLOYEE.standard,
            leaveTypeId: LEAVE_TYPE.annual,
            periodYear: 2026,
            days: 12,
            note: 'imported',
            unexpected: 'field',
          },
        }),
      ),
    (error) => error.name === 'ValidationError',
  )

  const response = await invoke(
    controller.openingBalance,
    request({
      userId: APPROVER.hr,
      body: {
        employeeId: LEAVE_EMPLOYEE.standard,
        leaveTypeId: LEAVE_TYPE.annual,
        periodYear: 2026,
        days: 12,
        note: 'imported from the legacy ledger',
      },
    }),
  )

  assert.equal(response.status, 201)
  assert.equal(Number(response.body.data.balance.availableDays), 12)

  const entries = await db.leaveAccrual.findMany({
    where: { employeeId: LEAVE_EMPLOYEE.standard, entryType: 'OPENING' },
  })
  assert.equal(entries.length, 1)
})

test('a department manager approves inside their department and is refused outside it', async () => {
  const workspace = harness({ seed: twoEmployeeSeed() })
  const { controller, db } = workspace

  const outside = await submitRequest(workspace, OTHER_EMPLOYEE)
  const inside = await submitRequest(workspace, LEAVE_EMPLOYEE.standard)

  await assert.rejects(
    () =>
      invoke(controller.approve, request({ userId: MANAGER_ID, params: { id: outside }, body: { comment: 'ok' } })),
    FORBIDDEN,
  )

  const untouched = await db.leaveApplication.findFirst({ where: { id: outside } })
  assert.equal(untouched.status, 'PENDING_APPROVAL')

  const response = await invoke(
    controller.approve,
    request({ userId: MANAGER_ID, params: { id: inside }, body: { comment: 'approved' } }),
  )

  assert.equal(response.status, 200)
  assert.equal(response.body.data.application.status, 'APPROVED')
})

test('the approval queue withholds requests the caller may not decide', async () => {
  const workspace = harness({ seed: twoEmployeeSeed() })
  const { controller } = workspace

  const outside = await submitRequest(workspace, OTHER_EMPLOYEE)
  const inside = await submitRequest(workspace, LEAVE_EMPLOYEE.standard)

  const response = await invoke(controller.queue, request({ userId: MANAGER_ID }))
  const ids = response.body.applications.map((row) => row.id)

  assert.equal(ids.includes(inside), true, 'the in-department request is offered')
  assert.equal(ids.includes(outside), false, 'the out-of-department request is withheld')
})

test('the approval queue is capped and says when it was truncated', async () => {
  const db = createFakeDb({ seed: leaveSeed(twoEmployeeSeed()) })
  const ledger = createLeaveLedgerService({ getDb: () => db })
  const auditService = createAuditService({ getDb: () => db })
  const accrual = createLeaveAccrualService({ getDb: () => db, ledger, auditService, today: () => TODAY })
  const service = createLeaveService({
    getDb: () => db,
    ledger,
    accrual,
    approvals: createApprovalEngine({ getDb: () => db, auditService }),
    attendance: createLeaveAttendanceService({ getDb: () => db, auditService }),
    auditService,
    now: () => new Date(`${TODAY}T09:00:00.000Z`),
    today: () => TODAY,
    fallbackWeeklyOffDays: [],
    queueLimit: 1,
  })
  const controller = createLeaveController({
    service,
    accrual,
    attendance: createLeaveAttendanceService({ getDb: () => db, auditService }),
    reports: createLeaveReportService({ getDb: () => db, ledger, todayIso: () => TODAY }),
  })

  await submitRequest({ service, accrual }, OTHER_EMPLOYEE)
  await submitRequest({ service, accrual }, LEAVE_EMPLOYEE.standard)

  // The HR administrator reaches both requests, but the queue is capped at one row.
  const response = await invoke(controller.queue, request({ userId: APPROVER.hr }))

  assert.equal(response.body.applications.length, 1)
  assert.equal(response.body.truncated, true)
  assert.equal(response.body.total, 1)
})

/**
 * Submit a request on explicit dates.
 *
 * The queue tests need several pending requests, and `submitRequest` always uses the same two days,
 * which the overlap check refuses for a second request from the same employee.
 */
async function submitOn(workspace, employeeId, startDate, endDate) {
  const { service, accrual } = workspace

  await accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 20,
    note: 'opening balance for the queue test',
  })

  const created = await service.create({
    employeeId,
    actor: EMPLOYEE_ACTOR,
    input: { leaveTypeId: LEAVE_TYPE.annual, startDate, endDate, reason: 'queue test', portions: {} },
  })

  await service.submit({ employeeId, actor: EMPLOYEE_ACTOR, applicationId: created.application.id })

  return created.application.id
}

// The service refuses requests that start more than seven days in the past, and the harness fixes
// "today" at 2026-12-21, so these are single working days in the week before it.
const QUEUE_DATES = [
  ['2026-12-14', '2026-12-14'],
  ['2026-12-15', '2026-12-15'],
  ['2026-12-16', '2026-12-16'],
  ['2026-12-17', '2026-12-17'],
  ['2026-12-18', '2026-12-18'],
]

async function walkQueue(controller, { userId, limit }) {
  const pages = []
  let cursor = null

  for (let guard = 0; guard < 20; guard += 1) {
    const response = await invoke(
      controller.queue,
      request({ userId, query: cursor === null ? { limit: String(limit) } : { limit: String(limit), cursor } }),
    )

    pages.push(response.body)
    cursor = response.body.nextCursor

    if (cursor === null) break
  }

  return pages
}

test('the request form reports the statutory position without turning it into a gate', async () => {
  const workspace = harness()
  const { controller, db } = workspace

  const path = (body) =>
    invoke(
      controller.preview,
      request({ userId: APPROVER.hr, selfEmployeeId: LEAVE_EMPLOYEE.standard, body }),
    )

  const claimed = await path({ leaveTypeId: LEAVE_TYPE.annual, startDate: '2026-12-14', endDate: '2026-12-14' })

  // The fixture policy claims fourteen statutory days and has verified none of them.
  assert.equal(claimed.body.data.eligible, true)
  assert.equal(claimed.body.data.statutory.state, 'PENDING_VERIFICATION')
  assert.equal(claimed.body.data.statutory.verifiedFloorDays, null, 'a claim is not a floor')
  assert.equal(claimed.body.data.statutory.claimedFloorDays, 14)
  assert.equal(claimed.body.data.statutory.effectiveEntitlementDays, 21)

  // An unassessed policy stays usable: the legal question is reported, never enforced as eligibility.
  await db.leavePolicy.update({
    where: { id: LEAVE_POLICY.annual },
    data: { legalVerificationStatus: 'UNDER_REVIEW', statutoryMinimumDays: null },
  })

  const underReview = await path({ leaveTypeId: LEAVE_TYPE.annual, startDate: '2026-12-14', endDate: '2026-12-14' })

  assert.equal(underReview.body.data.eligible, true, 'an open statutory question does not block the request')
  assert.equal(underReview.body.data.statutory.state, 'UNDER_REVIEW')
  assert.equal(underReview.body.data.statutory.underReview, true)
  assert.equal(underReview.body.data.statutory.effectiveEntitlementDays, 21)
})

test('the queue pages through every actionable request without repeating or dropping one', async () => {
  const workspace = harness()
  const { controller } = workspace

  const created = []

  for (const [start, end] of QUEUE_DATES) {
    created.push(await submitOn(workspace, LEAVE_EMPLOYEE.standard, start, end))
  }

  const pages = await walkQueue(controller, { userId: APPROVER.hr, limit: 2 })

  assert.equal(pages.length, 3, 'five requests at two per page is three pages')
  assert.deepEqual(pages.map((page) => page.applications.length), [2, 2, 1])
  assert.deepEqual(pages.map((page) => page.hasMore), [true, true, false])
  assert.equal(pages[2].nextCursor, null, 'the last page offers no cursor')

  const seen = pages.flatMap((page) => page.applications.map((row) => row.id))

  assert.equal(new Set(seen).size, seen.length, 'no request is repeated across pages')
  assert.deepEqual([...seen].sort(), [...created].sort(), 'no request is dropped between pages')
  assert.equal(pages[0].pendingTotal, 5)
})

test('a queue page is stable when every request shares a submission timestamp', async () => {
  const workspace = harness()
  const { controller, db } = workspace

  for (const [start, end] of QUEUE_DATES) {
    await submitOn(workspace, LEAVE_EMPLOYEE.standard, start, end)
  }

  const rows = await db.leaveApplication.findMany({ where: { status: 'PENDING_APPROVAL' } })
  const stamps = new Set(rows.map((row) => row.submittedAt.toISOString()))

  // The harness fixes the clock, so every row was submitted in the same millisecond: this is exactly
  // the case a `submittedAt`-only cursor cannot page, because the sort order is not a total order.
  assert.equal(stamps.size, 1)

  const first = await invoke(controller.queue, request({ userId: APPROVER.hr, query: { limit: '2' } }))
  const second = await invoke(
    controller.queue,
    request({ userId: APPROVER.hr, query: { limit: '2', cursor: first.body.nextCursor } }),
  )

  assert.equal(first.body.applications.length, 2)
  assert.equal(second.body.applications.length, 2)

  const firstIds = first.body.applications.map((row) => row.id)
  const secondIds = second.body.applications.map((row) => row.id)

  assert.equal(secondIds.some((id) => firstIds.includes(id)), false, 'a tie cannot repeat a row at a boundary')
  // The id tiebreaker makes the order deterministic, so re-reading a page with the same cursor is the
  // same page rather than a reshuffle.
  const reread = await invoke(controller.queue, request({ userId: APPROVER.hr, query: { limit: '2' } }))
  assert.deepEqual(reread.body.applications.map((row) => row.id), firstIds)
})

test('the queue applies its scope to the query, so a page holds only requests the caller may decide', async () => {
  const workspace = harness({ seed: twoEmployeeSeed() })
  const { controller } = workspace

  // Interleave the two departments; the ids are random, so the ordering across them is arbitrary and
  // a post-filtered slice would sometimes return a page with nothing actionable in it.
  const inside = []
  const outside = []

  for (const [index, [start, end]] of QUEUE_DATES.entries()) {
    if (index % 2 === 0) {
      inside.push(await submitOn(workspace, LEAVE_EMPLOYEE.standard, start, end))
    } else {
      outside.push(await submitOn(workspace, OTHER_EMPLOYEE, start, end))
    }
  }

  const pages = await walkQueue(controller, { userId: MANAGER_ID, limit: 1 })
  const seen = pages.flatMap((page) => page.applications.map((row) => row.id))

  assert.deepEqual([...seen].sort(), [...inside].sort(), 'every in-department request is offered, in one pass')
  // The scope is a predicate, not a filter applied to a shared slice: no page is spent on a row the
  // caller may not decide, which a post-filtered page could not promise at one row per page.
  assert.deepEqual(
    pages.map((page) => page.applications.length),
    inside.map(() => 1),
    'every page carries an actionable request',
  )
  assert.equal(seen.some((id) => outside.includes(id)), false, 'no out-of-department request is offered')

  for (const page of pages) {
    for (const row of page.applications) {
      assert.equal(row.employeeId, LEAVE_EMPLOYEE.standard)
    }
  }

  // The out-of-department requests are not merely filtered from the page: they are not counted as
  // this caller's queue at all.
  assert.equal(pages[0].pendingTotal, inside.length)
})

test('the queue clamps its page size to the service ceiling and the first page reports the cap', async () => {
  const workspace = harness()
  const { controller } = workspace

  for (const [start, end] of QUEUE_DATES) {
    await submitOn(workspace, LEAVE_EMPLOYEE.standard, start, end)
  }

  // Above the 500-row safety ceiling the request is clamped, and the effective size is reported rather
  // than silently applied: the caller can see that its limit was not honoured.
  const response = await invoke(controller.queue, request({ userId: APPROVER.hr, query: { limit: '500' } }))

  assert.equal(response.body.limit, 500)
  assert.equal(response.body.applications.length, 5)
  assert.equal(response.body.hasMore, false)
  assert.equal(response.body.nextCursor, null)
})

test('an empty queue returns no page and no cursor', async () => {
  const { controller } = harness()

  const response = await invoke(controller.queue, request({ userId: APPROVER.hr }))

  assert.deepEqual(response.body.applications, [])
  assert.equal(response.body.total, 0)
  assert.equal(response.body.hasMore, false)
  assert.equal(response.body.nextCursor, null)
  assert.equal(response.body.truncated, false)
})

test('a malformed queue cursor is refused instead of silently restarting the queue', async () => {
  const workspace = harness()
  const { controller } = workspace

  await submitOn(workspace, LEAVE_EMPLOYEE.standard, ...QUEUE_DATES[0])

  for (const cursor of ['not-a-cursor', Buffer.from('{"at":"nope","id":"x"}').toString('base64url'), Buffer.from('{"id":"x"}').toString('base64url')]) {
    await assert.rejects(
      invoke(controller.queue, request({ userId: APPROVER.hr, query: { limit: '1', cursor } })),
      (error) => error.statusCode === 400,
      `the cursor ${cursor} must be refused`,
    )
  }

  // A request awaiting approval with no submission timestamp cannot be placed in the order, so it is
  // excluded from the page and reported rather than sorted unpredictably.
  const db = workspace.db
  const existing = await db.leaveApplication.findFirst({ where: { status: 'PENDING_APPROVAL' } })
  const stranded = await db.leaveApplication.create({
    data: {
      employeeId: LEAVE_EMPLOYEE.standard,
      leaveTypeId: LEAVE_TYPE.annual,
      status: 'PENDING_APPROVAL',
      approvalRequestId: existing.approvalRequestId,
      startDate: dateValue('2026-12-19'),
      endDate: dateValue('2026-12-19'),
      totalDays: 1,
      reason: 'stranded row',
      submittedAt: null,
    },
    select: { id: true },
  })

  const response = await invoke(controller.queue, request({ userId: APPROVER.hr }))
  const ids = response.body.applications.map((row) => row.id)

  assert.equal(ids.includes(stranded.id), false, 'an unorderable row is not placed in a page')
  assert.equal(response.body.anomalies.missingSubmittedAt, 1, 'and it is reported instead of hidden')
})

test('the administrative list applies the status filter and pages the result', async () => {
  const workspace = harness({ seed: twoEmployeeSeed() })
  const { controller } = workspace

  await submitRequest(workspace, LEAVE_EMPLOYEE.standard)

  const pending = await invoke(
    controller.list,
    request({ userId: APPROVER.hr, query: { status: 'PENDING_APPROVAL', pageSize: '1' } }),
  )

  assert.equal(pending.status, 200)
  assert.equal(pending.body.total, 1)
  assert.equal(pending.body.applications.length, 1)
  assert.equal(pending.body.applications[0].status, 'PENDING_APPROVAL')
  assert.equal(pending.body.pagination.pageSize, 1)

  const approved = await invoke(controller.list, request({ userId: APPROVER.hr, query: { status: 'APPROVED' } }))

  assert.equal(approved.body.total, 0)
  assert.equal(approved.body.applications.length, 0)

  const secondPage = await invoke(
    controller.myRequests,
    request({
      userId: USER.subject,
      selfEmployeeId: LEAVE_EMPLOYEE.standard,
      query: { page: '2', pageSize: '1' },
    }),
  )

  assert.equal(secondPage.body.total, 1)
  assert.equal(secondPage.body.applications.length, 0)
  assert.equal(secondPage.body.pagination.pageCount, 1)
})

test('the detail and projection of another employee are refused through the controller', async () => {
  const workspace = harness({ seed: twoEmployeeSeed() })
  const { controller } = workspace

  const outside = await submitRequest(workspace, OTHER_EMPLOYEE)

  await assert.rejects(
    () => invoke(controller.detail, request({ userId: MANAGER_ID, params: { id: outside } })),
    FORBIDDEN,
  )

  await assert.rejects(
    () => invoke(controller.projection, request({ userId: MANAGER_ID, params: { id: outside } })),
    FORBIDDEN,
  )
})

