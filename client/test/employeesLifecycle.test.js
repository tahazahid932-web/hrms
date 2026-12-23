import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CONFIRMATION_RULES,
  PROMOTION_RULES,
  STATUS_CHANGE_RULES,
  TERMINATION_RULES,
  TRANSFER_RULES,
} from './support/serverContracts.js'
import { SYSTEM_ROLE_PERMISSIONS } from '../../server/src/provisioning/roleCatalogue.js'
import {
  EMPLOYEE_ROUTES,
} from '../src/modules/employees/paths.js'
import {
  LIFECYCLE_ACTIONS,
  PAYLOAD_BUILDERS,
  STATUS_TRANSITION_MATRIX,
  buildConfirmationPayload,
  buildPromotionPayload,
  buildStatusChangePayload,
  buildTerminationPayload,
  buildTransferPayload,
  confirmationEligibility,
  hasEmploymentEnded,
  lifecycleActions,
} from '../src/modules/employees/viewModel.js'

/**
 * The five employment lifecycle operations.
 *
 * The rules these tests pin are the ones that decide whether the interface is honest:
 *
 * - **each operation sends only its own fields.** The server rejects an unknown field with `400`
 *   naming it, so a promotion body that carried a status would fail — and a client that offered the
 *   field would be offering something that cannot work. The rule sets are imported from the server,
 *   so this is a contract test rather than a restatement.
 * - **an ended employment offers nothing.** The server refuses every one of the five on it, and a
 *   terminated employee still carries `isActive: true`, so the interface must derive "ended" from
 *   the status category and the termination date.
 * - **the role matrix is the server's.** Only `SYSTEM_ADMIN` and `HR_ADMIN` hold any of the five
 *   permissions. That is a policy the client must not invent, so it is read from the catalogue.
 */

/** A profile in the shape `GET /employees/:id` answers with. */
function profile(overrides = {}) {
  return {
    id: 'e-1',
    employeeNumber: 'SW-0001',
    personal: { firstName: 'Ada', middleName: null, lastName: 'Lovelace', preferredName: null },
    organisationalAssignment: {
      branch: { id: 'b-1', code: 'HQ', name: 'Head office' },
      department: { id: 'd-1', code: 'ENG', name: 'Engineering' },
      position: { id: 'p-1', code: 'POS-1', title: 'Engineer' },
      manager: { id: 'e-9', employeeNumber: 'SW-0009', firstName: 'Grace', lastName: 'Hopper' },
    },
    employment: {
      employmentType: { id: 't-1', code: 'PERM', name: 'Permanent' },
      employmentStatus: { id: 's-probation', code: 'PROBATION', name: 'Probation', statusCategory: 'ACTIVE' },
      employeeCategory: 'OFFICE',
      hireDate: '2024-01-02T00:00:00.000Z',
      confirmationDate: null,
      terminationDate: null,
      terminationReason: null,
      isActive: true,
    },
    ...overrides,
  }
}

const ALL = () => true
const NONE = () => false

// ------------------------------------------------------------------ bodies

test('each operation is its own route body, and every builder has an action', () => {
  assert.deepEqual(Object.keys(PAYLOAD_BUILDERS).sort(), LIFECYCLE_ACTIONS.map((entry) => entry.key).sort())
})

test('a confirmation body is a status, an effective date and an optional reason', () => {
  const { payload, errors } = buildConfirmationPayload({
    employmentStatusId: 's-active',
    effectiveDate: '2026-12-21',
    reason: 'Passed probation',
  })

  assert.deepEqual(errors, {})
  assert.deepEqual(payload, { employmentStatusId: 's-active', effectiveDate: '2026-12-21', reason: 'Passed probation' })
  assert.deepEqual(Object.keys(payload).sort(), Object.keys(CONFIRMATION_RULES).sort())
})

test('a transfer body names a position and never a department', () => {
  const { payload } = buildTransferPayload({ positionId: 'p-human', effectiveDate: '2026-12-21' })

  assert.deepEqual(payload, { positionId: 'p-human', effectiveDate: '2026-12-21' })
  assert.equal(Object.hasOwn(payload, 'departmentId'), false, 'the department follows the position')

  // The server accepts `departmentId` only as a declaration; the client has nothing to declare.
  assert.ok(Object.hasOwn(TRANSFER_RULES, 'departmentId'))
})

test('a promotion body carries no status, because promotion cannot change one', () => {
  const { payload } = buildPromotionPayload({
    positionId: 'p-senior',
    effectiveDate: '2026-12-21',
    employmentStatusId: 's-active',
  })

  assert.deepEqual(payload, { positionId: 'p-senior', effectiveDate: '2026-12-21' })
  assert.equal(Object.hasOwn(payload, 'employmentStatusId'), false)
  assert.equal(Object.hasOwn(PROMOTION_RULES, 'employmentStatusId'), false)
})

