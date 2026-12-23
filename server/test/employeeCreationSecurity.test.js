import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { createAuditService } from '../src/services/audit.service.js'
import { createEmployeeService } from '../src/services/employee.service.js'
import { ForbiddenError, ConflictError, NotFoundError } from '../src/utils/AppError.js'
import {
  BRANCH,
  DEPARTMENT,
  LOCATION,
  USER,
  assignmentRow,
  roleRow,
  uuidFor,
} from './support/authorizationFixtures.js'
import {
  EMPLOYEE,
  EMPLOYEE_CREATE,
  EMPLOYEE_READ,
  POSITION,
  VALID_CREATE_PAYLOAD,
  createEmployeeHarness,
  employeeRow,
  scopedEmployeeAccess,
} from './support/employeeFixtures.js'
import { TEST_SESSION_COOKIE, stubAuthService, withServer } from './support/http.js'

/**
 * Creation-scope security (Milestone A5 corrections).
 *
 * Three groups: the permission/scope matrix for `POST /employees`, the manager reference
 * (F-A5-01), and the reference-existence disclosure rule (F-A5-02).
 */

const ACTOR = { userId: USER.subject }
const MISSING_ID = '99999999-9999-4999-8999-999999999999'
const API = '/api/v1'

/** An employee of branch B: out of reach for every branch-A and department-A1 caller. */
function branchBEmployee(overrides = {}) {
  return employeeRow({
    id: EMPLOYEE.b1,
    employeeNumber: 'EMP-0003',
    firstName: 'OutOfScope',
    lastName: 'Person',
    workEmail: 'out.of.scope@example.com',
    branchId: BRANCH.b,
    departmentId: DEPARTMENT.b1,
    positionId: POSITION.b1,
    ...overrides,
  })
}

const deletedEmployee = employeeRow({
  id: EMPLOYEE.deleted,
  employeeNumber: 'EMP-0009',
  workEmail: null,
  deletedAt: new Date('2026-12-01T00:00:00.000Z'),
})

/** A department-scoped HR manager in department A1. */
function departmentHarness(extra = {}) {
  return createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
    employees: [employeeRow(), branchBEmployee(), deletedEmployee],
    ...extra,
  })
}

async function rejectionOf(run) {
  try {
    await run()
  } catch (error) {
    return error
  }
  assert.fail('expected the call to be refused')
}

/**
 * A refused creation must leave nothing behind: no employee, no employment history, no audit row.
 */
async function expectCreationDenied(harness, payload) {
  const before = {
    employees: harness.db.$store.employee.length,
    history: harness.db.$store.employmentHistory.length,
    audit: harness.db.$store.auditLog.length,
  }

  const error = await rejectionOf(() => harness.employees.create(payload, ACTOR))

  assert.ok(error instanceof ForbiddenError, `expected ForbiddenError, received ${error.name}`)
  assert.equal(harness.db.$store.employee.length, before.employees, 'no employee row')
  assert.equal(harness.db.$store.employmentHistory.length, before.history, 'no history row')
  assert.equal(harness.db.$store.auditLog.length, before.audit, 'no audit row')

  return error
}

function countsAfterCreate(harness) {
  return {
    employees: harness.db.$store.employee.length,
    history: harness.db.$store.employmentHistory.length,
    audit: harness.db.$store.auditLog.length,
  }
}

// --- creation scope matrix -------------------------------------------------------------

test('a GLOBAL creator creates an employee and writes the record, its history and its audit', async () => {
  const harness = createEmployeeHarness(scopedEmployeeAccess())

  const created = await harness.employees.create(VALID_CREATE_PAYLOAD, ACTOR)

  assert.equal(created.employeeNumber, 'EMP-1000')
  assert.deepEqual(countsAfterCreate(harness), { employees: 2, history: 1, audit: 1 })
})

