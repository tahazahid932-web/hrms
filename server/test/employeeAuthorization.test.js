import assert from 'node:assert/strict'
import test from 'node:test'
import { ForbiddenError } from '../src/utils/AppError.js'
import { BRANCH, DEPARTMENT, LOCATION, USER, assignmentRow, roleRow } from './support/authorizationFixtures.js'
import {
  EMPLOYEE,
  EMPLOYEE_READ,
  EMPLOYEE_UPDATE,
  POSITION,
  createEmployeeHarness,
  employeeRow,
  scopedEmployeeAccess,
} from './support/employeeFixtures.js'

/**
 * Employee authorization (Milestone A5).
 *
 * The point of these tests is that the employee layer does not invent a scope rule: it asks the
 * A3 resolver, so Q-11, F-1 and F-2 behave exactly as they do for reference data.
 */

const SUBJECT = { userId: USER.subject }
const OTHER_USER = { userId: USER.other }

/** A1 in department A1, A1C in a child department, B1 in branch B. */
function seededEmployees() {
  return [
    employeeRow(),
    employeeRow({
      id: EMPLOYEE.a1child,
      employeeNumber: 'EMP-0002',
      firstName: 'Child',
      workEmail: 'child@example.com',
      departmentId: DEPARTMENT.a1child,
      positionId: POSITION.a1child,
    }),
    employeeRow({
      id: EMPLOYEE.b1,
      employeeNumber: 'EMP-0003',
      firstName: 'Other',
      workEmail: 'other@example.com',
      branchId: BRANCH.b,
      departmentId: DEPARTMENT.b1,
      positionId: POSITION.b1,
    }),
  ]
}

async function expectForbidden(promise) {
  let caught = null
  try {
    await promise
  } catch (error) {
    caught = error
  }

  assert.ok(caught instanceof ForbiddenError, `expected ForbiddenError, got ${caught?.name}: ${caught?.message}`)
  return caught
}

test('a global grant reads every live employee', async () => {
  const { employees } = createEmployeeHarness({
    ...scopedEmployeeAccess(),
    employees: seededEmployees(),
  })

  const list = await employees.list({}, SUBJECT)
  assert.equal(list.pagination.total, 3)
  assert.equal((await employees.getById(EMPLOYEE.b1, SUBJECT)).id, EMPLOYEE.b1)
})

test('a branch grant reaches that branch only, including its departments', async () => {
  const { employees } = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'BRANCH', branchId: BRANCH.a }),
    employees: seededEmployees(),
  })

  assert.equal((await employees.getById(EMPLOYEE.a1, SUBJECT)).id, EMPLOYEE.a1)
  assert.equal((await employees.getById(EMPLOYEE.a1child, SUBJECT)).id, EMPLOYEE.a1child)
  await expectForbidden(employees.getById(EMPLOYEE.b1, SUBJECT))

  const list = await employees.list({}, SUBJECT)
  assert.deepEqual(list.data.map((row) => row.employeeNumber).sort(), ['EMP-0001', 'EMP-0002'])
  assert.equal(list.pagination.total, 2, 'the count is scoped too')
})

test('a department grant reaches the department and its descendants only', async () => {
  const { employees } = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
    employees: seededEmployees(),
  })

  assert.equal((await employees.getById(EMPLOYEE.a1, SUBJECT)).id, EMPLOYEE.a1)
  assert.equal((await employees.getById(EMPLOYEE.a1child, SUBJECT)).id, EMPLOYEE.a1child)
  await expectForbidden(employees.getById(EMPLOYEE.b1, SUBJECT))

  const list = await employees.list({}, SUBJECT)
  assert.deepEqual(list.data.map((row) => row.employeeNumber).sort(), ['EMP-0001', 'EMP-0002'])
})

