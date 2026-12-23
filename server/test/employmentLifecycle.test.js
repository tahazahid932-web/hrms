import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../src/utils/AppError.js'
import { createEmploymentService } from '../src/services/employment.service.js'
import { BRANCH, DEPARTMENT, USER } from './support/authorizationFixtures.js'
import {
  EMPLOYMENT_STATUS,
  POSITION,
  scopedEmployeeAccess,
} from './support/employeeFixtures.js'
import {
  ACTOR,
  DELETED_DEPARTMENT,
  DESIGNATION,
  EXTRA_POSITION,
  STATUS,
  TODAY,
  createEmploymentHarness,
  employeeOf,
  historyOf,
  hire,
  hireInProbation,
  openPeriod,
} from './support/employmentFixtures.js'

/**
 * Employment lifecycle (A6): confirmation, transfer, promotion, status change, termination.
 *
 * These tests exercise the service against the in-memory database. They prove the derivation, the
 * authorisation, the policy, the shape of the writes and the rollback. They do **not** prove that a
 * concurrent transaction waits for the `FOR UPDATE` lock, that the append-only trigger rejects an
 * edit, or that the unique index on (employee_id, effective_from) is enforced — those are
 * PostgreSQL guarantees and need a real database.
 */

async function rejects(promise, Type) {
  let caught
  try {
    await promise
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof Type, `expected ${Type.name}, got ${caught?.name}: ${caught?.message}`)
  return caught
}

function isoOf(date) {
  return date === null || date === undefined ? null : date.toISOString().slice(0, 10)
}

/** A comparable picture of both tables, for "nothing was written" assertions. */
function storeSnapshot(db) {
  return {
    employee: structuredClone(db.$store.employee),
    history: structuredClone(db.$store.employmentHistory),
    audit: structuredClone(db.$store.auditLog),
  }
}

// ---------------------------------------------------------------------------------------------
// Confirmation
// ---------------------------------------------------------------------------------------------

test('confirmation moves a probation employee to the target status and records the transition', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness)

  const result = await harness.employment.confirmation(
    employeeId,
    { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY, reason: 'probation passed' },
    ACTOR,
  )

  assert.equal(result.changeType, 'CONFIRMATION')
  assert.equal(result.effectiveDate, TODAY)
  assert.equal(result.employeeId, employeeId)
  assert.equal(result.previous.employmentStatus.code, 'PROBATION')
  assert.equal(result.current.employmentStatus.code, 'ACTIVE')
  assert.equal(result.previous.confirmationDate, null)
  assert.equal(result.current.confirmationDate, TODAY)

  const employee = employeeOf(harness.db, employeeId)
  assert.equal(employee.employmentStatusId, EMPLOYMENT_STATUS.active)
  assert.equal(isoOf(employee.confirmationDate), TODAY)
})

test('confirmation appends a history row and closes the previous period', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness)

  const before = historyOf(harness.db, employeeId)
  assert.equal(before.length, 1)
  assert.equal(before[0].changeType, 'HIRE')
  const hireRow = structuredClone(before[0])

  const result = await harness.employment.confirmation(
    employeeId,
    { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY, reason: 'probation passed' },
    ACTOR,
  )

  const after = historyOf(harness.db, employeeId)
  assert.equal(after.length, 2)

  const [closed, appended] = after
  assert.equal(closed.id, hireRow.id)
  assert.equal(isoOf(closed.effectiveTo), TODAY)
  // Closing a period touches `effective_to` and nothing else.
  for (const field of [
    'employeeId',
    'effectiveFrom',
    'branchId',
    'departmentId',
    'positionId',
    'employmentTypeId',
    'employmentStatusId',
    'managerEmployeeId',
    'changeType',
    'changeReason',
    'approvedByUserId',
    'sourceTransferId',
  ]) {
    assert.deepEqual(closed[field], hireRow[field], `${field} must not change when a period closes`)
  }

  assert.equal(appended.id, result.employmentHistoryId)
  assert.equal(appended.changeType, 'CONFIRMATION')
  assert.equal(isoOf(appended.effectiveFrom), TODAY)
  assert.equal(appended.effectiveTo, null)
  assert.equal(appended.employmentStatusId, EMPLOYMENT_STATUS.active)
  assert.equal(appended.positionId, hireRow.positionId)
  assert.equal(appended.changeReason, 'probation passed')
  assert.equal(appended.approvedByUserId, USER.subject)
  assert.equal(appended.sourceTransferId, null, 'A6 never creates a transfer row')
  assert.equal(openPeriod(harness.db, employeeId).id, appended.id)
})

