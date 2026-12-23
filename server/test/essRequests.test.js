import assert from 'node:assert/strict'
import test from 'node:test'
import {
  STEP_STATE,
  approvalTotals,
  currentApprovalStep,
  describeApprovalSteps,
} from '../src/ess/approvalProgress.js'
import { createEssRequestsService } from '../src/services/essRequests.service.js'
import { WITHDRAWABLE_STATUSES } from '../src/services/leave.service.js'
import {
  EMPLOYEE,
  NOW,
  USER,
  attendanceApp,
  clockEventsOf,
  createAttendanceHarness,
} from './support/attendanceHarness.js'
import { approvalWorkflowRows, leaveTypeRow } from './support/leaveFixtures.js'
import { uuidFor } from './support/authorizationFixtures.js'
import { TEST_SESSION_COOKIE, withServer } from './support/http.js'

/**
 * ESS-04: My Requests — one list over leave applications and attendance corrections.
 *
 * The API is driven for real: the session principal is the employee's linked account, the
 * `requireOwnEmployee` guard resolves the employee from it, and the service reads the fake
 * database. Nothing here is a PostgreSQL integration test — no index, constraint or lock is
 * exercised, and the approval rows are the only workflow evidence that exists.
 */

const API = '/api/v1'

const OTHER = EMPLOYEE.b1
const LEAVE_TYPE = uuidFor('leave-type:annual')
const WORKFLOW = approvalWorkflowRows()
const RECORD = Object.freeze({
  own: uuidFor('attendance-record:ess-04-own'),
  ownOtherDay: uuidFor('attendance-record:ess-04-own-2'),
  otherEmployee: uuidFor('attendance-record:ess-04-other'),
})
const CORRECTION = Object.freeze({
  pending: uuidFor('correction:ess-04-pending'),
  rejected: uuidFor('correction:ess-04-rejected'),
  otherEmployee: uuidFor('correction:ess-04-other'),
})
const APPLICATION = Object.freeze({
  pending: uuidFor('leave-application:ess-04-pending'),
  approved: uuidFor('leave-application:ess-04-approved'),
  draft: uuidFor('leave-application:ess-04-draft'),
  otherEmployee: uuidFor('leave-application:ess-04-other'),
})
const APPROVAL = Object.freeze({
  pending: uuidFor('approval-request:ess-04-pending'),
  approved: uuidFor('approval-request:ess-04-approved'),
})

const dateColumn = (isoDate) => new Date(`${isoDate}T00:00:00.000Z`)

function recordRow({ id, employeeId, workDate, status = 'PRESENT' }) {
  return {
    id,
    employeeId,
    workDate: dateColumn(workDate),
    shiftId: null,
    scheduledStart: null,
    scheduledEnd: null,
    firstClockInAt: new Date(`${workDate}T08:55:00.000Z`),
    lastClockOutAt: new Date(`${workDate}T17:05:00.000Z`),
    workedMinutes: 490,
    breakMinutes: 60,
    lateMinutes: 0,
    earlyDepartureMinutes: 0,
    status,
    source: 'SYSTEM',
    isCorrected: false,
    remarks: null,
  }
}

function correctionRow(overrides = {}) {
  return {
    id: CORRECTION.pending,
    attendanceRecordId: RECORD.own,
    requestedByUserId: USER.subject,
    requestedClockIn: new Date('2026-12-16T09:30:00.000Z'),
    requestedClockOut: null,
    requestedStatus: null,
    reason: 'The bus was late and the punch missed',
    status: 'PENDING',
    reviewedByUserId: null,
    reviewedAt: null,
    reviewComment: null,
    appliedAt: null,
    createdAt: new Date('2026-12-17T10:00:00.000Z'),
    ...overrides,
  }
}

