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

function harness({ access = null, employees = EMPLOYEES, leave = stubLeave(), logger = { warn() {} } } = {}) {
  const employeeHarness = createEmployeeHarness({ ...(access ?? {}), employees })

  return {
    ...employeeHarness,
    leave,
    service: createDashboardService({
      authorization: employeeHarness.authz,
      employees: employeeHarness.employees,
      leave,
      now: () => new Date(GENERATED_AT),
      logger,
    }),
  }
}

function sectionOf(summary, key) {
  return summary.sections.find((section) => section.key === key)
}

test('an account with no permissions receives two sections and no data', async () => {
  const { service } = harness()

  const summary = await service.summary({ userId: USER.subject })

  assert.equal(summary.generatedAt, GENERATED_AT)
  assert.deepEqual(
    summary.sections.map((section) => section.key),
    [DASHBOARD_SECTION.WORKFORCE, DASHBOARD_SECTION.LEAVE],
    'the order is fixed, so a client can render without sorting',
  )

  for (const key of [DASHBOARD_SECTION.WORKFORCE, DASHBOARD_SECTION.LEAVE]) {
    const section = sectionOf(summary, key)
    assert.deepEqual(section, {
      key,
      permission: SECTION_PERMISSION[key],
      included: false,
      reason: SECTION_OMISSION.PERMISSION_NOT_HELD,
    })
    assert.equal('data' in section, false, 'an omitted section carries no values at all')
  }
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