test('confirmation audits the change without copying personal data', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness)

  await harness.employment.confirmation(
    employeeId,
    { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY, reason: 'probation passed' },
    ACTOR,
  )

  // The hire already wrote a CREATE row; the transition is the UPDATE that follows it.
  const auditRows = harness.db.$store.auditLog.filter((entry) => entry.action === 'UPDATE')
  assert.equal(auditRows.length, 1)
  const [row] = auditRows

  assert.equal(row.action, 'UPDATE')
  assert.equal(row.module, 'HR')
  assert.equal(row.entityType, 'hr_employee')
  assert.equal(row.entityId, employeeId)
  assert.equal(row.actorUserId, USER.subject)
  assert.deepEqual(row.changedFields, ['employmentStatusId', 'confirmationDate'])
  assert.equal(row.beforeData.employmentStatus.code, 'PROBATION')
  assert.equal(row.afterData.employmentStatus.code, 'ACTIVE')
  assert.match(row.reason, /Employee confirmed effective \d{4}-\d{2}-\d{2}/)

  const serialised = JSON.stringify(row.beforeData) + JSON.stringify(row.afterData)
  for (const personal of ['Grace', 'Hopper', '1985-12-09', 'grace@example.com']) {
    assert.ok(!serialised.includes(personal), `audit payload must not contain ${personal}`)
  }
})

test('confirmation is refused when the employee is not in probation', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const before = storeSnapshot(harness.db)
  const error = await rejects(
    harness.employment.confirmation(
      employeeId,
      { employmentStatusId: EMPLOYMENT_STATUS.probation, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /not in probation/)
  assert.deepEqual(storeSnapshot(harness.db), before)
})

test('confirmation is refused when the employee is already confirmed', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness, { confirmationDate: '2026-12-01' })

  const error = await rejects(
    harness.employment.confirmation(
      employeeId,
      { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /already confirmed/)
})

test('confirmation is refused for a terminal employee', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness, {
    employeeNumber: 'EMP-3000',
    workEmail: 'retired@example.com',
    employmentStatusId: STATUS.terminated,
  })

  const error = await rejects(
    harness.employment.confirmation(
      employeeId,
      { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /already terminated/)
})

test('confirmation refuses a terminal target status', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness)

  const error = await rejects(
    harness.employment.confirmation(
      employeeId,
      { employmentStatusId: STATUS.terminated, effectiveDate: TODAY },
      ACTOR,
    ),
    ValidationError,
  )

  assert.equal(error.details[0].field, 'employmentStatusId')
  assert.match(error.details[0].message, /active, non-terminal/)
  assert.equal(historyOf(harness.db, employeeId).length, 1)
})

test('confirmation refuses a target status of the INACTIVE category', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness)

  await rejects(
    harness.employment.confirmation(
      employeeId,
      { employmentStatusId: STATUS.suspended, effectiveDate: TODAY },
      ACTOR,
    ),
    ValidationError,
  )
})

test('confirmation refuses an inactive target status row', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness)

  const error = await rejects(
    harness.employment.confirmation(
      employeeId,
      { employmentStatusId: EMPLOYMENT_STATUS.inactive, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /not active/)
})

test('confirmation refuses the current status as its own target', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness)

  await rejects(
    harness.employment.confirmation(
      employeeId,
      { employmentStatusId: EMPLOYMENT_STATUS.probation, effectiveDate: TODAY },
      ACTOR,
    ),
    ValidationError,
  )
})

// ---------------------------------------------------------------------------------------------
// Transfer
// ---------------------------------------------------------------------------------------------

test('transfer moves the employee and records the new assignment', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const result = await harness.employment.transfer(
    employeeId,
    { positionId: POSITION.a1child, effectiveDate: TODAY, reason: 'restructure' },
    ACTOR,
  )

  assert.equal(result.changeType, 'TRANSFER')
  assert.equal(result.previous.departmentId, DEPARTMENT.a1)
  assert.equal(result.current.departmentId, DEPARTMENT.a1child)
  assert.equal(result.current.branchId, BRANCH.a)
  assert.equal(result.current.employmentStatus.code, 'ACTIVE', 'a transfer is not a status change')

  const employee = employeeOf(harness.db, employeeId)
  assert.equal(employee.positionId, POSITION.a1child)
  assert.equal(employee.departmentId, DEPARTMENT.a1child)
  assert.equal(employee.branchId, BRANCH.a)

  const rows = historyOf(harness.db, employeeId)
  assert.equal(rows.length, 2)
  assert.equal(rows[1].changeType, 'TRANSFER')
  assert.equal(rows[1].positionId, POSITION.a1child)
  assert.equal(rows[1].departmentId, DEPARTMENT.a1child)
  assert.equal(rows[1].employmentStatusId, EMPLOYMENT_STATUS.active)
  assert.equal(rows[1].sourceTransferId, null)
  assert.equal(isoOf(rows[0].effectiveTo), TODAY)
})

