import assert from 'node:assert/strict'
import test from 'node:test'
import { AuditWriteError } from '../src/services/audit.service.js'
import { createRbacService } from '../src/services/rbac.service.js'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../src/utils/AppError.js'
import {
  BRANCH,
  DEPARTMENT,
  PERMISSION,
  START,
  USER,
  assignmentRow,
  createRbacHarness,
  grantRow,
  permissionRow,
  roleRow,
  uuidFor,
} from './support/authorizationFixtures.js'

const DAY = 24 * 60 * 60 * 1000
const ISO = (offsetMs) => new Date(START.getTime() + offsetMs).toISOString()

const ALL_PERMISSIONS = [PERMISSION.branchRead, PERMISSION.branchUpdate, PERMISSION.departmentRead]

function setup({
  adminPermissions = ALL_PERMISSIONS,
  roles = [],
  grants = [],
  assignments = [],
  permissions = [],
  adminAssignment = undefined,
} = {}) {
  const baseRoles = [roleRow({ code: 'ADMIN', priority: 500 }), ...roles]
  const baseGrants = [
    ...adminPermissions.map((code) => ['ADMIN', code]),
    ...grants,
  ]
  const defaultAdminAssignment = assignmentRow({
    userId: USER.admin,
    roleCode: 'ADMIN',
    scopeType: 'GLOBAL',
  })
  const baseAssignments = [
    ...(adminAssignment === null ? [] : [adminAssignment ?? defaultAdminAssignment]),
    ...assignments,
  ]

  return createRbacHarness({
    roles: baseRoles,
    grants: baseGrants,
    assignments: baseAssignments,
    permissions,
  })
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

test('assigns a role and audits the assignment in one transaction', async () => {
  const { db, rbac } = setup({
    roles: [roleRow({ code: 'HR_MANAGER', priority: 200 })],
    grants: [['HR_MANAGER', PERMISSION.departmentRead]],
  })

  const result = await rbac.assignRole({
    actorUserId: USER.admin,
    userId: USER.subject,
    roleId: uuidFor('role:HR_MANAGER'),
    scopeType: 'DEPARTMENT',
    departmentId: DEPARTMENT.a1,
    effectiveFrom: ISO(-DAY),
    reason: 'Onboarding the new HR manager',
  })

  const assignment = db.$store.userRoleAssignment.find((row) => row.id === result.id)
  assert.equal(assignment.userId, USER.subject)
  assert.equal(assignment.assignedByUserId, USER.admin)
  assert.equal(assignment.isActive, true)
  assert.equal(assignment.departmentId, DEPARTMENT.a1)

  const event = db.$store.auditLog.at(-1)
  assert.equal(event.action, 'ASSIGN')
  assert.equal(event.actorType, 'USER')
  assert.equal(event.actorUserId, USER.admin)
  assert.equal(event.entityType, 'auth_user_role_assignment')
  assert.equal(event.entityId, result.id)
  assert.equal(event.afterData.roleId, uuidFor('role:HR_MANAGER'))
})

test('refuses to let a user change their own assignment and audits the attempt', async () => {
  const { db, rbac } = setup({
    roles: [roleRow({ code: 'HR_MANAGER', priority: 200 })],
    grants: [['HR_MANAGER', PERMISSION.departmentRead]],
  })

  await expectRejection(
    rbac.assignRole({
      actorUserId: USER.admin,
      userId: USER.admin,
      roleId: uuidFor('role:HR_MANAGER'),
      scopeType: 'GLOBAL',
      effectiveFrom: ISO(-DAY),
    }),
    ForbiddenError,
  )

  assert.equal(db.$store.userRoleAssignment.length, 1, 'only the seeded admin assignment exists')

  const event = db.$store.auditLog.at(-1)
  assert.equal(event.action, 'ESCALATE')
  assert.equal(event.actorUserId, USER.admin)
  assert.match(event.reason, /own role assignments/)
})

test('refuses to delegate a permission the actor does not hold', async () => {
  const { db, rbac } = setup({
    adminPermissions: [PERMISSION.branchRead],
    roles: [roleRow({ code: 'HR_MANAGER', priority: 200 })],
    grants: [['HR_MANAGER', PERMISSION.departmentRead]],
  })

  await expectRejection(
    rbac.assignRole({
      actorUserId: USER.admin,
      userId: USER.subject,
      roleId: uuidFor('role:HR_MANAGER'),
      scopeType: 'GLOBAL',
      effectiveFrom: ISO(-DAY),
    }),
    ForbiddenError,
  )

  assert.equal(db.$store.auditLog.at(-1).action, 'ESCALATE')
})

test('refuses to delegate a scope the actor does not hold', async () => {
  const { rbac } = setup({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.departmentRead]],
    adminAssignment: assignmentRow({
      userId: USER.admin,
      roleCode: 'ADMIN',
      scopeType: 'BRANCH',
      branchId: BRANCH.a,
      id: uuidFor('admin-branch-a'),
    }),
  })

  // The administrator holds `department.read` only inside branch A, so delegating it inside
  // branch B is refused even though the role itself is within reach.
  await expectRejection(
    rbac.assignRole({
      actorUserId: USER.admin,
      userId: USER.subject,
      roleId: uuidFor('role:BRANCH_MANAGER'),
      scopeType: 'BRANCH',
      branchId: BRANCH.b,
      effectiveFrom: ISO(-DAY),
    }),
    ForbiddenError,
  )

  const inside = await rbac.assignRole({
    actorUserId: USER.admin,
    userId: USER.subject,
    roleId: uuidFor('role:BRANCH_MANAGER'),
    scopeType: 'BRANCH',
    branchId: BRANCH.a,
    effectiveFrom: ISO(-DAY),
  })

  assert.ok(inside.id, 'the same delegation inside branch A succeeds')
})