test('a status change body carries no position, because it cannot move anybody', () => {
  const { payload } = buildStatusChangePayload({
    employmentStatusId: 's-leave',
    positionId: 'p-2',
    effectiveDate: '2026-12-21',
  })

  assert.deepEqual(payload, { employmentStatusId: 's-leave', effectiveDate: '2026-12-21' })
  assert.equal(Object.hasOwn(payload, 'positionId'), false)
  assert.equal(Object.hasOwn(STATUS_CHANGE_RULES, 'positionId'), false)
})

test('a termination body carries no structural field, and the status is optional', () => {
  const withoutStatus = buildTerminationPayload({ effectiveDate: '2026-12-21', reason: 'Resignation' })
  assert.deepEqual(withoutStatus.payload, { effectiveDate: '2026-12-21', reason: 'Resignation' })

  const withStatus = buildTerminationPayload({ employmentStatusId: 's-terminated', effectiveDate: '2026-12-21' })
  assert.deepEqual(withStatus.payload, { employmentStatusId: 's-terminated', effectiveDate: '2026-12-21' })

  for (const field of ['positionId', 'departmentId', 'branchId', 'employmentTypeId']) {
    assert.equal(Object.hasOwn(TERMINATION_RULES, field), false, field)
  }
})

test('every body is refused without an effective date, and none is backdated by the client', () => {
  for (const [key, build] of Object.entries(PAYLOAD_BUILDERS)) {
    const built = build({ employmentStatusId: 's-1', positionId: 'p-1' })
    assert.equal(built.payload, null, key)
    assert.match(built.errors.effectiveDate, /Enter an effective date/, key)
  }

  const malformed = buildTerminationPayload({ effectiveDate: '21/12/2026' })
  assert.equal(malformed.payload, null)
  assert.match(malformed.errors.effectiveDate, /must be a date/)
})

test('a reason longer than the column is refused here, with the column’s own limit', () => {
  const built = buildTerminationPayload({ effectiveDate: '2026-12-21', reason: 'x'.repeat(301) })

  assert.equal(built.payload, null)
  assert.match(built.errors.reason, /at most 300 characters/)
})

test('every payload key is one the operation’s own rule set accepts', () => {
  const rulesets = {
    confirmation: CONFIRMATION_RULES,
    transfer: TRANSFER_RULES,
    promotion: PROMOTION_RULES,
    status: STATUS_CHANGE_RULES,
    termination: TERMINATION_RULES,
  }

  const values = {
    employmentStatusId: 's-1',
    positionId: 'p-1',
    effectiveDate: '2026-12-21',
    reason: 'Recorded by the test',
  }

  for (const [key, rules] of Object.entries(rulesets)) {
    const { payload } = PAYLOAD_BUILDERS[key](values)
    assert.ok(payload !== null, key)

    const accepted = new Set(Object.keys(rules))
    for (const field of Object.keys(payload)) {
      assert.ok(accepted.has(field), `${key} sends ${field}, which its rules do not accept`)
    }
  }
})

// ------------------------------------------------------------------ policy

test('the status matrix is the server’s: active and inactive interchange, terminal absorbs', () => {
  assert.deepEqual([...STATUS_TRANSITION_MATRIX.ACTIVE], ['ACTIVE', 'INACTIVE'])
  assert.deepEqual([...STATUS_TRANSITION_MATRIX.INACTIVE], ['ACTIVE', 'INACTIVE'])
  assert.deepEqual([...STATUS_TRANSITION_MATRIX.TERMINAL], [])
})

test('employment that has ended is recognised from either of the server’s two signals', () => {
  assert.equal(hasEmploymentEnded(profile()), false)

  assert.equal(
    hasEmploymentEnded(
      profile({
        employment: { ...profile().employment, terminationDate: '2026-11-30T00:00:00.000Z' },
      }),
    ),
    true,
  )

  assert.equal(
    hasEmploymentEnded(
      profile({
        employment: {
          ...profile().employment,
          employmentStatus: { id: 's-t', code: 'TERMINATED', name: 'Terminated', statusCategory: 'TERMINAL' },
        },
      }),
    ),
    true,
  )

  // A terminated employee keeps `isActive: true`; the flag must not be read as "still employed".
  assert.equal(profile().employment.isActive, true)
})

