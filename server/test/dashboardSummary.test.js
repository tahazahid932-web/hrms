import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import {
  DASHBOARD_SECTION,
  SECTION_OMISSION,
  SECTION_PERMISSION,
  createDashboardService,
} from '../src/services/dashboard.service.js'
import { ForbiddenError } from '../src/utils/AppError.js'
import { withServer } from './support/http.js'
import { BRANCH, DEPARTMENT, USER, assignmentRow, roleRow } from './support/authorizationFixtures.js'
import {
  EMPLOYEE,
  EMPLOYEE_READ,
  createEmployeeHarness,
  employeeRow,
  scopedEmployeeAccess,
} from './support/employeeFixtures.js'
import { APPROVER } from './support/leaveFixtures.js'

/**
 * `GET /dashboard/summary`.
 *
 * The value of this endpoint is what it refuses to say, so most assertions are about omissions: a
 * section the account may not see must be absent with a reason, and an empty result must never be
 * presented as a missing one.
 *
 * The workforce section runs the real employee service over the fake database, so the number under
 * test is the one `GET /employees` would report to the same caller. The leave queue's own
 * arithmetic is covered by `leaveQueuePrecision.test.js`; here a double stands in for that read so
 * the dashboard's gating and shape can be tested without a leave calendar.
 */

const TODAY = '2026-12-21'
const GENERATED_AT = `${TODAY}T09:00:00.000Z`
const LEAVE_APPROVE = SECTION_PERMISSION[DASHBOARD_SECTION.LEAVE]

/** Four employees: two reachable through department A1, one in branch B, one deleted. */
const EMPLOYEES = [
  employeeRow(),
  employeeRow({
    id: EMPLOYEE.a1child,
    employeeNumber: 'EMP-0002',
    workEmail: 'grace@example.com',
    departmentId: DEPARTMENT.a1child,
  }),
  employeeRow({
    id: EMPLOYEE.b1,
    employeeNumber: 'EMP-0003',
    workEmail: 'alan@example.com',
    branchId: BRANCH.b,
    departmentId: DEPARTMENT.b1,
  }),
  employeeRow({
    id: EMPLOYEE.deleted,
    employeeNumber: 'EMP-0004',
    workEmail: 'gone@example.com',
    deletedAt: new Date('2026-12-01T00:00:00.000Z'),
  }),
]

function stubLeave({ pendingTotal = 4, error = null } = {}) {
  const calls = []
  return {
    calls,
    async pendingFor(input) {
      calls.push(input)
      if (error !== null) throw error
      return { pendingTotal }
    },
  }
}

/** The attendance report, reduced to the fields the dashboard reads. */
function stubAttendance({ records = 0, byStatus = {}, error = null } = {}) {
  const calls = []
  return {
    calls,
    async summary(query, context) {
      calls.push({ query, context })
      if (error !== null) throw error
      return {
        from: query.from,
        to: query.to,
        groupBy: query.groupBy ?? 'status',
        totals: { records, workedMinutes: 0 },
        byStatus,
        groups: [],
        daily: [],
      }
    },
  }
}

/** Any service that answers a paginated queue; only the total is read. */
function stubQueue(method, { total = 0, error = null } = {}) {
  const calls = []
  return {
    calls,
    async [method](...args) {
      calls.push(args)
      if (error !== null) throw error
      return { data: [], requests: [], pagination: { total } }
    },
  }
}

function stubLiability({ periodYear = 2026, balances = 0, availableDays = 0, error = null } = {}) {
  const calls = []
  return {
    calls,
    async liability(input) {
      calls.push(input)
      if (error !== null) throw error
      return {
        periodYear,
        boundary: 'QUANTITY_ONLY',
        rows: Array.from({ length: balances }, (_, index) => ({ employeeId: `employee-${index}` })),
        totalDays: availableDays,
      }
    },
  }
}

/** The approver's grant: `leave.approve` at global scope, and nothing else. */
function leaveAccess({ userId = APPROVER.hr } = {}) {
  return {
    roles: [roleRow({ code: 'LEAVE_APPROVER', priority: 100 })],
    grants: [['LEAVE_APPROVER', LEAVE_APPROVE]],
    assignments: [
      assignmentRow({ userId, roleCode: 'LEAVE_APPROVER', scopeType: 'GLOBAL' }),
    ],
  }
}