test('a child department grant does not reach its parent department', async () => {
  const { employees } = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1child }),
    employees: seededEmployees(),
  })

  assert.equal((await employees.getById(EMPLOYEE.a1child, SUBJECT)).id, EMPLOYEE.a1child)
  await expectForbidden(employees.getById(EMPLOYEE.a1, SUBJECT))

  const list = await employees.list({}, SUBJECT)
  assert.deepEqual(list.data.map((row) => row.employeeNumber), ['EMP-0002'])
})

test('a self grant reaches only the caller own record', async () => {
  const own = employeeRow({ id: EMPLOYEE.a1, userId: USER.subject })
  const { employees } = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'SELF', permissions: [EMPLOYEE_READ] }),
    employees: [own, ...seededEmployees().slice(1)],
  })

  assert.equal((await employees.getById(EMPLOYEE.a1, SUBJECT)).id, EMPLOYEE.a1)
  await expectForbidden(employees.getById(EMPLOYEE.a1child, SUBJECT))

  const list = await employees.list({}, SUBJECT)
  assert.deepEqual(list.data.map((row) => row.employeeNumber), ['EMP-0001'])

  // Another user holding the same SELF grant sees nothing: the employee is not their account.
  const other = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'SELF', userId: USER.other, permissions: [EMPLOYEE_READ] }),
    employees: [own],
  })
  await expectForbidden(other.employees.getById(EMPLOYEE.a1, OTHER_USER))
  assert.equal((await other.employees.list({}, OTHER_USER)).pagination.total, 0)
})

test('a location grant reaches no employee', async () => {
  const { authz, employees } = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'LOCATION', locationId: LOCATION.a1, permissions: [EMPLOYEE_READ] }),
    employees: seededEmployees(),
  })

  // The grant is real; it simply cannot describe an employee, because hr_employee has no location.
  const grant = await authz.permissionScopes(USER.subject, EMPLOYEE_READ)
  assert.equal(grant.granted, true)
  assert.equal(grant.scopes[0].type, 'LOCATION')

  await expectForbidden(employees.getById(EMPLOYEE.a1, SUBJECT))
  const list = await employees.list({}, SUBJECT)
  assert.equal(list.pagination.total, 0)
  assert.deepEqual(list.data, [])
})

test('a caller without the employee permission is refused', async () => {
  const { employees } = createEmployeeHarness({
    roles: [roleRow({ code: 'AUDITOR' })],
    grants: [['AUDITOR', 'department.read']],
    assignments: [assignmentRow({ userId: USER.subject, roleCode: 'AUDITOR', scopeType: 'GLOBAL' })],
    employees: seededEmployees(),
  })

  await expectForbidden(employees.getById(EMPLOYEE.a1, SUBJECT))
  await expectForbidden(employees.list({}, SUBJECT))
})

test('a caller with no assignment at all is refused', async () => {
  const { employees } = createEmployeeHarness({ employees: seededEmployees() })

  await expectForbidden(employees.list({}, SUBJECT))
  await expectForbidden(employees.getById(EMPLOYEE.a1, SUBJECT))
})