test('transfer resolves the branch from the hierarchy and ignores a client branch', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const error = await rejects(
    harness.employment.transfer(
      employeeId,
      {
        positionId: POSITION.a1child,
        branchId: BRANCH.b,
        effectiveDate: TODAY,
      },
      ACTOR,
    ),
    ValidationError,
  )

  assert.equal(error.details[0].field, 'branchId')
  assert.equal(error.details[0].message, 'is not a writable field')
})

test('transfer refuses a declared department that contradicts the position', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const error = await rejects(
    harness.employment.transfer(
      employeeId,
      { positionId: POSITION.a1child, departmentId: DEPARTMENT.a1, effectiveDate: TODAY },
      ACTOR,
    ),
    ValidationError,
  )

  assert.equal(error.details[0].field, 'departmentId')
  assert.equal(historyOf(harness.db, employeeId).length, 1)
})

test('an explicit null departmentId is treated as undeclared and never looked up', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  // The fake is the only client here, so record what actually reached it: the department of the
  // position must be read once, and `where: { id: null }` must never appear. A null id is a Prisma
  // client validation error in production, which would surface as a 500.
  const lookups = []
  const original = harness.db.department.findUnique
  harness.db.department.findUnique = async (args) => {
    lookups.push(args?.where)
    return original.call(harness.db.department, args)
  }

  const result = await harness.employment.transfer(
    employeeId,
    { positionId: POSITION.a1child, departmentId: null, effectiveDate: TODAY },
    ACTOR,
  )

  assert.deepEqual(lookups, [{ id: DEPARTMENT.a1child }])
  assert.equal(result.current.departmentId, DEPARTMENT.a1child)
  assert.equal(historyOf(harness.db, employeeId)[1].departmentId, DEPARTMENT.a1child)
})


test('transfer authorises the destination as well as the source', async () => {
  const harness = createEmploymentHarness(
    scopedEmployeeAccess({
      scopeType: 'DEPARTMENT',
      departmentId: DEPARTMENT.a1,
      permissions: [
        'employee.read',
        'employee.create',
        'employee.update',
        'employee.transfer',
      ],
    }),
  )
  const employeeId = await hire(harness)

  const before = storeSnapshot(harness.db)
  const error = await rejects(
    harness.employment.transfer(
      employeeId,
      { positionId: POSITION.b1, effectiveDate: TODAY },
      ACTOR,
    ),
    ForbiddenError,
  )

  assert.match(error.message, /Forbidden/)
  assert.deepEqual(storeSnapshot(harness.db), before)
})

test('transfer refuses a position in a deleted department', async () => {
  const harness = createEmploymentHarness({
    extra: {
      position: [
        {
          id: '4e9d3a4e-6a1f-4c3e-9c8c-2f7f4e0d1a11',
          departmentId: DELETED_DEPARTMENT,
          designationId: DESIGNATION.base,
          code: 'POS-DELETED',
          isApproved: true,
          isActive: true,
        },
      ],
    },
  })
  const employeeId = await hire(harness)

  await rejects(
    harness.employment.transfer(
      employeeId,
      { positionId: '4e9d3a4e-6a1f-4c3e-9c8c-2f7f4e0d1a11', effectiveDate: TODAY },
      ACTOR,
    ),
    NotFoundError,
  )
})