test('refuses a role that outranks the actor', async () => {
  const { rbac } = setup({
    roles: [roleRow({ code: 'SUPER_ADMIN', priority: 900 })],
    grants: [['SUPER_ADMIN', PERMISSION.branchRead]],
  })

  await expectRejection(
    rbac.assignRole({
      actorUserId: USER.admin,
      userId: USER.subject,
      roleId: uuidFor('role:SUPER_ADMIN'),
      scopeType: 'GLOBAL',
      effectiveFrom: ISO(-DAY),
    }),
    ForbiddenError,
  )
})

test('refuses an unknown scope reference', async () => {
  const { rbac } = setup({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.branchRead]],
  })

  await expectRejection(
    rbac.assignRole({
      actorUserId: USER.admin,
      userId: USER.subject,
      roleId: uuidFor('role:BRANCH_MANAGER'),
      scopeType: 'BRANCH',
      branchId: uuidFor('branch:does-not-exist'),
      effectiveFrom: ISO(-DAY),
    }),
    NotFoundError,
  )
})

test('refuses a scope column that does not match the scope type', async () => {
  const { rbac } = setup({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.branchRead]],
  })

  await expectRejection(
    rbac.assignRole({
      actorUserId: USER.admin,
      userId: USER.subject,
      roleId: uuidFor('role:BRANCH_MANAGER'),
      scopeType: 'BRANCH',
      branchId: BRANCH.a,
      departmentId: DEPARTMENT.a1,
      effectiveFrom: ISO(-DAY),
    }),
    ValidationError,
  )

  await expectRejection(
    rbac.assignRole({
      actorUserId: USER.admin,
      userId: USER.subject,
      roleId: uuidFor('role:BRANCH_MANAGER'),
      scopeType: 'GLOBAL',
      branchId: BRANCH.a,
      effectiveFrom: ISO(-DAY),
    }),
    ValidationError,
  )

  await expectRejection(
    rbac.assignRole({
      actorUserId: USER.admin,
      userId: USER.subject,
      roleId: uuidFor('role:BRANCH_MANAGER'),
      scopeType: 'DEPARTMENT',
      effectiveFrom: ISO(-DAY),
    }),
    ValidationError,
  )
})

