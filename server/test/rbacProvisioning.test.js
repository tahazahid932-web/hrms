import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuditService, AuditWriteError } from '../src/services/audit.service.js'
import { CatalogueError, validateCatalogue } from '../src/provisioning/catalogue.validation.js'
import {
  IMPLEMENTED_PERMISSIONS,
  IMPLEMENTED_PERMISSION_CODES,
  PLANNED_PERMISSIONS,
  ATTENDANCE_MODULE,
  LEAVE_MODULE,
  REFERENCE_DATA_MODULE,
} from '../src/provisioning/permissionCatalogue.js'
import {
  ProvisioningConflictError,
  planRbacProvisioning,
  provisionRbac,
} from '../src/provisioning/rbacProvisioning.service.js'
import {
  SYSTEM_ROLES,
  SYSTEM_ROLE_CODES,
  SYSTEM_ROLE_PERMISSIONS,
} from '../src/provisioning/roleCatalogue.js'
import { createFakeDb } from './support/fakeDb.js'

const TOTAL_MAPPINGS = SYSTEM_ROLES.reduce((total, role) => total + role.permissions.length, 0)

function harness() {
  const db = createFakeDb()
  const audit = createAuditService({ getDb: () => db })

  return { db, audit }
}

function seedPermission(db, overrides = {}) {
  const spec = IMPLEMENTED_PERMISSIONS[0]
  return db.$store.permission.push({ ...spec, id: '11111111-1111-4111-8111-111111111111', ...overrides })
}

async function expectRejection(promise, Type) {
  let caught = null
  try {
    await promise
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof Type, `expected ${Type.name}, got ${caught?.name}: ${caught?.message}`)
  return caught
}

test('the shipped catalogue is valid and covers every implemented resource', () => {
  validateCatalogue({ permissions: IMPLEMENTED_PERMISSIONS, roles: SYSTEM_ROLES })

  assert.equal(IMPLEMENTED_PERMISSIONS.length, 44)
  assert.equal(new Set(IMPLEMENTED_PERMISSION_CODES).size, IMPLEMENTED_PERMISSIONS.length)

  const resources = new Set(IMPLEMENTED_PERMISSIONS.map((permission) => permission.resource))
  assert.deepEqual(
    [...resources].sort(),
    [
      'attendance',
      'branch',
      'department',
      'designation',
      'employee',
      'leave',
      'leave_accrual',
      'leave_balance',
      'leave_type',
      'location',
      'organisation',
      'position',
      'schedule',
      'shift',
      'work_schedule',
    ],
  )

  const attendanceResources = new Set(['attendance', 'shift', 'work_schedule', 'schedule'])
  const leaveResources = new Set(['leave', 'leave_balance', 'leave_accrual', 'leave_type'])
  // `leave_type.update` is configuration, so it is not flagged sensitive; every other leave
  // capability touches a person's request or their balance.
  const sensitiveResources = new Set([
    'employee',
    'attendance',
    'schedule',
    'leave',
    'leave_balance',
    'leave_accrual',
  ])

  for (const permission of IMPLEMENTED_PERMISSIONS) {
    const expectedModule = attendanceResources.has(permission.resource)
      ? ATTENDANCE_MODULE
      : leaveResources.has(permission.resource)
        ? LEAVE_MODULE
        : REFERENCE_DATA_MODULE

    assert.equal(permission.module, expectedModule)
    assert.equal(permission.code, `${permission.resource}.${permission.action.toLowerCase()}`)
    assert.equal(permission.isSensitive, sensitiveResources.has(permission.resource))
    assert.ok(permission.description.length > 0)
  }
})

test('no permission is a wildcard and no code is duplicated', () => {
  for (const permission of IMPLEMENTED_PERMISSIONS) {
    assert.doesNotMatch(permission.code, /\*|all|any/)
  }

  const codes = IMPLEMENTED_PERMISSIONS.map((permission) => permission.code)
  assert.equal(new Set(codes).size, codes.length)
})

test('planned permissions are documented but never provisioned', async () => {
  const { db, audit } = harness()
  await provisionRbac({ db, audit })

  const planned = PLANNED_PERMISSIONS.map((permission) => permission.code)
  assert.ok(planned.length > 0)

  for (const code of planned) {
    assert.equal(
      db.$store.permission.some((row) => row.code === code),
      false,
      `${code} must not exist until its module does`,
    )
  }
})

test('an invalid module or action is rejected before anything is written', async () => {
  const invalidModule = [{ ...IMPLEMENTED_PERMISSIONS[0], module: 'NOPE' }]
  await expectRejection(
    planRbacProvisioning({ permissions: invalidModule, roles: [] }),
    CatalogueError,
  )

  const invalidAction = [{ ...IMPLEMENTED_PERMISSIONS[0], action: 'ARCHIVE' }]
  await expectRejection(
    planRbacProvisioning({ permissions: invalidAction, roles: [] }),
    CatalogueError,
  )

  const { db, audit } = harness()
  await expectRejection(
    provisionRbac({ db, audit, permissions: invalidModule }),
    CatalogueError,
  )
  assert.equal(db.$store.permission.length, 0)
})