test('transfer refuses an unapproved or inactive position', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const unapproved = await rejects(
    harness.employment.transfer(
      employeeId,
      { positionId: EXTRA_POSITION.unapproved, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )
  assert.match(unapproved.message, /not approved/)

  const inactive = await rejects(
    harness.employment.transfer(
      employeeId,
      { positionId: EXTRA_POSITION.inactive, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )
  assert.match(inactive.message, /not active/)
})

test('transfer refuses the position the employee already holds', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const error = await rejects(
    harness.employment.transfer(
      employeeId,
      { positionId: POSITION.a1, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /already holds/)
  assert.equal(historyOf(harness.db, employeeId).length, 1, 'a no-op writes no history')
})

test('transfer refuses an unknown position', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  await rejects(
    harness.employment.transfer(
      employeeId,
      { positionId: '11111111-1111-4111-8111-111111111111', effectiveDate: TODAY },
      ACTOR,
    ),
    NotFoundError,
  )
})

// ---------------------------------------------------------------------------------------------
// Promotion
// ---------------------------------------------------------------------------------------------

test('promotion records the previous and new designation through the position', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const result = await harness.employment.promotion(
    employeeId,
    { positionId: EXTRA_POSITION.senior, effectiveDate: TODAY, reason: 'annual review' },
    ACTOR,
  )

  assert.equal(result.changeType, 'PROMOTION')
  assert.equal(result.previous.positionId, POSITION.a1)
  assert.equal(result.current.positionId, EXTRA_POSITION.senior)

  const rows = historyOf(harness.db, employeeId)
  assert.equal(rows.length, 2)
  assert.equal(rows[1].changeType, 'PROMOTION')
  assert.equal(rows[1].positionId, EXTRA_POSITION.senior)
  assert.equal(rows[1].changeReason, 'annual review')

  // The designation is the position's, never a client value: a body naming it is refused.
  await rejects(
    harness.employment.promotion(
      employeeId,
      { positionId: EXTRA_POSITION.senior, designationId: DESIGNATION.senior, effectiveDate: TODAY },
      ACTOR,
    ),
    ValidationError,
  )
})

test('promotion refuses a position with the same designation', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const error = await rejects(
    harness.employment.promotion(
      employeeId,
      { positionId: POSITION.a1child, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /same designation/)
  assert.equal(historyOf(harness.db, employeeId).length, 1)
})

test('promotion refuses a lower grade and suggests nothing it cannot do', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const error = await rejects(
    harness.employment.promotion(
      employeeId,
      { positionId: EXTRA_POSITION.junior, effectiveDate: TODAY },
      ACTOR,
    ),
    ValidationError,
  )

  assert.equal(error.details[0].field, 'positionId')
  assert.match(error.details[0].message, /lower grade/)
})

test('promotion authorises the destination department as well', async () => {
  const harness = createEmploymentHarness(
    scopedEmployeeAccess({
      scopeType: 'DEPARTMENT',
      departmentId: DEPARTMENT.a1,
      permissions: ['employee.read', 'employee.create', 'employee.promote'],
    }),
  )
  const employeeId = await hire(harness)

  await rejects(
    harness.employment.promotion(
      employeeId,
      { positionId: EXTRA_POSITION.branchBSenior, effectiveDate: TODAY },
      ACTOR,
    ),
    ForbiddenError,
  )
})

test('promotion refuses an unapproved position', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  await rejects(
    harness.employment.promotion(
      employeeId,
      { positionId: EXTRA_POSITION.unapproved, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )
})

// ---------------------------------------------------------------------------------------------
// Status change
// ---------------------------------------------------------------------------------------------

test('the generic status operation follows the approved matrix', async () => {
  const cases = [
    { label: 'ACTIVE to ACTIVE, different status', from: EMPLOYMENT_STATUS.active, to: STATUS.confirmed },
    { label: 'ACTIVE to INACTIVE', from: EMPLOYMENT_STATUS.active, to: STATUS.suspended },
    { label: 'INACTIVE to ACTIVE', from: STATUS.suspended, to: EMPLOYMENT_STATUS.active },
  ]

  for (const [index, scenario] of cases.entries()) {
    const harness = createEmploymentHarness()
    const employeeId = await hire(harness, {
      employeeNumber: `EMP-40${index}`,
      workEmail: `matrix-${index}@example.com`,
      employmentStatusId: scenario.from,
    })

    const result = await harness.employment.changeStatus(
      employeeId,
      { employmentStatusId: scenario.to, effectiveDate: TODAY },
      ACTOR,
    )

    assert.equal(result.changeType, 'STATUS_CHANGE', scenario.label)
    assert.equal(result.current.employmentStatusId, scenario.to, scenario.label)
    assert.equal(historyOf(harness.db, employeeId)[1].employmentStatusId, scenario.to, scenario.label)
  }
})

test('the generic status operation never sets a terminal status', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const error = await rejects(
    harness.employment.changeStatus(
      employeeId,
      { employmentStatusId: STATUS.terminated, effectiveDate: TODAY },
      ACTOR,
    ),
    ValidationError,
  )

  assert.match(error.details[0].message, /termination operation/)
  assert.equal(employeeOf(harness.db, employeeId).employmentStatusId, EMPLOYMENT_STATUS.active)
})

test('a terminal status is absorbing', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness, {
    employeeNumber: 'EMP-5000',
    workEmail: 'finished@example.com',
    employmentStatusId: STATUS.terminated,
  })

  const error = await rejects(
    harness.employment.changeStatus(
      employeeId,
      { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /already terminated/)
  assert.equal(historyOf(harness.db, employeeId).length, 1)
})

test('the generic status operation refuses the current status', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  await rejects(
    harness.employment.changeStatus(
      employeeId,
      { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY },
      ACTOR,
    ),
    ValidationError,
  )
})

// ---------------------------------------------------------------------------------------------
// Termination
// ---------------------------------------------------------------------------------------------

test('termination sets the terminal status, the date and the reason', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const result = await harness.employment.termination(
    employeeId,
    { employmentStatusId: STATUS.terminated, effectiveDate: TODAY, reason: 'resignation' },
    ACTOR,
  )

  assert.equal(result.changeType, 'SEPARATION')
  assert.equal(result.current.employmentStatus.code, 'TERMINATED')
  assert.equal(result.current.terminationDate, TODAY)

  const employee = employeeOf(harness.db, employeeId)
  assert.equal(employee.employmentStatusId, STATUS.terminated)
  assert.equal(isoOf(employee.terminationDate), TODAY)
  assert.equal(employee.terminationReason, 'resignation')

  const rows = historyOf(harness.db, employeeId)
  assert.equal(rows[1].changeType, 'SEPARATION')
  assert.equal(rows[1].employmentStatusId, STATUS.terminated)
  assert.equal(rows[1].changeReason, 'resignation')
})