function applicationRow(overrides = {}) {
  return {
    id: APPLICATION.pending,
    applicationNumber: 'LV-2026-000101',
    employeeId: EMPLOYEE.a1,
    leaveTypeId: LEAVE_TYPE,
    leavePolicyId: null,
    startDate: dateColumn('2026-12-28'),
    endDate: dateColumn('2026-12-30'),
    totalDays: 3,
    entitlementUnit: 'DAYS',
    isRetrospective: false,
    reason: 'Family visit',
    contactDuringLeave: '+44 7700 900001',
    handoverToEmployeeId: null,
    status: 'PENDING_APPROVAL',
    approvalRequestId: APPROVAL.pending,
    documentAttachmentId: null,
    submittedAt: new Date('2026-12-18T09:00:00.000Z'),
    decidedAt: null,
    decidedByUserId: null,
    decisionComment: null,
    withdrawnAt: null,
    cancelledAt: null,
    cancellationReason: null,
    createdAt: new Date('2026-12-18T08:59:00.000Z'),
    ...overrides,
  }
}

/** The employee's own leave, corrections, approval workflow and records, plus another employee's. */
function essSeed() {
  return {
    leaveType: [leaveTypeRow({ id: LEAVE_TYPE, code: 'ANNUAL', name: 'Annual leave' })],
    leaveApplication: [
      applicationRow(),
      applicationRow({
        id: APPLICATION.approved,
        applicationNumber: 'LV-2026-000100',
        startDate: dateColumn('2026-12-14'),
        endDate: dateColumn('2026-12-15'),
        totalDays: 2,
        status: 'APPROVED',
        approvalRequestId: APPROVAL.approved,
        submittedAt: new Date('2026-12-10T09:00:00.000Z'),
        decidedAt: new Date('2026-12-11T14:30:00.000Z'),
        decidedByUserId: USER.other,
        decisionComment: 'Approved, enjoy the trip',
        createdAt: new Date('2026-12-10T08:00:00.000Z'),
      }),
      applicationRow({
        id: APPLICATION.draft,
        applicationNumber: 'LV-2026-000102',
        startDate: dateColumn('2027-01-05'),
        endDate: dateColumn('2027-01-06'),
        totalDays: 2,
        status: 'DRAFT',
        approvalRequestId: null,
        submittedAt: null,
        createdAt: new Date('2026-12-19T08:00:00.000Z'),
      }),
      // Another employee's request, which must never appear in this employee's list.
      applicationRow({
        id: APPLICATION.otherEmployee,
        applicationNumber: 'LV-2026-000103',
        employeeId: OTHER,
        status: 'PENDING_APPROVAL',
        approvalRequestId: null,
        createdAt: new Date('2026-12-20T08:00:00.000Z'),
      }),
    ],
    approvalWorkflow: [WORKFLOW.workflow],
    approvalWorkflowStep: WORKFLOW.steps,
    approvalRequest: [
      {
        id: APPROVAL.pending,
        workflowId: WORKFLOW.workflow.id,
        subjectType: 'LEAVE_APPLICATION',
        subjectId: APPLICATION.pending,
        requestedByUserId: USER.subject,
        status: 'PENDING',
        currentStepSequence: 1,
        submittedAt: new Date('2026-12-18T09:00:00.000Z'),
        dueAt: null,
        completedAt: null,
        summary: 'Annual leave, 3 days',
      },
      {
        id: APPROVAL.approved,
        workflowId: WORKFLOW.workflow.id,
        subjectType: 'LEAVE_APPLICATION',
        subjectId: APPLICATION.approved,
        requestedByUserId: USER.subject,
        status: 'APPROVED',
        currentStepSequence: 2,
        submittedAt: new Date('2026-12-10T09:00:00.000Z'),
        dueAt: null,
        completedAt: new Date('2026-12-11T14:30:00.000Z'),
        summary: 'Annual leave, 2 days',
      },
    ],
    approvalAction: [
      {
        id: uuidFor('approval-action:ess-04-head'),
        approvalRequestId: APPROVAL.approved,
        stepId: WORKFLOW.steps[0].id,
        actorUserId: USER.other,
        decision: 'APPROVE',
        comment: 'Fine by me',
        actedAt: new Date('2026-12-11T09:00:00.000Z'),
      },
      {
        id: uuidFor('approval-action:ess-04-hr'),
        approvalRequestId: APPROVAL.approved,
        stepId: WORKFLOW.steps[1].id,
        actorUserId: USER.other,
        decision: 'APPROVE',
        comment: null,
        actedAt: new Date('2026-12-11T14:30:00.000Z'),
      },
    ],
    leaveApplicationDay: [
      {
        id: uuidFor('leave-day:ess-04-1'),
        leaveApplicationId: APPLICATION.pending,
        leaveDate: dateColumn('2026-12-28'),
        dayPortion: 'FULL_DAY',
        days: 1,
        isWorkingDay: true,
      },
      {
        id: uuidFor('leave-day:ess-04-2'),
        leaveApplicationId: APPLICATION.pending,
        leaveDate: dateColumn('2026-12-29'),
        dayPortion: 'FULL_DAY',
        days: 1,
        isWorkingDay: true,
      },
    ],
    leaveApplicationStatusHistory: [
      {
        id: uuidFor('leave-history:ess-04-1'),
        leaveApplicationId: APPLICATION.pending,
        fromStatus: 'DRAFT',
        toStatus: 'SUBMITTED',
        actorUserId: USER.subject,
        note: 'Submitted by the employee',
        occurredAt: new Date('2026-12-18T09:00:00.000Z'),
      },
      {
        id: uuidFor('leave-history:ess-04-2'),
        leaveApplicationId: APPLICATION.pending,
        fromStatus: 'SUBMITTED',
        toStatus: 'PENDING_APPROVAL',
        actorUserId: null,
        note: null,
        occurredAt: new Date('2026-12-18T09:00:01.000Z'),
      },
    ],
    attendanceRecord: [
      recordRow({ id: RECORD.own, employeeId: EMPLOYEE.a1, workDate: '2026-12-16' }),
      recordRow({ id: RECORD.ownOtherDay, employeeId: EMPLOYEE.a1, workDate: '2026-12-17' }),
      recordRow({ id: RECORD.otherEmployee, employeeId: OTHER, workDate: '2026-12-16' }),
    ],
    attendanceCorrection: [
      correctionRow(),
      correctionRow({
        id: CORRECTION.rejected,
        attendanceRecordId: RECORD.ownOtherDay,
        status: 'REJECTED',
        reviewedByUserId: USER.other,
        reviewedAt: new Date('2026-12-18T11:00:00.000Z'),
        reviewComment: 'The shift record looks right',
        createdAt: new Date('2026-12-17T12:00:00.000Z'),
      }),
      correctionRow({
        id: CORRECTION.otherEmployee,
        attendanceRecordId: RECORD.otherEmployee,
        requestedByUserId: USER.other,
        createdAt: new Date('2026-12-20T09:00:00.000Z'),
      }),
    ],
  }
}