test('a department-scoped creator creates in its own department', async () => {
  const harness = departmentHarness()

  const created = await harness.employees.create(
    { ...VALID_CREATE_PAYLOAD, positionId: POSITION.a1 },
    ACTOR,
  )

  assert.equal(created.organisationalAssignment.department.code, 'A1')
  // Three employees are seeded (A1, branch B, soft-deleted), so the create is the fourth.
  assert.deepEqual(countsAfterCreate(harness), { employees: 4, history: 1, audit: 1 })
})

test('a department-scoped creator creates in a permitted descendant department', async () => {
  const harness = departmentHarness()

  const created = await harness.employees.create(
    { ...VALID_CREATE_PAYLOAD, positionId: POSITION.a1child },
    ACTOR,
  )

  assert.equal(created.organisationalAssignment.department.code, 'A1C')
  assert.equal(created.organisationalAssignment.branch.code, 'A')
})

test('a department-scoped creator cannot create in an unrelated department', async () => {
  const harness = departmentHarness()

  await expectCreationDenied(harness, { ...VALID_CREATE_PAYLOAD, positionId: POSITION.b1 })
})

test('a child-department creator cannot create in the parent department', async () => {
  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1child }),
  })

  await expectCreationDenied(harness, { ...VALID_CREATE_PAYLOAD, positionId: POSITION.a1 })
})

test('a branch-scoped creator creates anywhere in its branch', async () => {
  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'BRANCH', branchId: BRANCH.a }),
  })

  const created = await harness.employees.create(
    { ...VALID_CREATE_PAYLOAD, positionId: POSITION.a1child },
    ACTOR,
  )

  assert.equal(created.organisationalAssignment.branch.code, 'A')
})

test('a branch-scoped creator cannot create in another branch', async () => {
  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'BRANCH', branchId: BRANCH.a }),
    employees: [employeeRow(), branchBEmployee()],
  })

  await expectCreationDenied(harness, { ...VALID_CREATE_PAYLOAD, positionId: POSITION.b1 })
})

test('a SELF-only creator cannot create an employee', async () => {
  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'SELF', permissions: [EMPLOYEE_READ, EMPLOYEE_CREATE] }),
  })

  await expectCreationDenied(harness, VALID_CREATE_PAYLOAD)
})

test('a LOCATION-only creator cannot create an employee', async () => {
  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess({
      scopeType: 'LOCATION',
      locationId: LOCATION.a1,
      permissions: [EMPLOYEE_READ, EMPLOYEE_CREATE],
    }),
  })

  await expectCreationDenied(harness, VALID_CREATE_PAYLOAD)
})

test('a creator without the employee.create permission is refused before any reference is read', async () => {
  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess({ permissions: [EMPLOYEE_READ] }),
  })

  await expectCreationDenied(harness, { ...VALID_CREATE_PAYLOAD, positionId: MISSING_ID })
})

test('Q-11: two roles of equal priority granting employee.create fail closed', async () => {
  const harness = createEmployeeHarness({
    roles: [roleRow({ code: 'ONE', priority: 300 }), roleRow({ code: 'TWO', priority: 300 })],
    grants: [
      ['ONE', EMPLOYEE_CREATE],
      ['TWO', EMPLOYEE_CREATE],
    ],
    assignments: [
      assignmentRow({ userId: USER.subject, roleCode: 'ONE', scopeType: 'GLOBAL' }),
      assignmentRow({ userId: USER.subject, roleCode: 'TWO', scopeType: 'GLOBAL' }),
    ],
  })

  await expectCreationDenied(harness, VALID_CREATE_PAYLOAD)
})

test('F-1: a higher-priority department grant is not widened by a lower-priority global grant', async () => {
  const build = () =>
    createEmployeeHarness({
      roles: [roleRow({ code: 'NARROW', priority: 600 }), roleRow({ code: 'BROAD', priority: 100 })],
      grants: [
        ['NARROW', EMPLOYEE_CREATE],
        ['BROAD', EMPLOYEE_CREATE],
      ],
      assignments: [
        assignmentRow({
          userId: USER.subject,
          roleCode: 'NARROW',
          scopeType: 'DEPARTMENT',
          departmentId: DEPARTMENT.a1,
        }),
        assignmentRow({ userId: USER.subject, roleCode: 'BROAD', scopeType: 'GLOBAL' }),
      ],
      employees: [employeeRow(), branchBEmployee()],
    })

  await expectCreationDenied(build(), { ...VALID_CREATE_PAYLOAD, positionId: POSITION.b1 })

  const inside = await build().employees.create(VALID_CREATE_PAYLOAD, ACTOR)
  assert.equal(inside.organisationalAssignment.department.code, 'A1')
})