test('refuses an effective window that ends before it starts', async () => {
  const { rbac } = setup({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.branchRead]],
  })

  await expectRejection(
    rbac.assignRole({
      actorUserId: USER.admin,
      userId: USER.subject,
      roleId: uuidFor('role:BRANCH_MANAGER'),
      scopeType: 'GLOBAL',
      effectiveFrom: ISO(DAY),
      effectiveTo: ISO(0),
    }),
    ValidationError,
  )
})

test('refuses an overlapping assignment but accepts a successor window', async () => {
  const roleId = uuidFor('role:BRANCH_MANAGER')
  const { db, rbac } = setup({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.branchRead]],
    assignments: [
      assignmentRow({
        userId: USER.subject,
        roleCode: 'BRANCH_MANAGER',
        scopeType: 'GLOBAL',
        effectiveFrom: new Date(START.getTime() - 2 * DAY),
        effectiveTo: new Date(START.getTime() + DAY),
      }),
    ],
  })

  await expectRejection(
    rbac.assignRole({
      actorUserId: USER.admin,
      userId: USER.subject,
      roleId,
      scopeType: 'GLOBAL',
      effectiveFrom: ISO(0),
      effectiveTo: ISO(2 * DAY),
    }),
    ConflictError,
  )

  const successor = await rbac.assignRole({
    actorUserId: USER.admin,
    userId: USER.subject,
    roleId,
    scopeType: 'GLOBAL',
    effectiveFrom: ISO(DAY),
    effectiveTo: ISO(3 * DAY),
  })

  assert.ok(successor.id)
  assert.equal(db.$store.userRoleAssignment.length, 3, 'admin, original and successor')
})

test('updates an assignment and audits before and after', async () => {
  const { db, rbac } = setup({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.branchRead]],
    assignments: [
      assignmentRow({ userId: USER.subject, roleCode: 'BRANCH_MANAGER', scopeType: 'GLOBAL', id: uuidFor('subject-assignment') }),
    ],
  })

  await rbac.updateAssignment({
    actorUserId: USER.admin,
    assignmentId: uuidFor('subject-assignment'),
    isActive: false,
    reason: 'Suspended pending review',
  })

  const row = db.$store.userRoleAssignment.find((entry) => entry.id === uuidFor('subject-assignment'))
  assert.equal(row.isActive, false)

  const event = db.$store.auditLog.at(-1)
  assert.equal(event.action, 'UPDATE')
  assert.equal(event.beforeData.isActive, true)
  assert.equal(event.afterData.isActive, false)
  assert.deepEqual(event.changedFields, ['isActive'])
})

test('revokes an assignment by deactivating it and keeps the row', async () => {
  const { db, rbac } = setup({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.branchRead]],
    assignments: [
      assignmentRow({ userId: USER.subject, roleCode: 'BRANCH_MANAGER', scopeType: 'GLOBAL', id: uuidFor('subject-assignment') }),
    ],
  })

  const first = await rbac.revokeAssignment({
    actorUserId: USER.admin,
    assignmentId: uuidFor('subject-assignment'),
    reason: 'Leaver',
  })
  const second = await rbac.revokeAssignment({
    actorUserId: USER.admin,
    assignmentId: uuidFor('subject-assignment'),
  })

  assert.equal(first.changed, true)
  assert.equal(second.changed, false, 'a second revocation is a no-op')
  assert.equal(db.$store.userRoleAssignment.length, 2, 'the row is never deleted')
  assert.equal(db.$store.auditLog.at(-1).action, 'DELETE')
})

test('refuses to revoke the actor own assignment', async () => {
  const { rbac } = setup({
    assignments: [
      assignmentRow({ userId: USER.admin, roleCode: 'ADMIN', scopeType: 'GLOBAL', id: uuidFor('admin-global') }),
    ],
  })

  await expectRejection(
    rbac.revokeAssignment({ actorUserId: USER.admin, assignmentId: uuidFor('admin-global') }),
    ForbiddenError,
  )
})