/** The real routes, guards and services over the fake database, speaking as the employee. */
function createHarness({ extra = {}, employees } = {}) {
  const harness = createAttendanceHarness({ employees, extra: { ...essSeed(), ...extra } })

  const requests = createEssRequestsService({
    db: harness.db,
    corrections: harness.attendanceCorrection,
  })
  const app = attendanceApp(harness, {
    userId: USER.subject,
    services: { essRequests: requests },
  })

  return { ...harness, requests, app }
}

async function getJson(baseUrl, path, { cookie = TEST_SESSION_COOKIE } = {}) {
  const response = await fetch(`${baseUrl}${API}${path}`, {
    headers: cookie === null ? {} : { cookie },
  })

  return { status: response.status, body: await response.json() }
}

/** Every UUID anywhere in a payload. */
function uuidsIn(payload) {
  const serialised = JSON.stringify(payload)
  return [...new Set(serialised.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [])]
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ---------------------------------------------------------------- the merged list

test('GET /ess/requests refuses an unauthenticated caller', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const response = await getJson(baseUrl, '/ess/requests', { cookie: null })

    assert.equal(response.status, 401)
    assert.deepEqual(response.body, { success: false, message: 'Authentication required' })
  })
})

test('the list carries leave applications and attendance corrections, newest first', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const { status, body } = await getJson(baseUrl, '/ess/requests')

    assert.equal(status, 200)
    const types = body.data.requests.map((request) => request.type)

    assert.deepEqual(types, ['leave', 'leave', 'correction', 'correction', 'leave'])
    assert.equal(body.data.pagination.total, 5)
    assert.equal(body.data.pagination.page, 1)
    assert.equal(body.data.pagination.pageSize, 20)
    assert.equal(body.data.pagination.hasNextPage, false)
  })
})

