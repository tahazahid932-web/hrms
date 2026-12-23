import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuditService } from '../src/services/audit.service.js'
import {
  IMPLEMENTED_PERMISSIONS,
  IMPLEMENTED_PERMISSION_CODES,
} from '../src/provisioning/permissionCatalogue.js'
import {
  ProvisioningConflictError,
  planRbacProvisioning,
  provisionRbac,
} from '../src/provisioning/rbacProvisioning.service.js'
import { SYSTEM_ROLES, SYSTEM_ROLE_PERMISSIONS } from '../src/provisioning/roleCatalogue.js'
import { createFakeDb } from './support/fakeDb.js'

/**
 * Catalogue extension (Milestone A5).
 *
 * A5 adds `employee.read`, `employee.create` and `employee.update` to the catalogue and to the
 * mappings of four system roles. An installation provisioned by A4 must be able to upgrade
 * without the run failing, and an administrator's own decision about an *existing* mapping must
 * still stop the run. These tests pin both halves of that rule.
 */

const EMPLOYEE_CODES = ['employee.create', 'employee.read', 'employee.update']

/**
 * A6 adds five lifecycle permissions that no role holds. They are filtered out of the historical
 * baselines so "an A4 installation" means what it meant before this milestone.
 */
const LIFECYCLE_CODES = [
  'employee.confirm',
  'employee.promote',
  'employee.status_update',
  'employee.terminate',
  'employee.transfer',
]

const A5_PERMISSIONS = IMPLEMENTED_PERMISSIONS.filter(
  (permission) => !LIFECYCLE_CODES.includes(permission.code),
)
const A5_ROLES = SYSTEM_ROLES.map((role) => ({
  ...role,
  permissions: role.permissions.filter((code) => !LIFECYCLE_CODES.includes(code)),
}))

/** The catalogue as A4 shipped it, so an "existing installation" can be built. */
const A4_PERMISSIONS = A5_PERMISSIONS.filter(
  (permission) => !EMPLOYEE_CODES.includes(permission.code),
)
const A4_ROLES = A5_ROLES.map((role) => ({
  ...role,
  permissions: role.permissions.filter((code) => !EMPLOYEE_CODES.includes(code)),
}))

const A4_CODES = new Set(A4_PERMISSIONS.map((permission) => permission.code))

/** Mappings the shipped catalogue adds to an A4 installation: employee (9) and lifecycle (10). */
const EXPECTED_EXTENSIONS = SYSTEM_ROLES.reduce(
  (total, role) => total + role.permissions.filter((code) => !A4_CODES.has(code)).length,
  0,
)

function harness() {
  const db = createFakeDb()
  const audit = createAuditService({ getDb: () => db })
  return { db, audit }
}

async function provisionA4Installation() {
  const { db, audit } = harness()
  await provisionRbac({ db, audit, permissions: A4_PERMISSIONS, roles: A4_ROLES })
  return { db, audit }
}

test('the A5 catalogue is a superset of the A4 catalogue', () => {
  const a4 = new Set(A4_PERMISSIONS.map((permission) => permission.code))

  for (const code of a4) {
    assert.ok(IMPLEMENTED_PERMISSION_CODES.includes(code), `${code} disappeared from the catalogue`)
  }
  assert.equal(A5_PERMISSIONS.length, A4_PERMISSIONS.length + 3)
  assert.equal(IMPLEMENTED_PERMISSIONS.length, A5_PERMISSIONS.length + LIFECYCLE_CODES.length)
  assert.equal(
    EXPECTED_EXTENSIONS,
    19,
    'employee: SYSTEM_ADMIN 3, HR_ADMIN 3, HR_MANAGER 2, DEPARTMENT_MANAGER 1; lifecycle: SYSTEM_ADMIN 5, HR_ADMIN 5',
  )
})