test('F-2: a location grant does not contain a department target, even one in its own branch', async () => {
  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess({
      scopeType: 'LOCATION',
      locationId: LOCATION.a1,
      permissions: [EMPLOYEE_READ, EMPLOYEE_CREATE],
    }),
  })

  await expectCreationDenied(harness, { ...VALID_CREATE_PAYLOAD, positionId: POSITION.a1 })
})

// --- F-A5-01: the manager reference ----------------------------------------------------

test('a manager inside the caller scope is assigned and returned', async () => {
  const harness = departmentHarness()

  const created = await harness.employees.create(
    { ...VALID_CREATE_PAYLOAD, managerEmployeeId: EMPLOYEE.a1 },
    ACTOR,
  )

  assert.deepEqual(created.organisationalAssignment.manager, {
    id: EMPLOYEE.a1,
    employeeNumber: 'EMP-0001',
    firstName: 'Ada',
    lastName: 'Lovelace',
  })
})

test('a manager outside the caller scope cannot be assigned', async () => {
  const harness = departmentHarness()

  await expectCreationDenied(harness, {
    ...VALID_CREATE_PAYLOAD,
    managerEmployeeId: EMPLOYEE.b1,
  })
})

test('a profile does not carry a manager the caller cannot read', async () => {
  const harness = departmentHarness({
    employees: [
      employeeRow({ managerEmployeeId: EMPLOYEE.b1 }),
      branchBEmployee(),
      deletedEmployee,
    ],
  })

  const profile = await harness.employees.getById(EMPLOYEE.a1, ACTOR)

  assert.equal(profile.organisationalAssignment.manager, null)

  const serialised = JSON.stringify(profile)
  assert.ok(!serialised.includes('OutOfScope'), 'no manager name')
  assert.ok(!serialised.includes('EMP-0003'), 'no manager employee number')
  assert.ok(!serialised.includes(EMPLOYEE.b1), 'no manager identifier')
})

test('a directory entry does not carry a manager the caller cannot read', async () => {
  const harness = departmentHarness({
    employees: [
      employeeRow({ managerEmployeeId: EMPLOYEE.b1 }),
      branchBEmployee(),
      deletedEmployee,
    ],
  })

  const page = await harness.employees.list({}, ACTOR)

  assert.equal(page.data.length, 1)
  assert.equal(page.data[0].organisationalAssignment.manager, null)

  const serialised = JSON.stringify(page)
  assert.ok(!serialised.includes('OutOfScope'), 'no manager name')
  assert.ok(!serialised.includes('EMP-0003'), 'no manager employee number')
  assert.ok(!serialised.includes(EMPLOYEE.b1), 'no manager identifier')
})

test('a caller who may read both employees still sees the manager on the profile', async () => {
  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess(),
    employees: [employeeRow({ managerEmployeeId: EMPLOYEE.b1 }), branchBEmployee()],
  })

  const profile = await harness.employees.getById(EMPLOYEE.a1, ACTOR)

  assert.deepEqual(profile.organisationalAssignment.manager, {
    id: EMPLOYEE.b1,
    employeeNumber: 'EMP-0003',
    firstName: 'OutOfScope',
    lastName: 'Person',
  })
})

test('the manager rule is a read rule: creating needs employee.read as well as employee.create', async () => {
  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess({ permissions: [EMPLOYEE_CREATE] }),
  })

  await expectCreationDenied(harness, {
    ...VALID_CREATE_PAYLOAD,
    managerEmployeeId: EMPLOYEE.a1,
  })
})