test('termination resolves the only terminal status when the caller names none', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const result = await harness.employment.termination(
    employeeId,
    { effectiveDate: TODAY },
    ACTOR,
  )

  assert.equal(result.current.employmentStatusId, STATUS.terminated)
})

test('termination requires a status when several terminal statuses exist', async () => {
  const harness = createEmploymentHarness({
    seedOverrides: {
      employmentStatus: [
        { id: STATUS.terminated, code: 'TERMINATED', name: 'Terminated', statusCategory: 'TERMINAL', isTerminal: true, isActive: true },
        { id: STATUS.archive, code: 'ARCHIVED', name: 'Archived', statusCategory: 'TERMINAL', isTerminal: true, isActive: true },
      ],
    },
  })
  const employeeId = await hire(harness)

  const error = await rejects(
    harness.employment.termination(employeeId, { effectiveDate: TODAY }, ACTOR),
    ValidationError,
  )

  assert.match(error.details[0].message, /more than one terminal status/)

  const named = await harness.employment.termination(
    employeeId,
    { employmentStatusId: STATUS.archive, effectiveDate: TODAY },
    ACTOR,
  )
  assert.equal(named.current.employmentStatusId, STATUS.archive)
})

test('termination refuses to guess when no terminal status is configured', async () => {
  const harness = createEmploymentHarness({ seedOverrides: { employmentStatus: [] } })
  const employeeId = await hire(harness)

  const error = await rejects(
    harness.employment.termination(employeeId, { effectiveDate: TODAY }, ACTOR),
    ValidationError,
  )

  assert.match(error.details[0].message, /no active terminal status exists/)
})

test('termination refuses an employee who is already terminated', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  await harness.employment.termination(
    employeeId,
    { employmentStatusId: STATUS.terminated, effectiveDate: TODAY },
    ACTOR,
  )

  harness.setBusinessDate('2026-12-23')
  const error = await rejects(
    harness.employment.termination(
      employeeId,
      { employmentStatusId: STATUS.terminated, effectiveDate: '2026-12-23' },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /already terminated/)
  assert.equal(historyOf(harness.db, employeeId).length, 2)
})

test('termination refuses a target status that is not terminal', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const error = await rejects(
    harness.employment.termination(
      employeeId,
      { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY },
      ACTOR,
    ),
    ValidationError,
  )

  assert.match(error.details[0].message, /terminal status/)
})

test('termination never soft-deletes or deactivates the record', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  await harness.employment.termination(
    employeeId,
    { employmentStatusId: STATUS.terminated, effectiveDate: TODAY, reason: 'end of contract' },
    ACTOR,
  )

  const employee = employeeOf(harness.db, employeeId)
  assert.equal(employee.deletedAt ?? null, null)
  assert.equal(employee.isActive, true)

  const directory = await harness.employees.list({}, ACTOR)
  assert.ok(
    directory.data.some((entry) => entry.id === employeeId),
    'a terminated employee stays in the directory',
  )
})


// ---------------------------------------------------------------------------------------------
// Terminal absorption across every operation (corrective hardening, C1)
//
// A terminal status absorbs every lifecycle operation, not only a status change. The rule lives
// once in the shared transition path, so these tests exist to prove it is reached through each of
// the five operations and that a rejection leaves nothing behind.
// ---------------------------------------------------------------------------------------------

/** An employee whose employment has been terminated through the service. */
async function terminateAnEmployee(harness, overrides = {}) {
  const employeeId = await hire(harness, {
    employeeNumber: 'EMP-9100',
    workEmail: 'ended@example.com',
    ...overrides,
  })

  await harness.employment.termination(
    employeeId,
    { employmentStatusId: STATUS.terminated, effectiveDate: TODAY, reason: 'resignation' },
    ACTOR,
  )

  return employeeId
}

/** Data drift the service must survive: a termination date recorded on a nonterminal status. */
function recordTerminationDateOnly(harness, employeeId) {
  employeeOf(harness.db, employeeId).terminationDate = new Date('2026-12-20T00:00:00.000Z')
}

test('a terminated employee cannot be transferred', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await terminateAnEmployee(harness)

  harness.setBusinessDate('2026-12-23')
  const before = storeSnapshot(harness.db)
  const error = await rejects(
    harness.employment.transfer(
      employeeId,
      { positionId: POSITION.a1child, effectiveDate: '2026-12-23' },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /already terminated/)
  assert.deepEqual(storeSnapshot(harness.db), before)
})

