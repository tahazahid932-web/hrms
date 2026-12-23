import assert from 'node:assert/strict'
import test from 'node:test'
import { PermissionAction } from '@prisma/client'
import {
  IMPLEMENTED_PERMISSIONS,
  IMPLEMENTED_PERMISSION_CODES,
  PERMISSION,
} from '../src/provisioning/permissionCatalogue.js'
import { SYSTEM_ROLE_PERMISSIONS, SYSTEM_ROLES } from '../src/provisioning/roleCatalogue.js'
import { provisionRbac } from '../src/provisioning/rbacProvisioning.service.js'
import { createEmploymentRoutes } from '../src/routes/employment.routes.js'
import { createAuditService } from '../src/services/audit.service.js'
import {
  PROBATION_STATUS_CODE,
  STATUS_TRANSITION_MATRIX,
  TERMINATION_SOURCE_CATEGORIES,
} from '../src/services/employment.service.js'
import { BUSINESS_TIMEZONE, businessToday, isoDateOf } from '../src/utils/businessDate.js'
import { createFakeDb } from './support/fakeDb.js'

/**
 * The A6 policy itself: the transition matrix, the effective-date rule and the permission wiring.
 *
 * These are the parts a reviewer should be able to read without following a request through the
 * service, so they are asserted directly rather than only through a transition.
 */

// ---------------------------------------------------------------------------------------------
// Status policy
// ---------------------------------------------------------------------------------------------

test('the approved transition matrix is what the code enforces', () => {
  assert.deepEqual(STATUS_TRANSITION_MATRIX, {
    ACTIVE: ['ACTIVE', 'INACTIVE'],
    INACTIVE: ['ACTIVE', 'INACTIVE'],
    TERMINAL: [],
  })
})

test('no generic transition enters a terminal status', () => {
  for (const [source, targets] of Object.entries(STATUS_TRANSITION_MATRIX)) {
    assert.ok(
      !targets.includes('TERMINAL'),
      `${source} must not reach TERMINAL through the generic status operation`,
    )
  }
})

test('a terminal status is absorbing', () => {
  assert.deepEqual([...STATUS_TRANSITION_MATRIX.TERMINAL], [])
  assert.ok(!TERMINATION_SOURCE_CATEGORIES.includes('TERMINAL'))
})

test('termination may start from exactly the two live categories', () => {
  assert.deepEqual([...TERMINATION_SOURCE_CATEGORIES], ['ACTIVE', 'INACTIVE'])
})

test('confirmation recognises one probation code', () => {
  assert.equal(PROBATION_STATUS_CODE, 'PROBATION')
})

// ---------------------------------------------------------------------------------------------
// Effective dates
// ---------------------------------------------------------------------------------------------

test('the business timezone defaults to UTC, explicitly', () => {
  assert.equal(BUSINESS_TIMEZONE, 'UTC')
})

test('the business date is read in the business timezone, not the host timezone', () => {
  assert.equal(businessToday(new Date('2026-12-22T00:00:00.000Z')), '2026-12-22')
  assert.equal(businessToday(new Date('2026-12-22T23:59:59.999Z')), '2026-12-22')
  assert.equal(businessToday(new Date('2026-12-23T00:00:00.000Z')), '2026-12-23')

  // 10:00 on the 23rd in a +14:00 zone is still 20:00 on the 22nd in UTC.
  assert.equal(businessToday(new Date('2026-12-23T10:00:00+14:00')), '2026-12-22')
})

test('a validated date maps back to the calendar date the client sent', () => {
  assert.equal(isoDateOf(new Date(Date.UTC(2026, 11, 22))), '2026-12-22')
  assert.equal(isoDateOf(new Date(Date.UTC(2026, 0, 1))), '2026-01-01')
})

test('an invalid date is rejected rather than formatted', () => {
  assert.throws(() => isoDateOf(new Date('not a date')), TypeError)
})

// ---------------------------------------------------------------------------------------------
// Permissions and provisioning
// ---------------------------------------------------------------------------------------------

const LIFECYCLE_CODES = Object.values(PERMISSION.EMPLOYEE_LIFECYCLE)

test('the lifecycle group names the five implemented codes', () => {
  assert.deepEqual(LIFECYCLE_CODES, [
    'employee.confirm',
    'employee.transfer',
    'employee.promote',
    'employee.status_update',
    'employee.terminate',
  ])

  for (const code of LIFECYCLE_CODES) {
    assert.ok(IMPLEMENTED_PERMISSION_CODES.includes(code), `${code} is not provisioned`)
  }
})

test('each lifecycle permission is a narrow, sensitive, valid catalogue entry', () => {
  const actions = new Set(Object.values(PermissionAction))

  for (const code of LIFECYCLE_CODES) {
    const permission = IMPLEMENTED_PERMISSIONS.find((entry) => entry.code === code)
    assert.ok(permission, `${code} is missing from IMPLEMENTED_PERMISSIONS`)
    assert.equal(permission.resource, 'employee')
    assert.equal(permission.module, 'HR')
    assert.equal(permission.isSensitive, true)
    assert.equal(permission.code, `${permission.resource}.${permission.action.toLowerCase()}`)
    assert.ok(actions.has(permission.action), `${permission.action} is not a PermissionAction`)
  }
})

test('SYSTEM_ADMIN and HR_ADMIN are the only roles that hold the lifecycle permissions', () => {
  for (const role of SYSTEM_ROLES) {
    const granted = SYSTEM_ROLE_PERMISSIONS[role.code]
    const holdsAll = LIFECYCLE_CODES.every((code) => granted.includes(code))
    const expected = role.code === 'SYSTEM_ADMIN' || role.code === 'HR_ADMIN'

    assert.equal(holdsAll, expected, `${role.code} lifecycle grant`)
  }
})