test('each request keeps its own module status and reference', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const { body } = await getJson(baseUrl, '/ess/requests')
    const leave = body.data.requests.find((request) => request.reference === 'LV-2026-000101')
    const correction = body.data.requests.find(
      (request) => request.type === 'correction' && request.status === 'PENDING',
    )

    assert.equal(leave.status, 'PENDING_APPROVAL')
    assert.equal(leave.reference, 'LV-2026-000101')
    assert.equal(leave.startDate, '2026-12-28')
    assert.equal(leave.endDate, '2026-12-30')
    assert.equal(leave.totalDays, 3)
    assert.equal(leave.approval.status, 'PENDING')
    assert.equal(leave.approval.currentStep.sequence, 1)
    assert.equal(leave.approval.currentStep.name, 'Department head review')
    assert.equal(leave.canWithdraw, true)
    assert.equal(leave.leaveType.code, 'ANNUAL')
    assert.equal(leave.submittedAt, '2026-12-18T09:00:00.000Z')

    // A correction has no human reference and no workflow: its work date identifies it.
    assert.equal(correction.status, 'PENDING')
    assert.equal(correction.reference, null)
    assert.equal(correction.workDate, '2026-12-16')
    assert.equal(correction.approval, null)
    assert.equal(correction.canWithdraw, true)
  })
})

test('an approver’s identity is never part of the answer', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const { body } = await getJson(baseUrl, '/ess/requests')

    for (const request of body.data.requests) {
      assert.equal(Object.hasOwn(request, 'decidedByUserId'), false)
      assert.equal(Object.hasOwn(request, 'requestedByUserId'), false)
      assert.equal(Object.hasOwn(request, 'reviewedByUserId'), false)
      assert.equal(Object.hasOwn(request, 'approvalRequestId'), false)
      assert.equal(Object.hasOwn(request, 'employeeId'), false)
    }

    // The only identifiers in the payload are the request keys the detail route needs, and no
    // other employee's account or record id leaks in beside them.
    const allowed = new Set([
      APPLICATION.pending,
      APPLICATION.approved,
      APPLICATION.draft,
      CORRECTION.pending,
      CORRECTION.rejected,
    ])
    const present = uuidsIn(body.data)

    assert.ok(present.length > 0, 'the list carries the keys of the requests it returned')
    for (const id of present) {
      assert.ok(allowed.has(id), `an unexpected identifier reached the payload: ${id}`)
    }
  })
})

test('one employee never sees another employee’s requests', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const { body } = await getJson(baseUrl, '/ess/requests')
    const ids = body.data.requests.map((request) => request.requestId)

    assert.equal(ids.includes(APPLICATION.otherEmployee), false)
    assert.equal(ids.includes(CORRECTION.otherEmployee), false)
    assert.equal(body.data.pagination.total, 5)
  })
})

test('a status filter applies only to the vocabulary that defines it', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const corrections = await getJson(baseUrl, '/ess/requests?status=PENDING')
    assert.deepEqual(
      corrections.body.data.requests.map((request) => request.type),
      ['correction'],
    )

    const leaveOnly = await getJson(baseUrl, '/ess/requests?type=leave')
    assert.deepEqual(
      leaveOnly.body.data.requests.map((request) => request.type),
      ['leave', 'leave', 'leave'],
    )
    assert.equal(leaveOnly.body.data.pagination.total, 3)

    // `PENDING` is a correction status. Asking for it among leave applications selects nothing
    // rather than failing, because the filter is a union across two vocabularies.
    const impossible = await getJson(baseUrl, '/ess/requests?type=leave&status=PENDING')
    assert.equal(impossible.status, 200)
    assert.deepEqual(impossible.body.data.requests, [])
    assert.equal(impossible.body.data.pagination.total, 0)
  })
})