test('a malformed code, a duplicate code or an unknown permission in a role is rejected', async () => {
  await expectRejection(
    planRbacProvisioning({
      permissions: [{ ...IMPLEMENTED_PERMISSIONS[0], code: 'Branch-Read', resource: 'Branch-Read' }],
      roles: [],
    }),
    CatalogueError,
  )

  await expectRejection(
    planRbacProvisioning({
      permissions: [IMPLEMENTED_PERMISSIONS[0], IMPLEMENTED_PERMISSIONS[0]],
      roles: [],
    }),
    CatalogueError,
  )

  await expectRejection(
    planRbacProvisioning({
      permissions: IMPLEMENTED_PERMISSIONS,
      roles: [{ ...SYSTEM_ROLES[0], permissions: ['nothing.like.this'] }],
    }),
    CatalogueError,
  )
})

test('a catalogue with an equal-priority conflict is rejected (Q-11)', async () => {
  const base = SYSTEM_ROLES.find((role) => role.code === 'SYSTEM_ADMIN')
  const clash = { ...SYSTEM_ROLES.find((role) => role.code === 'HR_ADMIN'), priority: base.priority }

  const error = await expectRejection(
    planRbacProvisioning({ permissions: IMPLEMENTED_PERMISSIONS, roles: [base, clash] }),
    CatalogueError,
  )

  assert.match(error.message, /equal-priority conflict/)
})

test('provisioning creates the permissions, the system roles and every mapping', async () => {
  const { db, audit } = harness()
  const summary = await provisionRbac({ db, audit })

  assert.equal(summary.permissions.created.length, IMPLEMENTED_PERMISSIONS.length)
  assert.equal(summary.roles.created.length, SYSTEM_ROLES.length)
  assert.equal(summary.mappings.created.length, TOTAL_MAPPINGS)

  assert.equal(db.$store.permission.length, IMPLEMENTED_PERMISSIONS.length)
  assert.equal(db.$store.role.length, SYSTEM_ROLES.length)
  assert.equal(db.$store.rolePermission.length, TOTAL_MAPPINGS)

  for (const role of db.$store.role) {
    assert.equal(role.isSystem, true)
    assert.equal(role.isActive, true)
  }
})

test('the role-permission mappings match the catalogue exactly', async () => {
  const { db, audit } = harness()
  await provisionRbac({ db, audit })

  const codeById = new Map(db.$store.permission.map((row) => [row.id, row.code]))

  for (const role of db.$store.role) {
    const granted = db.$store.rolePermission
      .filter((row) => row.roleId === role.id)
      .map((row) => codeById.get(row.permissionId))
      .sort()

    assert.deepEqual(granted, SYSTEM_ROLE_PERMISSIONS[role.code])
  }
})

test('the documented mapping totals match the shipped catalogue', async () => {
  const { db, audit } = harness()
  await provisionRbac({ db, audit })

  const countByRole = Object.fromEntries(
    db.$store.role.map((role) => [
      role.code,
      db.$store.rolePermission.filter((row) => row.roleId === role.id).length,
    ]),
  )

  // Leave (LM) adds seven permissions: both administrators take all seven, HR_MANAGER four
  // (read, approve, update, balance read), DEPARTMENT_MANAGER three, OPERATIONS_MANAGER one.
  assert.deepEqual(countByRole, {
    SYSTEM_ADMIN: 44,
    HR_ADMIN: 37,
    HR_MANAGER: 17,
    OPERATIONS_MANAGER: 12,
    DEPARTMENT_MANAGER: 13,
  })
  assert.equal(db.$store.rolePermission.length, 123)
})

