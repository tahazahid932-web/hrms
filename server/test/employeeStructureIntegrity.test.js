import assert from 'node:assert/strict'
import test from 'node:test'
import { ConflictError } from '../src/utils/AppError.js'
import { BRANCH, DEPARTMENT, USER } from './support/authorizationFixtures.js'
import {
  EMPLOYEE,
  POSITION,
  VALID_CREATE_PAYLOAD,
  createEmployeeHarness,
  employeeRow,
  scopedEmployeeAccess,
} from './support/employeeFixtures.js'

/**
 * Structural integrity of employee creation under concurrent reparenting.
 *
 * What these tests can establish without PostgreSQL:
 *
 * - the derivation uses the department's current branch;
 * - the creation takes a `FOR SHARE` lock on the department, and only after the caller has been
 *   authorised for it;
 * - a change between resolution and insert is detected and fails the transaction, leaving no
 *   employee, no history row and no audit row.
 *
 * What they cannot establish: that a concurrent `UPDATE org_department` actually waits for the
 * lock. That is PostgreSQL row-lock behaviour. See `docs/backend/EMPLOYEE_MANAGEMENT.md` §10 for
 * the statement to run against a real database.
 */

const ACTOR = { userId: USER.subject }

function globalHarness(overrides = {}) {
  return createEmployeeHarness({ ...scopedEmployeeAccess(), ...overrides })
}

function branchOf(db, departmentId) {
  return db.$store.department.find((row) => row.id === departmentId)?.branchId ?? null
}

function reparent(db, departmentId, branchId) {
  const department = db.$store.department.find((row) => row.id === departmentId)
  department.branchId = branchId
}

function writes(db) {
  return {
    employees: db.$store.employee.length,
    history: db.$store.employmentHistory.length,
    audit: db.$store.auditLog.length,
  }
}

async function rejectionOf(run) {
  try {
    await run()
  } catch (error) {
    return error
  }
  assert.fail('expected the call to be refused')
}

test('a normal create derives the branch from the position department', async () => {
  const harness = globalHarness()

  const created = await harness.employees.create(VALID_CREATE_PAYLOAD, ACTOR)

  assert.equal(created.organisationalAssignment.department.code, 'A1')
  assert.equal(created.organisationalAssignment.branch.code, 'A')

  const stored = harness.db.$store.employee.find((row) => row.id === created.id)
  assert.equal(stored.branchId, BRANCH.a)
  assert.equal(stored.departmentId, DEPARTMENT.a1)

  const history = harness.db.$store.employmentHistory.find((row) => row.employeeId === created.id)
  assert.equal(history.branchId, BRANCH.a)
  assert.equal(history.departmentId, DEPARTMENT.a1)
})

test('a department reparented before creation is resolved from its current branch', async () => {
  const harness = globalHarness()

  reparent(harness.db, DEPARTMENT.a1, BRANCH.b)

  const created = await harness.employees.create(VALID_CREATE_PAYLOAD, ACTOR)

  assert.equal(created.organisationalAssignment.branch.code, 'B')
  assert.equal(
    harness.db.$store.employee.find((row) => row.id === created.id).branchId,
    BRANCH.b,
  )
})

test('the creation locks the department it is about to reference', async () => {
  const harness = globalHarness()

  await harness.employees.create(VALID_CREATE_PAYLOAD, ACTOR)

  const locks = harness.db.rawQueries.filter((call) => call.statement === 'department FOR SHARE')
  assert.equal(locks.length, 1, 'exactly one department lock per creation')
  assert.deepEqual(locks[0].values, [DEPARTMENT.a1])
})

test('a caller is authorised before any lock is taken', async () => {
  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
  })

  const error = await rejectionOf(() =>
    harness.employees.create({ ...VALID_CREATE_PAYLOAD, positionId: POSITION.b1 }, ACTOR),
  )

  assert.equal(error.statusCode, 403)
  assert.equal(harness.db.rawQueries.length, 0, 'no lock on a department the caller may not use')
})