test('the range filter matches overlapping leave and corrections by work date', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const range = await getJson(baseUrl, '/ess/requests?from=2026-12-16&to=2026-12-16')
    const requests = range.body.data.requests

    assert.deepEqual(
      requests.map((request) => request.type),
      ['correction'],
    )

    const leaveRange = await getJson(baseUrl, '/ess/requests?from=2026-12-29&to=2027-01-06')
    assert.deepEqual(
      leaveRange.body.data.requests.map((request) => request.reference),
      ['LV-2026-000102', 'LV-2026-000101'],
    )
  })
})

test('pagination walks the merged list without repeating or skipping a request', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const first = await getJson(baseUrl, '/ess/requests?pageSize=2&page=1')
    const second = await getJson(baseUrl, '/ess/requests?pageSize=2&page=2')
    const third = await getJson(baseUrl, '/ess/requests?pageSize=2&page=3')

    assert.equal(first.body.data.pagination.total, 5)
    assert.equal(first.body.data.pagination.totalPages, 3)
    assert.equal(first.body.data.pagination.hasNextPage, true)
    assert.equal(first.body.data.pagination.hasPreviousPage, false)
    assert.equal(second.body.data.pagination.hasPreviousPage, true)
    assert.equal(third.body.data.pagination.hasNextPage, false)

    const ids = [
      ...first.body.data.requests,
      ...second.body.data.requests,
      ...third.body.data.requests,
    ].map((request) => request.requestId)

    assert.equal(new Set(ids).size, 5)
  })
})

test('the list refuses a page beyond the window it can merge', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const { status, body } = await getJson(baseUrl, '/ess/requests?page=51&pageSize=100')

    assert.equal(status, 400)
    assert.equal(body.success, false)
    assert.equal(body.details[0].field, 'page')
  })
})

test('an unknown type or status is a validation error', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const type = await getJson(baseUrl, '/ess/requests?type=holiday')
    assert.equal(type.status, 400)

    const status = await getJson(baseUrl, '/ess/requests?status=DONE')
    assert.equal(status.status, 400)

    const range = await getJson(baseUrl, '/ess/requests?from=2026-12-31&to=2026-12-01')
    assert.equal(range.status, 400)
  })
})

// ---------------------------------------------------------------- one request

test('a leave detail reports days, timeline and approval steps without names', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const { status, body } = await getJson(
      baseUrl,
      `/ess/requests/leave/${APPLICATION.pending}`,
    )

    assert.equal(status, 200)
    assert.equal(body.data.type, 'leave')
    assert.equal(body.data.reference, 'LV-2026-000101')
    assert.equal(body.data.leaveType.code, 'ANNUAL')
    assert.deepEqual(
      body.data.days.map((day) => day.date),
      ['2026-12-28', '2026-12-29'],
    )
    assert.deepEqual(
      body.data.history.map((entry) => entry.toStatus),
      ['SUBMITTED', 'PENDING_APPROVAL'],
    )
    assert.deepEqual(
      body.data.approval.steps.map((step) => [step.sequence, step.state]),
      [
        [1, STEP_STATE.CURRENT],
        [2, STEP_STATE.PENDING],
      ],
    )
    for (const step of body.data.approval.steps) {
      assert.equal(Object.hasOwn(step, 'actorUserId'), false)
      assert.equal(Object.hasOwn(step, 'id'), false)
    }
  })
})