test('system roles have distinct priorities and no role grants a permission another role of equal priority grants', () => {
  const priorities = SYSTEM_ROLES.map((role) => role.priority)
  assert.equal(new Set(priorities).size, priorities.length)

  assert.deepEqual(SYSTEM_ROLE_CODES, ['DEPARTMENT_MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'OPERATIONS_MANAGER', 'SYSTEM_ADMIN'])
})

test('a second run creates nothing and writes no audit event', async () => {
  const { db, audit } = harness()
  await provisionRbac({ db, audit })

  const counts = {
    permissions: db.$store.permission.length,
    roles: db.$store.role.length,
    mappings: db.$store.rolePermission.length,
    audit: db.$store.auditLog.length,
  }

  const second = await provisionRbac({ db, audit })

  assert.equal(second.permissions.created.length, 0)
  assert.equal(second.roles.created.length, 0)
  assert.equal(second.mappings.created.length, 0)
  assert.equal(second.permissions.existing.length, IMPLEMENTED_PERMISSIONS.length)

  assert.equal(db.$store.permission.length, counts.permissions)
  assert.equal(db.$store.role.length, counts.roles)
  assert.equal(db.$store.rolePermission.length, counts.mappings)
  assert.equal(db.$store.auditLog.length, counts.audit, 'an idempotent run is silent')
})

test('an existing matching permission is preserved and a differing description is not overwritten', async () => {
  const { db, audit } = harness()
  seedPermission(db, { description: 'Curated by the platform team' })

  const summary = await provisionRbac({ db, audit })

  const row = db.$store.permission.find((entry) => entry.code === IMPLEMENTED_PERMISSIONS[0].code)
  assert.equal(row.description, 'Curated by the platform team')
  assert.equal(summary.permissions.created.length, IMPLEMENTED_PERMISSIONS.length - 1)
  assert.ok(summary.warnings.some((warning) => warning.type === 'PERMISSION_DESCRIPTION_DIFFERS'))
})

test('a conflicting permission definition stops the run before anything is written', async () => {
  const { db, audit } = harness()
  seedPermission(db, { action: 'UPDATE' })

  const error = await expectRejection(provisionRbac({ db, audit }), ProvisioningConflictError)

  assert.equal(error.details[0].type, 'PERMISSION_DRIFT')
  assert.equal(db.$store.permission.length, 1, 'nothing was added')
  assert.equal(db.$store.role.length, 0, 'no role was created')
  assert.equal(db.$store.auditLog.length, 0)
})

test('a role whose priority drifted stops the run', async () => {
  const { db, audit } = harness()
  await provisionRbac({ db, audit })

  const role = db.$store.role.find((row) => row.code === 'SYSTEM_ADMIN')
  role.priority = 800

  const error = await expectRejection(provisionRbac({ db, audit }), ProvisioningConflictError)
  assert.equal(error.details[0].type, 'ROLE_PRIORITY_DRIFT')
})

test('a role that exists without the system flag stops the run', async () => {
  const { db, audit } = harness()
  await provisionRbac({ db, audit })

  const role = db.$store.role.find((row) => row.code === 'HR_ADMIN')
  role.isSystem = false

  const error = await expectRejection(provisionRbac({ db, audit }), ProvisioningConflictError)
  assert.equal(error.details[0].type, 'ROLE_NOT_SYSTEM')
})

test('a missing or an unexpected mapping on a system role stops the run', async () => {
  const { db, audit } = harness()
  await provisionRbac({ db, audit })

  const role = db.$store.role.find((row) => row.code === 'DEPARTMENT_MANAGER')
  const index = db.$store.rolePermission.findIndex((row) => row.roleId === role.id)
  const [removed] = db.$store.rolePermission.splice(index, 1)

  const missing = await expectRejection(provisionRbac({ db, audit }), ProvisioningConflictError)
  assert.equal(missing.details[0].type, 'MAPPING_MISSING')

  db.$store.rolePermission.push(removed)

  const other = db.$store.permission.find((row) => row.code === 'organisation.create')
  db.$store.rolePermission.push({
    id: '22222222-2222-4222-8222-222222222222',
    roleId: role.id,
    permissionId: other.id,
  })

  const unexpected = await expectRejection(provisionRbac({ db, audit }), ProvisioningConflictError)
  assert.equal(unexpected.details[0].type, 'MAPPING_UNEXPECTED')
})

test('a dry run reports the plan and writes nothing', async () => {
  const { db, audit } = harness()
  const summary = await provisionRbac({ db, audit, dryRun: true })

  assert.equal(summary.dryRun, true)
  assert.equal(summary.permissions.created.length, IMPLEMENTED_PERMISSIONS.length)
  assert.equal(db.$store.permission.length, 0)
  assert.equal(db.$store.role.length, 0)
  assert.equal(db.$store.rolePermission.length, 0)
  assert.equal(db.$store.auditLog.length, 0)
})

test('every created record is audited with a SYSTEM actor and no fabricated user id', async () => {
  const { db, audit } = harness()
  await provisionRbac({ db, audit })

  assert.equal(db.$store.auditLog.length, IMPLEMENTED_PERMISSIONS.length + SYSTEM_ROLES.length + TOTAL_MAPPINGS)

  for (const event of db.$store.auditLog) {
    assert.equal(event.actorType, 'SYSTEM')
    assert.equal(event.actorUserId, null)
    assert.ok(['auth_permission', 'auth_role', 'auth_role_permission'].includes(event.entityType))
  }

  const permissionEvent = db.$store.auditLog.find((event) => event.entityType === 'auth_permission')
  assert.equal(permissionEvent.action, 'CREATE')
  assert.ok(permissionEvent.afterData.code)
})

test('an audit failure rolls the whole provisioning back', async () => {
  const { db } = harness()
  const failingAudit = {
    async record() {
      throw new AuditWriteError(new Error('audit down'))
    },
  }

  await expectRejection(provisionRbac({ db, audit: failingAudit }), AuditWriteError)

  assert.equal(db.$store.permission.length, 0)
  assert.equal(db.$store.role.length, 0)
  assert.equal(db.$store.rolePermission.length, 0)
})