test('the higher-priority role wins before scope (F-1): a lower-priority global grant does not widen it', async () => {
  const { employees } = createEmployeeHarness({
    roles: [roleRow({ code: 'NARROW', priority: 500 }), roleRow({ code: 'BROAD', priority: 100 })],
    grants: [
      ['NARROW', EMPLOYEE_READ],
      ['BROAD', EMPLOYEE_READ],
    ],
    assignments: [
      assignmentRow({ userId: USER.subject, roleCode: 'NARROW', scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
      assignmentRow({ userId: USER.subject, roleCode: 'BROAD', scopeType: 'GLOBAL' }),
    ],
    employees: seededEmployees(),
  })

  assert.equal((await employees.getById(EMPLOYEE.a1, SUBJECT)).id, EMPLOYEE.a1)
  await expectForbidden(employees.getById(EMPLOYEE.b1, SUBJECT))

  const list = await employees.list({}, SUBJECT)
  assert.deepEqual(list.data.map((row) => row.employeeNumber).sort(), ['EMP-0001', 'EMP-0002'])
})

test('two roles of equal priority granting employee.read fail closed (Q-11)', async () => {
  const { employees } = createEmployeeHarness({
    roles: [roleRow({ code: 'ONE', priority: 300 }), roleRow({ code: 'TWO', priority: 300 })],
    grants: [
      ['ONE', EMPLOYEE_READ],
      ['TWO', EMPLOYEE_READ],
    ],
    assignments: [
      assignmentRow({ userId: USER.subject, roleCode: 'ONE', scopeType: 'GLOBAL' }),
      assignmentRow({ userId: USER.subject, roleCode: 'TWO', scopeType: 'GLOBAL' }),
    ],
    employees: seededEmployees(),
  })

  await expectForbidden(employees.getById(EMPLOYEE.a1, SUBJECT))
  await expectForbidden(employees.list({}, SUBJECT))
})

test('an incomparable scope fails closed (F-2): a location grant cannot reach a branch employee', async () => {
  const { employees } = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'LOCATION', locationId: LOCATION.a1, permissions: [EMPLOYEE_READ, EMPLOYEE_UPDATE] }),
    employees: seededEmployees(),
  })

  await expectForbidden(employees.getById(EMPLOYEE.a1, SUBJECT))
  await expectForbidden(employees.update(EMPLOYEE.a1, { firstName: 'Nope' }, SUBJECT))
})

test('update is scoped independently of read', async () => {
  const { db, employees } = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
    employees: seededEmployees(),
  })

  const updated = await employees.update(EMPLOYEE.a1, { preferredName: 'Ada' }, SUBJECT)
  assert.equal(updated.personal.preferredName, 'Ada')

  await expectForbidden(employees.update(EMPLOYEE.b1, { preferredName: 'Nope' }, SUBJECT))
  assert.equal(db.$store.employee.find((row) => row.id === EMPLOYEE.b1).preferredName, null)
})

test('a grant that expires is no longer usable', async () => {
  const expired = assignmentRow({
    userId: USER.subject,
    roleCode: 'HR_TEAM',
    scopeType: 'GLOBAL',
    effectiveTo: new Date('2026-12-01T00:00:00.000Z'),
  })
  const { employees } = createEmployeeHarness({
    roles: [roleRow({ code: 'HR_TEAM' })],
    grants: [['HR_TEAM', EMPLOYEE_READ]],
    assignments: [expired],
    employees: seededEmployees(),
  })

  await expectForbidden(employees.getById(EMPLOYEE.a1, SUBJECT))
})

test('a deactivated role grants nothing', async () => {
  const { employees } = createEmployeeHarness({
    roles: [roleRow({ code: 'HR_TEAM', isActive: false })],
    grants: [['HR_TEAM', EMPLOYEE_READ]],
    assignments: [assignmentRow({ userId: USER.subject, roleCode: 'HR_TEAM', scopeType: 'GLOBAL' })],
    employees: seededEmployees(),
  })

  await expectForbidden(employees.getById(EMPLOYEE.a1, SUBJECT))
})

test('the directory never returns a row outside the resolved scope, even when the filter is narrowed', async () => {
  const { employees } = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
    employees: seededEmployees(),
  })

  // An explicit filter for a branch the caller cannot see must not widen the result.
  const list = await employees.list({ branchId: BRANCH.b }, SUBJECT)
  assert.deepEqual(list.data, [])
  assert.equal(list.pagination.total, 0)

  // An explicit filter for a visible department still applies the scope.
  const visible = await employees.list({ departmentId: DEPARTMENT.a1child }, SUBJECT)
  assert.deepEqual(visible.data.map((row) => row.employeeNumber), ['EMP-0002'])
})

test('a location-scoped read of a filtered list stays empty rather than erroring', async () => {
  const { employees } = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'LOCATION', locationId: LOCATION.a1, permissions: [EMPLOYEE_READ] }),
    employees: seededEmployees(),
  })

  const list = await employees.list({ q: 'ada' }, SUBJECT)
  assert.equal(list.pagination.total, 0)
  assert.deepEqual(list.data, [])
})
