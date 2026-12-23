import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuditService } from '../src/services/audit.service.js'
import { createRbacService } from '../src/services/rbac.service.js'
import { createAuthorizationService } from '../src/services/authorization.service.js'
import { provisionRbac } from '../src/provisioning/rbacProvisioning.service.js'
import { ConflictError, ForbiddenError } from '../src/utils/AppError.js'
import { createFakeDb } from './support/fakeDb.js'
import { PERMISSION } from '../src/provisioning/permissionCatalogue.js'

const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CUSTOM_ROLE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const START = new Date('2026-12-22T10:00:00.000Z')

async function harness() {
  const db = createFakeDb({
    seed: {
      user: [
        {
          id: ADMIN_ID,
          email: 'administrator@example.com',
          username: 'administrator',
          passwordHash: '$argon2id$placeholder',
          accountType: 'SYSTEM_ADMIN',
          isActive: true,
        },
      ],
    },
  })

  const audit = createAuditService({ getDb: () => db })
  await provisionRbac({ db, audit })

  const role = db.$store.role.find((row) => row.code === 'SYSTEM_ADMIN')
  db.$store.userRoleAssignment.push({
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    userId: ADMIN_ID,
    roleId: role.id,
    scopeType: 'GLOBAL',
    branchId: null,
    departmentId: null,
    locationId: null,
    effectiveFrom: new Date(START.getTime() - 1000),
    effectiveTo: null,
    isActive: true,
    assignedByUserId: null,
  })

  const authorization = createAuthorizationService({ getDb: () => db, now: () => START })
  const rbac = createRbacService({ getDb: () => db, audit, authorization, now: () => START })

  return { db, audit, rbac, authorization }
}

function permissionId(db, code) {
  return db.$store.permission.find((row) => row.code === code).id
}

function roleId(db, code) {
  return db.$store.role.find((row) => row.code === code).id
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

test('the provisioned roles are system roles', async () => {
  const { db } = await harness()

  assert.equal(db.$store.role.length, 5)
  for (const role of db.$store.role) {
    assert.equal(role.isSystem, true)
  }
})

test('a system role permission mapping cannot be extended through role management', async () => {
  const { db, rbac } = await harness()

  const before = db.$store.rolePermission.length
  const hrAdmin = roleId(db, 'HR_ADMIN')

  // HR_ADMIN does not hold organisation.create, so this is both a protected-role change and an
  // escalation attempt; the protection is what stops it first.
  const error = await expectRejection(
    rbac.grantPermissionToRole({
      actorUserId: ADMIN_ID,
      roleId: hrAdmin,
      permissionId: permissionId(db, PERMISSION.ORGANISATION.create),
    }),
    ConflictError,
  )

  assert.match(error.message, /protected/)
  assert.equal(db.$store.rolePermission.length, before)
  assert.equal(db.$store.auditLog.at(-1).action, 'ESCALATE')
  assert.equal(db.$store.auditLog.at(-1).entityType, 'auth_role')
})

test('a system role permission mapping cannot be revoked through role management', async () => {
  const { db, rbac } = await harness()

  const mapping = db.$store.rolePermission.find(
    (row) =>
      row.roleId === roleId(db, 'DEPARTMENT_MANAGER') &&
      row.permissionId === permissionId(db, PERMISSION.DEPARTMENT.read),
  )

  const before = db.$store.rolePermission.length

  await expectRejection(
    rbac.revokePermissionFromRole({ actorUserId: ADMIN_ID, rolePermissionId: mapping.id }),
    ConflictError,
  )

  assert.equal(db.$store.rolePermission.length, before)
  assert.equal(db.$store.auditLog.at(-1).action, 'ESCALATE')
})

test('an ordinary configurable role can still be managed', async () => {
  const { db, rbac } = await harness()

  db.$store.role.push({
    id: CUSTOM_ROLE_ID,
    code: 'AUDITOR',
    name: 'Auditor',
    description: 'Read-only reviewer created by an administrator',
    priority: 300,
    isSystem: false,
    isActive: true,
  })

  const result = await rbac.grantPermissionToRole({
    actorUserId: ADMIN_ID,
    roleId: CUSTOM_ROLE_ID,
    permissionId: permissionId(db, PERMISSION.BRANCH.read),
  })

  assert.ok(result.id)
  assert.equal(db.$store.auditLog.at(-1).action, 'ASSIGN')
})

test('the RBAC service exposes no operation that could delete or redefine a role', async () => {
  const { rbac } = await harness()

  assert.deepEqual(
    Object.keys(rbac).sort(),
    [
      'assignRole',
      'grantPermissionToRole',
      'revokeAssignment',
      'revokePermissionFromRole',
      'updateAssignment',
    ],
  )
})

test('a system role cannot be delegated by a role that it outranks', async () => {
  const { db, rbac } = await harness()

  const hrAdminRole = roleId(db, 'HR_ADMIN')
  db.$store.userRoleAssignment.push({
    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    userId: ADMIN_ID,
    roleId: hrAdminRole,
    scopeType: 'GLOBAL',
    branchId: null,
    departmentId: null,
    locationId: null,
    effectiveFrom: new Date(START.getTime() - 1000),
    effectiveTo: null,
    isActive: true,
    assignedByUserId: null,
  })

  db.$store.user.push({
    id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    email: 'newcomer@example.com',
    username: 'newcomer',
    passwordHash: '$argon2id$placeholder',
    accountType: 'EMPLOYEE',
    isActive: true,
  })

  // Suspend the SYSTEM_ADMIN assignment so the administrator acts with HR_ADMIN priority only.
  const systemAdminAssignment = db.$store.userRoleAssignment.find(
    (row) => row.roleId === roleId(db, 'SYSTEM_ADMIN'),
  )
  systemAdminAssignment.isActive = false

  await expectRejection(
    rbac.assignRole({
      actorUserId: ADMIN_ID,
      userId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      roleId: roleId(db, 'SYSTEM_ADMIN'),
      scopeType: 'GLOBAL',
      effectiveFrom: START.toISOString(),
    }),
    ForbiddenError,
  )
})