function harness({
  access = null,
  employees = EMPLOYEES,
  leave = stubLeave(),
  attendance = stubAttendance(),
  corrections = stubQueue('queue'),
  cancellations = stubQueue('listForReview'),
  profileChanges = stubQueue('listForReview'),
  leaveReports = stubLiability(),
  now = () => new Date(GENERATED_AT),
  logger = { warn() {} },
} = {}) {
  const employeeHarness = createEmployeeHarness({ ...(access ?? {}), employees })

  return {
    ...employeeHarness,
    leave,
    attendance,
    corrections,
    cancellations,
    profileChanges,
    leaveReports,
    service: createDashboardService({
      authorization: employeeHarness.authz,
      employees: employeeHarness.employees,
      leave,
      attendance,
      corrections,
      cancellations,
      profileChanges,
      leaveReports,
      now,
      logger,
    }),
  }
}

function sectionOf(summary, key) {
  return summary.sections.find((section) => section.key === key)
}

test('an account with no permissions receives every section, none of them with data', async () => {
  const { service, attendance, corrections, cancellations, profileChanges, leaveReports } = harness()

  const summary = await service.summary({ userId: USER.subject })

  assert.equal(summary.generatedAt, GENERATED_AT)
  assert.deepEqual(
    summary.sections.map((section) => section.key),
    [
      DASHBOARD_SECTION.WORKFORCE,
      DASHBOARD_SECTION.ATTENDANCE_TODAY,
      DASHBOARD_SECTION.LEAVE,
      DASHBOARD_SECTION.LEAVE_CANCELLATIONS,
      DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS,
      DASHBOARD_SECTION.PROFILE_CHANGES,
      DASHBOARD_SECTION.LEAVE_BALANCES,
    ],
    'the order is fixed, so a client can render without sorting',
  )

  for (const { key } of summary.sections) {
    const section = sectionOf(summary, key)
    const expected = {
      key,
      permission: SECTION_PERMISSION[key],
      included: false,
      reason: SECTION_OMISSION.PERMISSION_NOT_HELD,
    }

    assert.deepEqual(section, expected)
    assert.equal('data' in section, false, 'an omitted section carries no values at all')
  }

  assert.deepEqual(
    [attendance.calls, corrections.calls, cancellations.calls, profileChanges.calls, leaveReports.calls],
    [[], [], [], [], []],
    'a section the account may not see is never read',
  )
})

test('a global employee.read reports every live employee, and nothing else', async () => {
  const { service, leave } = harness({
    access: scopedEmployeeAccess({ scopeType: 'GLOBAL', permissions: [EMPLOYEE_READ] }),
  })

  const summary = await service.summary({ userId: USER.subject })
  const workforce = sectionOf(summary, DASHBOARD_SECTION.WORKFORCE)

  assert.equal(workforce.included, true)
  assert.deepEqual(workforce.data, { employees: 3 }, 'the deleted employee is not counted')
  assert.equal(sectionOf(summary, DASHBOARD_SECTION.LEAVE).included, false)
  assert.deepEqual(leave.calls, [], 'a section the account may not see is never read')
})

test('a department grant counts only the employees it reaches', async () => {
  const { service } = harness({
    access: scopedEmployeeAccess({
      scopeType: 'DEPARTMENT',
      departmentId: DEPARTMENT.a1,
      permissions: [EMPLOYEE_READ],
    }),
  })

  const summary = await service.summary({ userId: USER.subject })

  assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.WORKFORCE).data, { employees: 2 })
})

test('a grant whose scope reaches nobody reports zero rather than omitting the section', async () => {
  const { service } = harness({
    access: scopedEmployeeAccess({
      scopeType: 'DEPARTMENT',
      departmentId: DEPARTMENT.b1,
      permissions: [EMPLOYEE_READ],
    }),
    employees: [employeeRow({ id: EMPLOYEE.a1 })],
  })

  const summary = await service.summary({ userId: USER.subject })
  const workforce = sectionOf(summary, DASHBOARD_SECTION.WORKFORCE)

  assert.equal(workforce.included, true, 'the permission is held, so the section is included')
  assert.deepEqual(workforce.data, { employees: 0 }, 'and the server stands behind the zero')
})