test('HR_MANAGER, OPERATIONS_MANAGER and DEPARTMENT_MANAGER hold none of the lifecycle permissions', () => {
  for (const code of ['HR_MANAGER', 'OPERATIONS_MANAGER', 'DEPARTMENT_MANAGER']) {
    for (const permission of LIFECYCLE_CODES) {
      assert.ok(
        !SYSTEM_ROLE_PERMISSIONS[code].includes(permission),
        `${code} must not hold ${permission}`,
      )
    }
  }
})

test('the lifecycle grant is explicit, not inherited from a broad permission group', () => {
  const employeeGroup = Object.values(PERMISSION.EMPLOYEE)

  for (const code of LIFECYCLE_CODES) {
    assert.ok(!employeeGroup.includes(code), `${code} must not sit in PERMISSION.EMPLOYEE`)
  }

  const holders = SYSTEM_ROLES.filter((role) =>
    role.permissions.some((code) => LIFECYCLE_CODES.includes(code)),
  ).map((role) => role.code)

  assert.deepEqual(holders, ['SYSTEM_ADMIN', 'HR_ADMIN'])
})

test('the catalogue totals 44 permissions and 123 role mappings', () => {
  // 28/75 after A6, +9/26 for attendance (A7.6), +7/22 for leave (LM).
  assert.equal(IMPLEMENTED_PERMISSIONS.length, 44)

  const counts = Object.fromEntries(
    SYSTEM_ROLES.map((role) => [role.code, role.permissions.length]),
  )
  assert.deepEqual(counts, {
    SYSTEM_ADMIN: 44,
    HR_ADMIN: 37,
    HR_MANAGER: 17,
    OPERATIONS_MANAGER: 12,
    DEPARTMENT_MANAGER: 13,
  })

  const total = Object.values(counts).reduce((sum, value) => sum + value, 0)
  assert.equal(total, 123)
  assert.equal(
    total,
    SYSTEM_ROLES.reduce((sum, role) => sum + SYSTEM_ROLE_PERMISSIONS[role.code].length, 0),
  )
})

test('the existing employee mappings are unchanged by A6', () => {
  const employee = [
    PERMISSION.EMPLOYEE.read,
    PERMISSION.EMPLOYEE.create,
    PERMISSION.EMPLOYEE.update,
  ]

  for (const role of SYSTEM_ROLES) {
    for (const code of employee) {
      const granted = SYSTEM_ROLE_PERMISSIONS[role.code].includes(code)
      const expected =
        role.code === 'SYSTEM_ADMIN' ||
        role.code === 'HR_ADMIN' ||
        (role.code === 'HR_MANAGER' && code !== PERMISSION.EMPLOYEE.create) ||
        (role.code === 'DEPARTMENT_MANAGER' && code === PERMISSION.EMPLOYEE.read)

      assert.equal(granted, expected, `${role.code} / ${code}`)
    }
  }
})

test('provisioning creates the five permissions and assigns them to the two administrator roles', async () => {
  const db = createFakeDb()
  const audit = createAuditService({ getDb: () => db })

  const summary = await provisionRbac({ db, audit })

  assert.equal(summary.permissions.created.length, IMPLEMENTED_PERMISSIONS.length)
  for (const code of LIFECYCLE_CODES) {
    assert.ok(summary.permissions.created.includes(code), `${code} was not created`)
  }

  assert.equal(db.$store.permission.length, 44)
  assert.equal(db.$store.rolePermission.length, 123)
  assert.equal(summary.mappings.created.length, 123, 'a fresh install creates every mapping once')

  const installed = db.$store.permission.map((row) => row.code)
  for (const code of LIFECYCLE_CODES) {
    assert.ok(installed.includes(code))
  }

  const permissionIdByCode = new Map(db.$store.permission.map((row) => [row.code, row.id]))
  const roleIdByCode = new Map(db.$store.role.map((row) => [row.code, row.id]))
  const holders = []
  for (const role of SYSTEM_ROLES) {
    const granted = db.$store.rolePermission
      .filter((row) => row.roleId === roleIdByCode.get(role.code))
      .map((row) => row.permissionId)

    const held = LIFECYCLE_CODES.filter((code) => granted.includes(permissionIdByCode.get(code)))
    if (held.length > 0) {
      assert.equal(held.length, LIFECYCLE_CODES.length, `${role.code} holds a partial set`)
      holders.push(role.code)
    }
  }

  assert.deepEqual(holders, ['SYSTEM_ADMIN', 'HR_ADMIN'])
})

test('provisioning stays idempotent after the catalogue grows', async () => {
  const db = createFakeDb()
  const audit = createAuditService({ getDb: () => db })

  await provisionRbac({ db, audit })
  const before = {
    permission: db.$store.permission.length,
    mapping: db.$store.rolePermission.length,
  }

  const second = await provisionRbac({ db, audit })

  assert.deepEqual(second.permissions.created, [])
  assert.deepEqual(second.mappings.created, [])
  assert.equal(db.$store.permission.length, before.permission)
  assert.equal(db.$store.rolePermission.length, before.mapping)
})

// ---------------------------------------------------------------------------------------------
// Route wiring
// ---------------------------------------------------------------------------------------------

test('each lifecycle route requires its own permission', () => {
  const required = []

  createEmploymentRoutes({
    service: {},
    guards: {
      requirePermission(code) {
        required.push(code)
        return (req, res, next) => next()
      },
    },
  })

  assert.deepEqual(required.sort(), [...LIFECYCLE_CODES].sort())
})