test('upgrading an A4 installation creates the new permissions and extends the system roles', async () => {
  const { db, audit } = await provisionA4Installation()

  const before = db.$store.rolePermission.length
  const summary = await provisionRbac({ db, audit })

  // The five A6 lifecycle permissions are created as well, and granted to the two administrator
  // roles only.
  assert.deepEqual(
    summary.permissions.created.sort(),
    [...EMPLOYEE_CODES, ...LIFECYCLE_CODES].sort(),
  )
  assert.deepEqual(summary.roles.created, [], 'no system role is created twice')
  assert.equal(summary.mappings.created.length, EXPECTED_EXTENSIONS)
  assert.deepEqual(summary.mappings.extended.sort(), summary.mappings.created.slice().sort())
  assert.equal(db.$store.rolePermission.length, before + EXPECTED_EXTENSIONS)

  const hrAdmin = db.$store.role.find((role) => role.code === 'HR_ADMIN')
  const permissionByCode = new Map(db.$store.permission.map((row) => [row.code, row.id]))
  const granted = db.$store.rolePermission
    .filter((row) => row.roleId === hrAdmin.id)
    .map((row) => row.permissionId)

  for (const code of EMPLOYEE_CODES) {
    assert.ok(granted.includes(permissionByCode.get(code)), `HR_ADMIN should hold ${code}`)
  }
  for (const code of LIFECYCLE_CODES) {
    assert.ok(granted.includes(permissionByCode.get(code)), `HR_ADMIN should hold ${code}`)
  }

  const holders = db.$store.role
    .map((role) => ({
      code: role.code,
      held: db.$store.rolePermission
        .filter((row) => row.roleId === role.id)
        .map((row) => row.permissionId),
    }))
    .filter((role) => LIFECYCLE_CODES.some((code) => role.held.includes(permissionByCode.get(code))))
    .map((role) => role.code)

  assert.deepEqual(holders.sort(), ['HR_ADMIN', 'SYSTEM_ADMIN'], 'no other role is extended')
})

test('the extension is audited as a SYSTEM assignment, one event per mapping', async () => {
  const { db, audit } = await provisionA4Installation()

  const auditBefore = db.$store.auditLog.length
  await provisionRbac({ db, audit })

  const events = db.$store.auditLog.slice(auditBefore)
  const assignments = events.filter((event) => event.entityType === 'auth_role_permission')

  assert.equal(assignments.length, EXPECTED_EXTENSIONS)
  for (const event of assignments) {
    assert.equal(event.actorType, 'SYSTEM')
    assert.equal(event.actorUserId, null)
    assert.equal(event.action, 'ASSIGN')
  }
})

test('a second run after the extension changes nothing', async () => {
  const { db, audit } = await provisionA4Installation()
  await provisionRbac({ db, audit })

  const permissions = db.$store.permission.length
  const mappings = db.$store.rolePermission.length
  const auditRows = db.$store.auditLog.length

  const summary = await provisionRbac({ db, audit })

  assert.deepEqual(summary.permissions.created, [])
  assert.deepEqual(summary.mappings.created, [])
  assert.deepEqual(summary.mappings.extended, [])
  assert.equal(db.$store.permission.length, permissions)
  assert.equal(db.$store.rolePermission.length, mappings)
  assert.equal(db.$store.auditLog.length, auditRows)
})

test('a dry run on an A4 installation reports the extension and writes nothing', async () => {
  const { db, audit } = await provisionA4Installation()

  const permissions = db.$store.permission.length
  const mappings = db.$store.rolePermission.length
  const auditRows = db.$store.auditLog.length

  const summary = await provisionRbac({ db, audit, dryRun: true })

  assert.deepEqual(
    summary.permissions.created.sort(),
    [...EMPLOYEE_CODES, ...LIFECYCLE_CODES].sort(),
  )
  assert.equal(summary.mappings.created.length, EXPECTED_EXTENSIONS)
  assert.equal(summary.mappings.extended.length, EXPECTED_EXTENSIONS)
  assert.equal(db.$store.permission.length, permissions)
  assert.equal(db.$store.rolePermission.length, mappings)
  assert.equal(db.$store.auditLog.length, auditRows)
})