test('an approved leave shows its completed steps', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const { body } = await getJson(baseUrl, `/ess/requests/leave/${APPLICATION.approved}`)

    assert.equal(body.data.status, 'APPROVED')
    assert.equal(body.data.canWithdraw, false)
    assert.equal(body.data.decisionComment, 'Approved, enjoy the trip')
    assert.deepEqual(
      body.data.approval.steps.map((step) => step.state),
      [STEP_STATE.APPROVED, STEP_STATE.APPROVED],
    )
    assert.equal(body.data.approval.status, 'APPROVED')
  })
})

test('a correction detail reports its request, decision and work date', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const rejected = await getJson(baseUrl, `/ess/requests/correction/${CORRECTION.rejected}`)

    assert.equal(rejected.status, 200)
    assert.equal(rejected.body.data.status, 'REJECTED')
    assert.equal(rejected.body.data.workDate, '2026-12-17')
    assert.equal(rejected.body.data.reviewComment, 'The shift record looks right')
    assert.equal(rejected.body.data.canWithdraw, false)
    assert.equal(rejected.body.data.approval, null)
    assert.equal(Object.hasOwn(rejected.body.data, 'reviewedByUserId'), false)
  })
})

test('another employee’s request is reported as missing, never as forbidden', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const leave = await getJson(baseUrl, `/ess/requests/leave/${APPLICATION.otherEmployee}`)
    const correction = await getJson(
      baseUrl,
      `/ess/requests/correction/${CORRECTION.otherEmployee}`,
    )

    assert.equal(leave.status, 404)
    assert.equal(correction.status, 404)
    assert.deepEqual(leave.body, { success: false, message: 'Request not found' })
    assert.deepEqual(correction.body, { success: false, message: 'Correction not found' })
  })
})

test('an unknown identifier and an unknown type are refused', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const missing = await getJson(baseUrl, `/ess/requests/leave/${uuidFor('leave-application:nope')}`)
    assert.equal(missing.status, 404)

    const type = await getJson(baseUrl, `/ess/requests/holiday/${APPLICATION.pending}`)
    assert.equal(type.status, 400)
  })
})

test('the self-service request surface offers no write route', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    for (const [method, path] of [
      ['POST', '/ess/requests'],
      ['PATCH', `/ess/requests/leave/${APPLICATION.pending}`],
      ['POST', `/ess/requests/correction/${CORRECTION.pending}/cancel`],
    ]) {
      const response = await fetch(`${baseUrl}${API}${path}`, {
        method,
        headers: { cookie: TEST_SESSION_COOKIE, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })

      assert.equal(response.status, 404, `${method} ${path}`)
    }
  })
})

test('a terminated employee still reads their requests, and a withdrawal stays refused elsewhere', async () => {
  const harness = createHarness({
    employees: [
      {
        id: EMPLOYEE.a1,
        employmentStatusId: uuidFor('employment-status:terminal'),
        terminationDate: dateColumn('2026-12-01'),
      },
    ],
  })

  await withServer(harness.app, async (baseUrl) => {
    const { status, body } = await getJson(baseUrl, '/ess/requests')

    assert.equal(status, 200)
    assert.equal(body.data.requests.length, 5)
    // Reading is never the write path: a terminated employee is told their history, and the
    // withdraw control is still offered only where the module would accept it.
    assert.equal(
      body.data.requests.every((request) => request.canWithdraw === (request.status === 'PENDING' || request.status === 'DRAFT' || request.status === 'PENDING_APPROVAL')),
      true,
    )
  })
})

test('reading a request writes no audit row', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    await getJson(baseUrl, '/ess/requests')
    await getJson(baseUrl, `/ess/requests/leave/${APPLICATION.pending}`)
  })

  assert.deepEqual(harness.db.$store.auditLog, [])
  assert.deepEqual(clockEventsOf(harness.db, EMPLOYEE.a1), [])
})

// ---------------------------------------------------------------- the withdraw rule