test('a terminated employee cannot be promoted', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await terminateAnEmployee(harness)

  harness.setBusinessDate('2026-12-23')
  const before = storeSnapshot(harness.db)
  const error = await rejects(
    harness.employment.promotion(
      employeeId,
      { positionId: EXTRA_POSITION.senior, effectiveDate: '2026-12-23' },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /already terminated/)
  assert.deepEqual(storeSnapshot(harness.db), before)
})

test('an employee with a termination date cannot be transferred, even on a nonterminal status', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)
  recordTerminationDateOnly(harness, employeeId)

  const before = storeSnapshot(harness.db)
  const error = await rejects(
    harness.employment.transfer(
      employeeId,
      { positionId: POSITION.a1child, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /already has a termination date \(2026-12-20\)/)
  assert.deepEqual(storeSnapshot(harness.db), before)
})

test('an employee with a termination date cannot be promoted, even on a nonterminal status', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)
  recordTerminationDateOnly(harness, employeeId)

  const before = storeSnapshot(harness.db)
  const error = await rejects(
    harness.employment.promotion(
      employeeId,
      { positionId: EXTRA_POSITION.senior, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /already has a termination date \(2026-12-20\)/)
  assert.deepEqual(storeSnapshot(harness.db), before)
})

test('every lifecycle operation is refused once employment has ended, with no write and no audit', async () => {
  const operations = [
    ['confirmation', { employmentStatusId: EMPLOYMENT_STATUS.active }],
    ['transfer', { positionId: POSITION.a1child }],
    ['promotion', { positionId: EXTRA_POSITION.senior }],
    ['changeStatus', { employmentStatusId: EMPLOYMENT_STATUS.inactive }],
    ['termination', { employmentStatusId: STATUS.terminated, reason: 'again' }],
  ]

  for (const [operation, body] of operations) {
    const harness = createEmploymentHarness()
    const employeeId = await terminateAnEmployee(harness)
    harness.setBusinessDate('2026-12-23')
    const before = storeSnapshot(harness.db)

    const error = await rejects(
      harness.employment[operation](
        employeeId,
        { ...body, effectiveDate: '2026-12-23' },
        ACTOR,
      ),
      ConflictError,
    )

    assert.match(error.message, /already terminated/, operation)
    assert.deepEqual(storeSnapshot(harness.db), before, operation)
    assert.equal(harness.db.$store.auditLog.filter((row) => row.action === 'UPDATE').length, 1, operation)
  }
})

test('a live employment still transitions through confirmation, transfer and promotion', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness)

  await harness.employment.confirmation(
    employeeId,
    { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY },
    ACTOR,
  )

  harness.setBusinessDate('2026-12-23')
  await harness.employment.transfer(
    employeeId,
    { positionId: POSITION.a1child, effectiveDate: '2026-12-23' },
    ACTOR,
  )

  harness.setBusinessDate('2026-12-24')
  await harness.employment.promotion(
    employeeId,
    { positionId: EXTRA_POSITION.senior, effectiveDate: '2026-12-24' },
    ACTOR,
  )

  const history = historyOf(harness.db, employeeId)
  assert.deepEqual(
    history.map((row) => row.changeType),
    ['HIRE', 'CONFIRMATION', 'TRANSFER', 'PROMOTION'],
  )
  assert.equal(history[0].effectiveTo !== null, true)
  assert.equal(history.at(-1).effectiveTo, null)
  assert.equal(employeeOf(harness.db, employeeId).terminationDate ?? null, null)
})

// ---------------------------------------------------------------------------------------------
// Effective dates
// ---------------------------------------------------------------------------------------------

test('a backdated transition is refused', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness)

  const error = await rejects(
    harness.employment.confirmation(
      employeeId,
      { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: '2026-12-21' },
      ACTOR,
    ),
    ValidationError,
  )

  assert.equal(error.details[0].field, 'effectiveDate')
  assert.match(error.details[0].message, /current business date, 2026-12-22/)
  assert.equal(historyOf(harness.db, employeeId).length, 1)
})

test('a future-dated transition is refused', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness)

  await rejects(
    harness.employment.confirmation(
      employeeId,
      { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: '2026-12-23' },
      ACTOR,
    ),
    ValidationError,
  )
})

test('the business date follows the clock, not the server timezone', async () => {
  const lateEvening = createEmploymentHarness({ now: new Date('2026-12-22T23:30:00.000Z') })
  const lateEmployee = await hireInProbation(lateEvening)
  await lateEvening.employment.confirmation(
    lateEmployee,
    { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: '2026-12-22' },
    ACTOR,
  )

  const afterMidnight = createEmploymentHarness({ now: new Date('2026-12-23T00:30:00.000Z') })
  const nextEmployee = await hireInProbation(afterMidnight)
  await rejects(
    afterMidnight.employment.confirmation(
      nextEmployee,
      { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: '2026-12-22' },
      ACTOR,
    ),
    ValidationError,
  )
})