test('an administrator removal of an existing mapping still stops the run', async () => {
  const { db, audit } = await provisionA4Installation()

  // A4-era mapping, removed on purpose by an administrator.
  const role = db.$store.role.find((row) => row.code === 'HR_ADMIN')
  const permission = db.$store.permission.find((row) => row.code === 'department.update')
  const index = db.$store.rolePermission.findIndex(
    (row) => row.roleId === role.id && row.permissionId === permission.id,
  )
  assert.ok(index >= 0)
  db.$store.rolePermission.splice(index, 1)

  const error = await (async () => {
    try {
      await provisionRbac({ db, audit })
      return null
    } catch (caught) {
      return caught
    }
  })()

  assert.ok(error instanceof ProvisioningConflictError)
  assert.equal(error.details[0].type, 'MAPPING_MISSING')
  assert.equal(error.details[0].permissionCode, 'department.update')
  assert.equal(
    db.$store.permission.some((row) => row.code === 'employee.read'),
    false,
    'a conflict writes nothing, not even the new permissions',
  )
})

test('a mapping removed after the extension is still a conflict, not a silent repair', async () => {
  const { db, audit } = await provisionA4Installation()
  await provisionRbac({ db, audit })

  const role = db.$store.role.find((row) => row.code === 'DEPARTMENT_MANAGER')
  const permission = db.$store.permission.find((row) => row.code === 'employee.read')
  const index = db.$store.rolePermission.findIndex(
    (row) => row.roleId === role.id && row.permissionId === permission.id,
  )
  db.$store.rolePermission.splice(index, 1)

  const plan = await planRbacProvisioning({ db })
  assert.equal(plan.conflicts.length, 1)
  assert.equal(plan.conflicts[0].type, 'MAPPING_MISSING')
  assert.equal(plan.conflicts[0].permissionCode, 'employee.read')
})

test('an unexpected mapping on a system role is still a conflict', async () => {
  const { db, audit } = await provisionA4Installation()
  await provisionRbac({ db, audit })

  const role = db.$store.role.find((row) => row.code === 'OPERATIONS_MANAGER')
  const permission = db.$store.permission.find((row) => row.code === 'employee.read')
  db.$store.rolePermission.push({ id: 'extra-mapping', roleId: role.id, permissionId: permission.id, grantedByUserId: null })

  const plan = await planRbacProvisioning({ db })
  assert.equal(plan.conflicts[0].type, 'MAPPING_UNEXPECTED')
  assert.equal(plan.conflicts[0].permissionCode, 'employee.read')
})

test('the shipped catalogue provisions cleanly from empty', async () => {
  const { db, audit } = harness()

  const summary = await provisionRbac({ db, audit })

  assert.equal(summary.permissions.created.length, IMPLEMENTED_PERMISSIONS.length)
  assert.equal(summary.roles.created.length, SYSTEM_ROLES.length)
  assert.equal(summary.mappings.created.length, SYSTEM_ROLES.reduce((total, role) => total + role.permissions.length, 0))
  assert.deepEqual(summary.mappings.extended, [], 'a fresh install extends nothing')
  assert.equal(summary.warnings.length, 0)
})

test('the lifecycle permissions are granted to exactly the two administrator roles', () => {
  for (const code of LIFECYCLE_CODES) {
    assert.ok(IMPLEMENTED_PERMISSION_CODES.includes(code), `${code} is missing`)

    const holders = SYSTEM_ROLES.filter((role) => SYSTEM_ROLE_PERMISSIONS[role.code].includes(code))
      .map((role) => role.code)
      .sort()

    assert.deepEqual(holders, ['HR_ADMIN', 'SYSTEM_ADMIN'], code)
  }
})