test('the create response never names a manager the caller cannot read', async () => {
  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess({
      permissions: [EMPLOYEE_READ, EMPLOYEE_CREATE],
      scopeType: 'DEPARTMENT',
      departmentId: DEPARTMENT.a1,
    }),
    employees: [employeeRow(), branchBEmployee()],
  })

  // A create the caller is allowed to perform, with no manager, must not show a manager label.
  const created = await harness.employees.create(VALID_CREATE_PAYLOAD, ACTOR)
  assert.equal(created.organisationalAssignment.manager, null)

  await expectCreationDenied(harness, {
    ...VALID_CREATE_PAYLOAD,
    employeeNumber: 'EMP-1001',
    managerEmployeeId: EMPLOYEE.b1,
  })
})

// --- F-A5-02: reference-existence disclosure -------------------------------------------

test('an inaccessible reference reports the same denial whether it is missing, deleted, inactive or elsewhere', async () => {
  const inactiveElsewherePosition = uuidFor('position:b1-inactive')
  const inactiveElsewhereRef = uuidFor('position:b1-inactive-ref')

  const build = () =>
    departmentHarness({
      extra: {
        position: [
          {
            id: inactiveElsewherePosition,
            departmentId: DEPARTMENT.b1,
            designationId: uuidFor('designation:b'),
            code: 'POS-B1-OFF',
            titleOverride: null,
            headcount: 1,
            isApproved: true,
            isActive: false,
          },
          {
            id: inactiveElsewhereRef,
            departmentId: DEPARTMENT.b1,
            designationId: uuidFor('designation:b'),
            code: 'POS-B1-OFF2',
            titleOverride: null,
            headcount: 1,
            isApproved: true,
            isActive: false,
          },
        ],
      },
    })

  const cases = [
    ['missing position', { positionId: MISSING_ID }],
    ['position in another branch', { positionId: POSITION.b1 }],
    ['inactive position in another branch', { positionId: inactiveElsewherePosition }],
    ['missing manager', { managerEmployeeId: MISSING_ID }],
    ['soft-deleted manager', { managerEmployeeId: EMPLOYEE.deleted }],
    ['manager in another branch', { managerEmployeeId: EMPLOYEE.b1 }],
  ]

  const outcomes = []
  for (const [label, override] of cases) {
    const harness = build()
    const error = await expectCreationDenied(harness, {
      ...VALID_CREATE_PAYLOAD,
      ...override,
    })
    outcomes.push({ label, status: error.statusCode, message: error.message, name: error.name })
  }

  for (const outcome of outcomes) {
    assert.deepEqual(
      { status: outcome.status, message: outcome.message, name: outcome.name },
      { status: 403, message: 'Forbidden', name: 'ForbiddenError' },
      `${outcome.label} must be indistinguishable from the others`,
    )
  }
})

test('an authorised caller still receives the specific validation outcome', async () => {
  const harness = departmentHarness()

  const missing = await rejectionOf(() =>
    harness.employees.create({ ...VALID_CREATE_PAYLOAD, positionId: MISSING_ID }, ACTOR),
  )
  assert.equal(missing.statusCode, 403, 'a scoped caller cannot see that the position is missing')

  const inactive = await rejectionOf(() =>
    harness.employees.create({ ...VALID_CREATE_PAYLOAD, positionId: POSITION.inactive }, ACTOR),
  )
  assert.ok(inactive instanceof ConflictError, 'an in-scope inactive position is reported')
  assert.equal(inactive.message, 'Position is not active')

  const global = await rejectionOf(() =>
    createEmployeeHarness(scopedEmployeeAccess())
      .employees.create({ ...VALID_CREATE_PAYLOAD, positionId: MISSING_ID }, ACTOR),
  )
  assert.ok(global instanceof NotFoundError, 'a global caller is told the position is missing')
  assert.equal(global.message, 'Position not found')
})