test('confirmation is offered only for an employee who is on probation and unconfirmed', () => {
  assert.deepEqual(confirmationEligibility(profile()), { available: true, reason: null })

  const confirmed = profile({
    employment: { ...profile().employment, confirmationDate: '2025-07-02T00:00:00.000Z' },
  })
  assert.equal(confirmationEligibility(confirmed).available, false)
  assert.match(confirmationEligibility(confirmed).reason, /already has a confirmation date/)

  const active = profile({
    employment: {
      ...profile().employment,
      employmentStatus: { id: 's-active', code: 'ACTIVE', name: 'Active', statusCategory: 'ACTIVE' },
    },
  })
  assert.equal(confirmationEligibility(active).available, false)
  assert.match(confirmationEligibility(active).reason, /PROBATION/)
})

test('an account without a lifecycle permission is not shown the operation at all', () => {
  const offered = lifecycleActions({ record: profile(), permitted: NONE })

  assert.equal(offered.length, LIFECYCLE_ACTIONS.length)
  assert.equal(offered.every((entry) => entry.permitted === false), true)
  assert.equal(offered.every((entry) => entry.available === false), true)
})

test('an ended employment is drawn but disabled, with the reason beside it', () => {
  const record = profile({
    employment: { ...profile().employment, terminationDate: '2026-11-30T00:00:00.000Z' },
  })
  const offered = lifecycleActions({ record, permitted: ALL })

  assert.equal(offered.every((entry) => entry.permitted === true), true)
  assert.equal(offered.every((entry) => entry.available === false), true)
  for (const entry of offered) assert.match(entry.reason, /read-only/)
})

test('confirmation is the only operation an active, confirmed employee cannot use', () => {
  const record = profile({
    employment: {
      ...profile().employment,
      employmentStatus: { id: 's-active', code: 'ACTIVE', name: 'Active', statusCategory: 'ACTIVE' },
      confirmationDate: '2025-07-02T00:00:00.000Z',
    },
  })
  const offered = lifecycleActions({ record, permitted: ALL })
  const byKey = Object.fromEntries(offered.map((entry) => [entry.key, entry]))

  assert.equal(byKey.confirmation.available, false)
  for (const key of ['transfer', 'promotion', 'status', 'termination']) {
    assert.equal(byKey[key].available, true, key)
  }
})

// ------------------------------------------------------------------ role matrix

test('the lifecycle permissions belong to the two roles the catalogue says, and to no other', () => {
  const lifecycle = LIFECYCLE_ACTIONS.map((entry) => entry.permission)
  const holders = Object.entries(SYSTEM_ROLE_PERMISSIONS)
    .filter(([, permissions]) => lifecycle.some((code) => permissions.includes(code)))
    .map(([role]) => role)
    .sort()

  assert.deepEqual(holders, ['HR_ADMIN', 'SYSTEM_ADMIN'])
})

test('a screen for each role shows exactly the operations that role may perform', () => {
  const expectations = {
    SYSTEM_ADMIN: 5,
    HR_ADMIN: 5,
    HR_MANAGER: 0,
    OPERATIONS_MANAGER: 0,
    DEPARTMENT_MANAGER: 0,
  }

  for (const [role, count] of Object.entries(expectations)) {
    const permissions = SYSTEM_ROLE_PERMISSIONS[role]
    const permitted = (code) => permissions.includes(code)
    const drawn = lifecycleActions({ record: profile(), permitted }).filter((entry) => entry.permitted)

    assert.equal(drawn.length, count, role)
    // Whatever is drawn has to be usable: this employee is on probation and has not been confirmed,
    // so no permitted operation is disabled by the record's own state.
    assert.equal(
      drawn.every((entry) => entry.available === true),
      true,
      role,
    )
  }
})

test('an HR manager may read and edit a record but sees no employment action', () => {
  const permissions = SYSTEM_ROLE_PERMISSIONS.HR_MANAGER
  const permitted = (code) => permissions.includes(code)

  assert.equal(permitted('employee.read'), true)
  assert.equal(permitted('employee.update'), true)
  assert.equal(lifecycleActions({ record: profile(), permitted }).some((entry) => entry.permitted), false)
})

// ------------------------------------------------------------------ routes

test('the directory route is the path the navigation registry uses', async () => {
  const { NAV_GROUPS } = await import('../src/access/navigation.js')
  const people = NAV_GROUPS.find((group) => group.id === 'people')
  const employees = people.items.find((item) => item.id === 'employees')

  assert.equal(employees.path, EMPLOYEE_ROUTES.DIRECTORY)
  assert.equal(employees.state, 'ready')
  assert.equal(employees.permission, 'employee.read')
})