test('an approver sees the queue count and not the directory', async () => {
  const leave = stubLeave({ pendingTotal: 7 })
  const { service } = harness({ access: leaveAccess(), leave })

  const summary = await service.summary({ userId: APPROVER.hr })

  assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.LEAVE), {
    key: DASHBOARD_SECTION.LEAVE,
    permission: LEAVE_APPROVE,
    included: true,
    data: { pendingApprovals: 7 },
  })
  assert.equal(sectionOf(summary, DASHBOARD_SECTION.WORKFORCE).included, false)
  assert.deepEqual(leave.calls, [{ user: { userId: APPROVER.hr }, limit: 1 }])
})

test('a service that refuses is reported, not raised', async () => {
  const { service } = harness({
    access: {
      roles: [roleRow({ code: 'HR_TEAM', priority: 100 })],
      grants: [
        ['HR_TEAM', EMPLOYEE_READ],
        ['HR_TEAM', LEAVE_APPROVE],
      ],
      assignments: [assignmentRow({ roleCode: 'HR_TEAM', scopeType: 'GLOBAL' })],
    },
    leave: stubLeave({ error: new ForbiddenError() }),
  })

  const summary = await service.summary({ userId: USER.subject })

  assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.WORKFORCE), {
    key: DASHBOARD_SECTION.WORKFORCE,
    permission: EMPLOYEE_READ,
    included: true,
    data: { employees: 3 },
  })
  assert.deepEqual(
    sectionOf(summary, DASHBOARD_SECTION.LEAVE),
    {
      key: DASHBOARD_SECTION.LEAVE,
      permission: LEAVE_APPROVE,
      included: false,
      reason: SECTION_OMISSION.FORBIDDEN,
    },
    'one refused panel does not blank the dashboard',
  )
})

test('an unexpected failure is contained to its section and its message stays internal', async () => {
  const warnings = []
  const employeeHarness = createEmployeeHarness({
    ...scopedEmployeeAccess({
      scopeType: 'GLOBAL',
      permissions: [EMPLOYEE_READ, LEAVE_APPROVE],
    }),
    employees: EMPLOYEES,
  })

  const service = createDashboardService({
    authorization: employeeHarness.authz,
    employees: {
      async list() {
        throw new Error('connection reset by peer')
      },
    },
    leave: stubLeave({ pendingTotal: 2 }),
    now: () => new Date(GENERATED_AT),
    logger: { warn: (message) => warnings.push(message) },
  })

  const summary = await service.summary({ userId: USER.subject })

  assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.WORKFORCE), {
    key: DASHBOARD_SECTION.WORKFORCE,
    permission: EMPLOYEE_READ,
    included: false,
    reason: SECTION_OMISSION.UNAVAILABLE,
  })
  assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.LEAVE).data, { pendingApprovals: 2 })
  assert.equal(warnings.length, 1)
  assert.equal(
    JSON.stringify(summary).includes('connection reset by peer'),
    false,
    'the internal message does not reach the client',
  )
})