test('an in-scope soft-deleted department of the position is reported to an authorised caller', async () => {
  const deletedDepartment = uuidFor('department:deleted-a1')
  const positionInDeletedDepartment = uuidFor('position:deleted-a1')

  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess(),
    extra: {
      department: [
        {
          id: deletedDepartment,
          branchId: BRANCH.a,
          parentDepartmentId: null,
          code: 'A1-DEL',
          name: 'A1 deleted',
          departmentType: 'FUNCTIONAL',
          isActive: true,
          deletedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ],
      position: [
        {
          id: positionInDeletedDepartment,
          departmentId: deletedDepartment,
          designationId: uuidFor('designation:a'),
          code: 'POS-A1-DEL',
          titleOverride: null,
          headcount: 1,
          isApproved: true,
          isActive: true,
        },
      ],
    },
  })

  const error = await rejectionOf(() =>
    harness.employees.create(
      { ...VALID_CREATE_PAYLOAD, positionId: positionInDeletedDepartment },
      ACTOR,
    ),
  )

  assert.ok(error instanceof NotFoundError)
  assert.equal(error.message, 'Department of the position not found')
})

test('the uniqueness checks run only after the scope decision', async () => {
  const harness = departmentHarness()

  // EMP-0001 belongs to the employee in department A1, which this caller may see: the conflict is
  // reported. The same number offered with an out-of-scope position is refused for the scope, so a
  // caller cannot use duplicate detection to learn anything about a target it cannot reach.
  const duplicate = await rejectionOf(() =>
    harness.employees.create({ ...VALID_CREATE_PAYLOAD, employeeNumber: 'EMP-0001' }, ACTOR),
  )
  assert.ok(duplicate instanceof ConflictError)

  await expectCreationDenied(harness, {
    ...VALID_CREATE_PAYLOAD,
    employeeNumber: 'EMP-0001',
    positionId: POSITION.b1,
  })
})

// --- HTTP surface ----------------------------------------------------------------------

function buildApp() {
  const harness = departmentHarness()

  const app = createApp({
    services: {
      auth: stubAuthService({
        principal: {
          id: USER.subject,
          email: 'principal@example.com',
          username: 'principal',
          accountType: 'EMPLOYEE',
          lastLoginAt: null,
          mustChangePassword: false,
        },
      }),
      authorization: harness.authz,
      employee: createEmployeeService({
        getDb: () => harness.db,
        audit: createAuditService({ getDb: () => harness.db }),
        authorization: harness.authz,
      }),
    },
  })

  return { app, db: harness.db }
}

function post(baseUrl, path, body) {
  return fetch(`${baseUrl}${API}${path}`, {
    method: 'POST',
    headers: { cookie: TEST_SESSION_COOKIE, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

test('HTTP: an inaccessible reference and a missing reference answer with the same 403 body', async () => {
  const { app, db } = buildApp()

  await withServer(app, async (baseUrl) => {
    const responses = []
    for (const override of [
      { positionId: MISSING_ID },
      { positionId: POSITION.b1 },
      { managerEmployeeId: EMPLOYEE.b1 },
      { managerEmployeeId: MISSING_ID },
    ]) {
      const response = await post(baseUrl, '/employees', { ...VALID_CREATE_PAYLOAD, ...override })
      responses.push({ status: response.status, body: await response.text() })
    }

    for (const response of responses) {
      assert.equal(response.status, 403)
      assert.equal(response.body, responses[0].body, 'the refusal body must not vary')
      assert.ok(!response.body.includes('Position'), 'no reference name')
      assert.ok(!response.body.includes('Manager'), 'no reference name')
    }
  })

  assert.equal(db.$store.employee.length, 3, 'nothing was written')
  assert.equal(db.$store.employmentHistory.length, 0)
  assert.equal(db.$store.auditLog.length, 0)
})

test('HTTP: an out-of-scope manager is refused and never appears in the response', async () => {
  const { app } = buildApp()

  await withServer(app, async (baseUrl) => {
    const response = await post(baseUrl, '/employees', {
      ...VALID_CREATE_PAYLOAD,
      managerEmployeeId: EMPLOYEE.b1,
    })
    const body = await response.text()

    assert.equal(response.status, 403)
    assert.ok(!body.includes('OutOfScope'))
    assert.ok(!body.includes('EMP-0003'))
  })
})