test('the withdraw flag comes from the rule the withdraw path enforces', async () => {
  assert.deepEqual([...WITHDRAWABLE_STATUSES], ['DRAFT', 'PENDING_APPROVAL'])

  const harness = createHarness()
  const employee = await harness.selfEmployee()

  const result = await harness.requests.list({ employee, query: {} })
  const byReference = new Map(
    result.requests
      .filter((request) => request.type === 'leave')
      .map((request) => [request.reference, request]),
  )

  assert.equal(byReference.get('LV-2026-000101').canWithdraw, true)
  assert.equal(byReference.get('LV-2026-000102').canWithdraw, true)
  assert.equal(byReference.get('LV-2026-000100').canWithdraw, false)
})

// ---------------------------------------------------------------- approval progress

const steps = [
  { id: 'step-1', sequence: 1, name: 'Department head review', minApprovals: 1 },
  { id: 'step-2', sequence: 2, name: 'HR confirmation', minApprovals: 2 },
]

test('approval progress reports the current step and the ones ahead', () => {
  const described = describeApprovalSteps({
    steps,
    actions: [],
    request: { status: 'PENDING', currentStepSequence: 1 },
  })

  assert.deepEqual(
    described.map((step) => step.state),
    [STEP_STATE.CURRENT, STEP_STATE.PENDING],
  )
  assert.equal(currentApprovalStep(described).name, 'Department head review')
  assert.deepEqual(approvalTotals(described), { done: 0, total: 2 })
})

test('a step needs its full signature count before it counts as approved', () => {
  const partial = describeApprovalSteps({
    steps,
    actions: [
      { stepId: 'step-1', decision: 'APPROVE' },
      { stepId: 'step-2', decision: 'APPROVE' },
    ],
    request: { status: 'IN_PROGRESS', currentStepSequence: 2 },
  })

  assert.deepEqual(
    partial.map((step) => [step.state, step.approvals, step.required]),
    [
      [STEP_STATE.APPROVED, 1, 1],
      [STEP_STATE.CURRENT, 1, 2],
    ],
  )
})

test('a rejection stops the steps after it and a completed request is fully approved', () => {
  const rejected = describeApprovalSteps({
    steps,
    actions: [
      { stepId: 'step-1', decision: 'APPROVE' },
      { stepId: 'step-2', decision: 'REJECT' },
    ],
    request: { status: 'REJECTED', currentStepSequence: 2 },
  })

  assert.deepEqual(
    rejected.map((step) => step.state),
    [STEP_STATE.APPROVED, STEP_STATE.REJECTED],
  )

  const cancelled = describeApprovalSteps({
    steps,
    actions: [],
    request: { status: 'CANCELLED', currentStepSequence: 1 },
  })

  assert.deepEqual(
    cancelled.map((step) => step.state),
    [STEP_STATE.NOT_REACHED, STEP_STATE.NOT_REACHED],
  )

  const approved = describeApprovalSteps({
    steps,
    actions: [{ stepId: 'step-1', decision: 'APPROVE' }],
    request: { status: 'APPROVED', currentStepSequence: 2 },
  })

  assert.deepEqual(
    approved.map((step) => step.state),
    [STEP_STATE.APPROVED, STEP_STATE.APPROVED],
  )
})

test('a request with no workflow reports no steps', () => {
  assert.deepEqual(describeApprovalSteps({ steps: [], actions: [], request: null }), [])
  assert.equal(currentApprovalStep([]), null)
})

test('no approval payload carries an actor identifier', () => {
  const described = describeApprovalSteps({
    steps,
    actions: [{ stepId: 'step-1', decision: 'APPROVE', actorUserId: USER.other }],
    request: { status: 'IN_PROGRESS', currentStepSequence: 2 },
  })

  for (const step of described) {
    for (const value of Object.values(step)) {
      assert.equal(UUID.test(String(value)), false, 'no identifier in a step')
    }
  }

  assert.deepEqual(Object.keys(described[0]).sort(), [
    'approvals',
    'name',
    'required',
    'sequence',
    'state',
  ])
})

test('the clock the harness froze is still the one the request list ran on', () => {
  // A guard: these tests assume a frozen clock, and a wall-clock read would make the range
  // assertions above time-dependent.
  assert.equal(NOW.toISOString(), '2026-12-21T08:00:00.000Z')
})