test('the route answers a session and refuses an anonymous caller', async () => {
  const employeeHarness = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'GLOBAL', permissions: [EMPLOYEE_READ] }),
    employees: EMPLOYEES,
  })

  const app = createApp({
    services: {
      auth: {
        async resolveSession() {
          return {
            user: {
              id: USER.subject,
              email: 'subject@example.com',
              username: 'subject',
              accountType: 'EMPLOYEE',
              mustChangePassword: false,
              lastLoginAt: null,
            },
            session: { id: '00000000-0000-4000-8000-0000000000bb', userId: USER.subject },
          }
        },
      },
      authorization: employeeHarness.authz,
      dashboard: createDashboardService({
        authorization: employeeHarness.authz,
        employees: employeeHarness.employees,
        leave: stubLeave({ pendingTotal: 3 }),
        attendance: stubAttendance(),
        corrections: stubQueue('queue'),
        cancellations: stubQueue('listForReview'),
        profileChanges: stubQueue('listForReview'),
        leaveReports: stubLiability(),
        now: () => new Date(GENERATED_AT),
      }),
    },
  })

  await withServer(app, async (baseUrl) => {
    const anonymous = await fetch(`${baseUrl}/api/v1/dashboard/summary`)
    assert.equal(anonymous.status, 401)
    assert.deepEqual(await anonymous.json(), {
      success: false,
      message: 'Authentication required',
    })

    const response = await fetch(`${baseUrl}/api/v1/dashboard/summary`, {
      headers: { cookie: 'sw_session=test-session' },
    })
    assert.equal(response.status, 200)

    const body = await response.json()
    assert.equal(body.success, true)
    assert.deepEqual(Object.keys(body.data).sort(), ['generatedAt', 'sections'])
    assert.deepEqual(body.data.sections[0], {
      key: DASHBOARD_SECTION.WORKFORCE,
      permission: EMPLOYEE_READ,
      included: true,
      data: { employees: 3 },
    })
    assert.equal(body.data.sections[1].included, false)
  })
})

// ---------------------------------------------------------------- the phase 4 sections

/**
 * One permission, one section.
 *
 * The table is the contract: a section is reported exactly when its own permission is held, and the
 * other six are then omitted with a reason. Iterating it means a new section cannot be added with a
 * permission nobody can hold, or with another section's permission.
 */
test('each section appears exactly when its own permission is held, and never otherwise', async () => {
  for (const [key, permission] of Object.entries(SECTION_PERMISSION)) {
    const { service } = harness({
      access: scopedEmployeeAccess({ scopeType: 'GLOBAL', permissions: [permission] }),
    })

    const summary = await service.summary({ userId: USER.subject })
    const included = summary.sections.filter((section) => section.included === true)

    assert.deepEqual(included.map((section) => section.key), [key], `${permission} opens ${key}`)
    assert.deepEqual(
      summary.sections.filter((section) => section.included !== true).map((section) => section.reason),
      Array(6).fill(SECTION_OMISSION.PERMISSION_NOT_HELD),
      'and every other section says why it is missing',
    )
  }
})

test("today's attendance counts the business day the server resolved, grouped by status", async () => {
  const attendance = stubAttendance({ records: 3, byStatus: { PRESENT: 2, LATE: 1 } })
  const { service } = harness({
    access: scopedEmployeeAccess({ scopeType: 'GLOBAL', permissions: ['attendance.read'] }),
    attendance,
  })

  const summary = await service.summary({ userId: USER.subject })

  assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.ATTENDANCE_TODAY).data, {
    date: TODAY,
    records: 3,
    byStatus: { LATE: 1, PRESENT: 2 },
  })
  assert.deepEqual(
    attendance.calls,
    [
      {
        query: { from: TODAY, to: TODAY, groupBy: 'status' },
        context: { userId: USER.subject },
      },
    ],
    'the report is asked for one day, and it decides which records that day holds',
  )
})

test('a day with no attendance records is a zero the server stands behind', async () => {
  const { service } = harness({
    access: scopedEmployeeAccess({ scopeType: 'GLOBAL', permissions: ['attendance.read'] }),
  })

  const section = sectionOf(
    await service.summary({ userId: USER.subject }),
    DASHBOARD_SECTION.ATTENDANCE_TODAY,
  )

  assert.equal(section.included, true, 'an empty day is not an omitted section')
  assert.deepEqual(section.data, { date: TODAY, records: 0, byStatus: {} })
})