test('a reparent between resolution and insertion cannot commit an inconsistent employee', async () => {
  const harness = globalHarness()
  const before = writes(harness.db)

  // The department moves after the reference resolution and before the employee row is stored,
  // which is the window the row lock closes in PostgreSQL.
  harness.db.$hooks.beforeCreate.employee = () => reparent(harness.db, DEPARTMENT.a1, BRANCH.b)

  const error = await rejectionOf(() => harness.employees.create(VALID_CREATE_PAYLOAD, ACTOR))

  assert.ok(error instanceof ConflictError)
  assert.match(error.message, /Department changed while the employee was being created/)

  assert.deepEqual(writes(harness.db), before, 'nothing was committed')
  assert.ok(
    !harness.db.$store.employee.some((row) => row.employeeNumber === 'EMP-1000'),
    'no employee row',
  )
})

test('a department soft-deleted between resolution and insertion cannot commit', async () => {
  const harness = globalHarness()
  const before = writes(harness.db)

  harness.db.$hooks.beforeCreate.employee = () => {
    const department = harness.db.$store.department.find((row) => row.id === DEPARTMENT.a1)
    department.deletedAt = new Date('2026-12-21T00:00:00.000Z')
  }

  const error = await rejectionOf(() => harness.employees.create(VALID_CREATE_PAYLOAD, ACTOR))

  assert.ok(error instanceof ConflictError)
  assert.deepEqual(writes(harness.db), before, 'nothing was committed')
})

test('a reparent detected at the lock is a conflict, not a silent re-derivation', async () => {
  const harness = globalHarness()
  const before = writes(harness.db)

  // The plain read sees branch A; the locked read returns branch B, which is what a reparent that
  // committed between the two would look like. The service must refuse rather than switch branch.
  const store = harness.db
  const originalQueryRaw = store.$queryRaw
  store.$queryRaw = async (strings, ...values) => {
    reparent(store, DEPARTMENT.a1, BRANCH.b)
    return originalQueryRaw(strings, ...values)
  }

  const error = await rejectionOf(() => harness.employees.create(VALID_CREATE_PAYLOAD, ACTOR))

  assert.ok(error instanceof ConflictError)
  assert.deepEqual(writes(harness.db), before, 'nothing was committed')
  assert.ok(!harness.db.$store.employee.some((row) => row.employeeNumber === 'EMP-1000'))
})

test('a failed structural check leaves the employee number free for the retry', async () => {
  const harness = globalHarness()

  harness.db.$hooks.beforeCreate.employee = () => reparent(harness.db, DEPARTMENT.a1, BRANCH.b)
  await rejectionOf(() => harness.employees.create(VALID_CREATE_PAYLOAD, ACTOR))

  // The retry runs after the reparent has settled, so it derives branch B and succeeds.
  delete harness.db.$hooks.beforeCreate.employee
  reparent(harness.db, DEPARTMENT.a1, BRANCH.b)

  const created = await harness.employees.create(VALID_CREATE_PAYLOAD, ACTOR)
  assert.equal(created.employeeNumber, 'EMP-1000')
  assert.equal(created.organisationalAssignment.branch.code, 'B')
})

test('the scope and manager protections still hold with the integrity check in place', async () => {
  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
    employees: [employeeRow(), employeeRow({
      id: EMPLOYEE.b1,
      employeeNumber: 'EMP-0003',
      workEmail: 'branch.b@example.com',
      branchId: BRANCH.b,
      departmentId: DEPARTMENT.b1,
    })],
  })

  // Out of scope target.
  const outOfScope = await rejectionOf(() =>
    harness.employees.create({ ...VALID_CREATE_PAYLOAD, positionId: POSITION.b1 }, ACTOR),
  )
  assert.equal(outOfScope.statusCode, 403)

  // Out of scope manager, in scope target.
  const managerError = await rejectionOf(() =>
    harness.employees.create(
      { ...VALID_CREATE_PAYLOAD, managerEmployeeId: EMPLOYEE.b1 },
      ACTOR,
    ),
  )
  assert.equal(managerError.statusCode, 403)
  assert.ok(!JSON.stringify(managerError).includes('EMP-0003'))
})

test('an authorised create is unaffected: record, history and audit are written together', async () => {
  const harness = globalHarness()

  const created = await harness.employees.create(VALID_CREATE_PAYLOAD, ACTOR)

  assert.deepEqual(writes(harness.db), { employees: 2, history: 1, audit: 1 })
  assert.equal(branchOf(harness.db, DEPARTMENT.a1), BRANCH.a)
  assert.equal(
    harness.db.$store.auditLog[0].entityId,
    created.id,
    'the audit event names the employee that was committed',
  )
})