test('a service account cannot change authorization', async () => {
  const { rbac } = setup({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.branchRead]],
  })

  await expectRejection(
    rbac.assignRole({
      actorUserId: USER.service,
      userId: USER.subject,
      roleId: uuidFor('role:BRANCH_MANAGER'),
      scopeType: 'GLOBAL',
      effectiveFrom: ISO(-DAY),
    }),
    ForbiddenError,
  )
})

test('grants a permission to a role and audits it', async () => {
  const { db, rbac } = setup({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
  })

  const result = await rbac.grantPermissionToRole({
    actorUserId: USER.admin,
    roleId: uuidFor('role:BRANCH_MANAGER'),
    permissionId: uuidFor(`permission:${PERMISSION.branchRead}`),
  })

  const row = db.$store.rolePermission.find((entry) => entry.id === result.id)
  assert.equal(row.grantedByUserId, USER.admin)

  const event = db.$store.auditLog.at(-1)
  assert.equal(event.action, 'ASSIGN')
  assert.equal(event.entityType, 'auth_role_permission')
  assert.equal(event.afterData.permissionCode, PERMISSION.branchRead)
})

test('refuses to grant a permission the actor does not hold', async () => {
  const { rbac } = setup({
    adminPermissions: [PERMISSION.branchRead],
    permissions: [PERMISSION.departmentRead],
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
  })

  await expectRejection(
    rbac.grantPermissionToRole({
      actorUserId: USER.admin,
      roleId: uuidFor('role:BRANCH_MANAGER'),
      permissionId: uuidFor(`permission:${PERMISSION.departmentRead}`),
    }),
    ForbiddenError,
  )
})

test('refuses a role-permission grant that would create an equal-priority conflict', async () => {
  const { rbac } = setup({
    roles: [roleRow({ code: 'PEER', priority: 200 }), roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['PEER', PERMISSION.branchRead]],
  })

  const error = await expectRejection(
    rbac.grantPermissionToRole({
      actorUserId: USER.admin,
      roleId: uuidFor('role:BRANCH_MANAGER'),
      permissionId: uuidFor(`permission:${PERMISSION.branchRead}`),
    }),
    ConflictError,
  )

  assert.match(error.message, /priorities must differ/)
})

test('removes a role permission and audits the deletion', async () => {
  const { db, rbac } = setup({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.branchRead]],
  })

  await rbac.revokePermissionFromRole({
    actorUserId: USER.admin,
    rolePermissionId: uuidFor(`role-permission:BRANCH_MANAGER:${PERMISSION.branchRead}`),
  })

  assert.equal(
    db.$store.rolePermission.some((row) => row.roleId === uuidFor('role:BRANCH_MANAGER')),
    false,
  )
  assert.equal(db.$store.auditLog.at(-1).action, 'DELETE')
})

test('an audit failure rolls the assignment back', async () => {
  const { db } = setup({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.branchRead]],
  })

  const failingAudit = {
    async record() {
      throw new AuditWriteError(new Error('audit down'))
    },
  }
  const rbac = createRbacService({
    getDb: () => db,
    audit: failingAudit,
    authorization: (await import('../src/services/authorization.service.js')).createAuthorizationService({
      getDb: () => db,
    }),
    now: () => START,
  })

  await expectRejection(
    rbac.assignRole({
      actorUserId: USER.admin,
      userId: USER.subject,
      roleId: uuidFor('role:BRANCH_MANAGER'),
      scopeType: 'GLOBAL',
      effectiveFrom: ISO(-DAY),
    }),
    AuditWriteError,
  )

  assert.equal(db.$store.userRoleAssignment.length, 1, 'only the seeded admin assignment remains')
})

test('permission and role fixtures stay internally consistent', () => {
  assert.equal(permissionRow(PERMISSION.branchRead).id, uuidFor(`permission:${PERMISSION.branchRead}`))
  assert.equal(grantRow('ADMIN', PERMISSION.branchRead).roleId, uuidFor('role:ADMIN'))
})