test('the three queues are read by their first pending row, and only the total is kept', async () => {
  const corrections = stubQueue('queue', { total: 3 })
  const cancellations = stubQueue('listForReview', { total: 2 })
  const profileChanges = stubQueue('listForReview', { total: 1 })

  const { service } = harness({
    access: scopedEmployeeAccess({
      scopeType: 'GLOBAL',
      permissions: ['attendance.approve', 'leave.update', 'employee.update'],
    }),
    corrections,
    cancellations,
    profileChanges,
  })

  const summary = await service.summary({ userId: USER.subject })

  assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS).data, {
    pendingCorrections: 3,
  })
  assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.LEAVE_CANCELLATIONS).data, {
    pendingCancellations: 2,
  })
  assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.PROFILE_CHANGES).data, {
    pendingProfileChanges: 1,
  })

  const firstPending = { page: 1, pageSize: 1, status: 'PENDING' }
  assert.deepEqual(corrections.calls, [[firstPending, { userId: USER.subject }]])
  assert.deepEqual(cancellations.calls, [[{ user: { id: USER.subject }, query: firstPending }]])
  assert.deepEqual(profileChanges.calls, [[{ user: { id: USER.subject }, query: firstPending }]])
  assert.equal(
    JSON.stringify(summary).includes('requests'),
    false,
    'no row, and nothing a row carries, reaches the dashboard',
  )
})

test('the balance overview reduces the liability report to two totals and keeps its rows behind', async () => {
  const leaveReports = stubLiability({ periodYear: 2026, balances: 2, availableDays: 17.5 })
  const { service } = harness({
    access: scopedEmployeeAccess({ scopeType: 'GLOBAL', permissions: ['leave_balance.read'] }),
    leaveReports,
  })

  const summary = await service.summary({ userId: USER.subject })
  const section = sectionOf(summary, DASHBOARD_SECTION.LEAVE_BALANCES)

  assert.deepEqual(section.data, { periodYear: 2026, balances: 2, availableDays: 17.5 })
  assert.deepEqual(leaveReports.calls, [{ user: { userId: USER.subject }, periodYear: 2026 }])
  assert.equal(JSON.stringify(summary).includes('employee-0'), false, 'per-employee rows are not copied')
})

test('one failing section leaves the other six answering', async () => {
  const warnings = []
  const { service } = harness({
    access: scopedEmployeeAccess({
      scopeType: 'GLOBAL',
      permissions: Object.values(SECTION_PERMISSION),
    }),
    leave: stubLeave({ pendingTotal: 4 }),
    attendance: stubAttendance({ records: 2, byStatus: { PRESENT: 2 } }),
    corrections: stubQueue('queue', { total: 1 }),
    cancellations: stubQueue('listForReview', { total: 1 }),
    profileChanges: stubQueue('listForReview', { total: 1 }),
    leaveReports: stubLiability({ balances: 1, availableDays: 12 }),
    logger: { warn: (message) => warnings.push(message) },
  })

  // The liability report is the expensive one; make it fail the way a broken query would.
  const failing = harness({
    access: scopedEmployeeAccess({
      scopeType: 'GLOBAL',
      permissions: Object.values(SECTION_PERMISSION),
    }),
    leaveReports: stubLiability({ error: new Error('ledger timeout') }),
    logger: { warn: (message) => warnings.push(message) },
  })

  const healthy = await service.summary({ userId: USER.subject })
  const partial = await failing.service.summary({ userId: USER.subject })

  assert.equal(healthy.sections.every((section) => section.included === true), true)
  assert.deepEqual(
    partial.sections.filter((section) => section.included === true).map((section) => section.key),
    [
      DASHBOARD_SECTION.WORKFORCE,
      DASHBOARD_SECTION.ATTENDANCE_TODAY,
      DASHBOARD_SECTION.LEAVE,
      DASHBOARD_SECTION.LEAVE_CANCELLATIONS,
      DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS,
      DASHBOARD_SECTION.PROFILE_CHANGES,
    ],
    'a partial dashboard is six real sections and one explanation',
  )
  assert.deepEqual(sectionOf(partial, DASHBOARD_SECTION.LEAVE_BALANCES), {
    key: DASHBOARD_SECTION.LEAVE_BALANCES,
    permission: 'leave_balance.read',
    included: false,
    reason: SECTION_OMISSION.UNAVAILABLE,
  })
  assert.equal(
    JSON.stringify(partial).includes('ledger timeout'),
    false,
    'the failure is logged, not published',
  )
  assert.equal(warnings.length, 1)
})