test('an effective date must be an ISO calendar date', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness)

  for (const value of ['22/12/2026', '2026-02-30', '2026-12-22T00:00:00Z', 20261222]) {
    const error = await rejects(
      harness.employment.confirmation(
        employeeId,
        { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: value },
        ACTOR,
      ),
      ValidationError,
    )
    assert.equal(error.details[0].field, 'effectiveDate', `value ${String(value)}`)
  }
})

test('a second transition on the same date is refused before any write', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness)

  await harness.employment.confirmation(
    employeeId,
    { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY },
    ACTOR,
  )

  const before = storeSnapshot(harness.db)
  const error = await rejects(
    harness.employment.promotion(
      employeeId,
      { positionId: EXTRA_POSITION.senior, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /already recorded for this employee on 2026-12-22/)
  assert.deepEqual(storeSnapshot(harness.db), before)
})

// ---------------------------------------------------------------------------------------------
// History integrity and transactions
// ---------------------------------------------------------------------------------------------

test('the employee record and its open period must agree', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  // Drift the employee away from the period without recording it.
  employeeOf(harness.db, employeeId).departmentId = DEPARTMENT.a1child

  const error = await rejects(
    harness.employment.transfer(
      employeeId,
      { positionId: EXTRA_POSITION.branchBSenior, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /out of step with the employee record/)
})

test('an employee with no open period cannot transition', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const open = openPeriod(harness.db, employeeId)
  open.effectiveTo = new Date('2026-06-01T00:00:00.000Z')

  const error = await rejects(
    harness.employment.promotion(
      employeeId,
      { positionId: EXTRA_POSITION.senior, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /no open employment period/)
})

test('the previous period is closed before the successor is inserted', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)
  const previousId = openPeriod(harness.db, employeeId).id

  // `ex_hr_employment_history_no_overlap` is non-deferrable and an open period runs to infinity,
  // so the successor may only be inserted once the predecessor has been closed.
  let closedWhenInserted = null
  harness.db.$hooks.beforeCreate.employmentHistory = () => {
    const previous = harness.db.$store.employmentHistory.find((row) => row.id === previousId)
    closedWhenInserted = previous.effectiveTo ?? null
  }

  await harness.employment.promotion(
    employeeId,
    { positionId: EXTRA_POSITION.senior, effectiveDate: TODAY },
    ACTOR,
  )

  assert.ok(closedWhenInserted instanceof Date, 'the open period must be closed first')
  assert.equal(isoOf(closedWhenInserted), TODAY)
  assert.equal(historyOf(harness.db, employeeId).length, 2)
})

test('each transition locks the employee row before it writes', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const rawBefore = harness.db.rawQueries.length
  await harness.employment.promotion(
    employeeId,
    { positionId: EXTRA_POSITION.senior, effectiveDate: TODAY },
    ACTOR,
  )

  const issued = harness.db.rawQueries.slice(rawBefore)
  assert.deepEqual(
    issued.map((call) => call.statement),
    ['employee FOR UPDATE'],
  )
  assert.deepEqual(issued[0].values, [employeeId])
})

test('a change between the lock and the write rolls the transition back', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  // Simulates a writer that did not take the lock: the fake cannot model the lock's blocking.
  harness.db.$hooks.beforeCreate.employmentHistory = () => {
    employeeOf(harness.db, employeeId).employmentStatusId = STATUS.suspended
  }

  const before = storeSnapshot(harness.db)
  const error = await rejects(
    harness.employment.promotion(
      employeeId,
      { positionId: EXTRA_POSITION.senior, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.match(error.message, /Employee changed while the transition was being recorded/)
  assert.deepEqual(storeSnapshot(harness.db), before)
})

test('an audit failure rolls back the employee and the history row', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const failing = createEmploymentServiceWithFailingAudit(harness)
  const before = storeSnapshot(harness.db)

  const error = await rejects(
    failing.promotion(
      employeeId,
      { positionId: EXTRA_POSITION.senior, effectiveDate: TODAY },
      ACTOR,
    ),
    Error,
  )
  assert.match(error.message, /audit unavailable/)

  assert.deepEqual(storeSnapshot(harness.db), before)
})

/**
 * The service with an audit writer that always fails.
 *
 * The point of the test is that the transaction is responsible for the rollback, not the service.
 */
function createEmploymentServiceWithFailingAudit(harness) {
  return createEmploymentService({
    getDb: () => harness.db,
    audit: {
      async record() {
        throw new Error('audit unavailable')
      },
    },
    authorization: harness.authz,
    now: () => harness.clock.now,
  })
}

test('a failed transition leaves no partial history, employee or audit row', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)

  const before = storeSnapshot(harness.db)
  await rejects(
    harness.employment.transfer(
      employeeId,
      { positionId: EXTRA_POSITION.unapproved, effectiveDate: TODAY },
      ACTOR,
    ),
    ConflictError,
  )

  assert.deepEqual(storeSnapshot(harness.db), before)
})

test('the full lifecycle leaves a complete, ordered history', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hireInProbation(harness)

  await harness.employment.confirmation(
    employeeId,
    { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: '2026-12-22' },
    ACTOR,
  )
  harness.setBusinessDate('2026-12-23')
  await harness.employment.transfer(
    employeeId,
    { positionId: POSITION.a1child, effectiveDate: '2026-12-23' },
    ACTOR,
  )
  harness.setBusinessDate('2026-12-24')
  await harness.employment.promotion(
    employeeId,
    { positionId: EXTRA_POSITION.senior, effectiveDate: '2026-12-24' },
    ACTOR,
  )
  harness.setBusinessDate('2026-12-25')
  await harness.employment.changeStatus(
    employeeId,
    { employmentStatusId: STATUS.suspended, effectiveDate: '2026-12-25' },
    ACTOR,
  )
  harness.setBusinessDate('2026-12-26')
  await harness.employment.termination(
    employeeId,
    { employmentStatusId: STATUS.terminated, effectiveDate: '2026-12-26', reason: 'resigned' },
    ACTOR,
  )

  const rows = historyOf(harness.db, employeeId)
  assert.deepEqual(
    rows.map((row) => row.changeType),
    ['HIRE', 'CONFIRMATION', 'TRANSFER', 'PROMOTION', 'STATUS_CHANGE', 'SEPARATION'],
  )

  // Each row is closed by the row that follows it, and only the last one is open.
  for (const [index, row] of rows.entries()) {
    const next = rows[index + 1]
    if (next === undefined) {
      assert.equal(row.effectiveTo, null, 'the last period stays open')
    } else {
      assert.equal(isoOf(row.effectiveTo), isoOf(next.effectiveFrom))
    }
  }

  // One CREATE for the hire plus one UPDATE per transition.
  assert.equal(harness.db.$store.auditLog.length, 6)
  assert.equal(isoOf(employeeOf(harness.db, employeeId).terminationDate), '2026-12-26')
})

test('an unknown employee is a 404 and nothing is written', async () => {
  const harness = createEmploymentHarness()
  const before = storeSnapshot(harness.db)

  await rejects(
    harness.employment.confirmation(
      '11111111-1111-4111-8111-111111111111',
      { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY },
      ACTOR,
    ),
    NotFoundError,
  )

  assert.deepEqual(storeSnapshot(harness.db), before)
})

test('a soft-deleted employee cannot transition', async () => {
  const harness = createEmploymentHarness()
  const employeeId = await hire(harness)
  employeeOf(harness.db, employeeId).deletedAt = new Date('2026-12-20T00:00:00.000Z')

  await rejects(
    harness.employment.promotion(
      employeeId,
      { positionId: EXTRA_POSITION.senior, effectiveDate: TODAY },
      ACTOR,
    ),
    NotFoundError,
  )
})

test('every operation requires its own permission', async () => {
  const harness = createEmploymentHarness(
    scopedEmployeeAccess({ permissions: ['employee.read', 'employee.create', 'employee.update'] }),
  )
  const employeeId = await hireInProbation(harness)

  await rejects(
    harness.employment.confirmation(
      employeeId,
      { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY },
      ACTOR,
    ),
    ForbiddenError,
  )
  await rejects(
    harness.employment.transfer(
      employeeId,
      { positionId: POSITION.a1child, effectiveDate: TODAY },
      ACTOR,
    ),
    ForbiddenError,
  )
  await rejects(
    harness.employment.promotion(
      employeeId,
      { positionId: EXTRA_POSITION.senior, effectiveDate: TODAY },
      ACTOR,
    ),
    ForbiddenError,
  )
  await rejects(
    harness.employment.changeStatus(
      employeeId,
      { employmentStatusId: STATUS.suspended, effectiveDate: TODAY },
      ACTOR,
    ),
    ForbiddenError,
  )
  await rejects(
    harness.employment.termination(
      employeeId,
      { employmentStatusId: STATUS.terminated, effectiveDate: TODAY },
      ACTOR,
    ),
    ForbiddenError,
  )

  assert.equal(historyOf(harness.db, employeeId).length, 1)
  assert.equal(
    harness.db.$store.auditLog.filter((entry) => entry.action === 'UPDATE').length,
    0,
    'a refused operation writes no audit row',
  )
})
