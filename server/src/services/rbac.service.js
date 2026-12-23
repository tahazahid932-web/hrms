import { ConflictError, ForbiddenError, NotFoundError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import {
  validateAssignment,
  validateAssignmentUpdate,
  validateRevocation,
  validateRolePermission,
} from '../validation/rbac.validation.js'
import { auditService as defaultAuditService } from './audit.service.js'
import { AuthenticationError } from './auth.service.js'
import { authorizationService as defaultAuthorization } from './authorization.service.js'

/**
 * Authorization configuration (Milestone A3).
 *
 * This service owns every change to roles, role permissions and role assignments. It is the only
 * place where a grant is created, modified or revoked, and it enforces the rules that keep the
 * grant graph honest:
 *
 * - A caller can never change its own authorization, so self-escalation is impossible.
 * - A caller can only delegate what it already holds: every permission of the role must be held
 *   at a scope that contains the new assignment's scope, and the role may not outrank the caller.
 * - A role may not be granted a permission another active role of the same priority already
 *   grants (Q-11), so an equal-priority conflict cannot be configured.
 * - A service account cannot change authorization; AI principals cannot authenticate at all.
 * - Scope references must exist and must match the scope type, and an overlapping assignment for
 *   the same user, role and scope is refused.
 *
 * Every change is audited in the same transaction through the A8 writer.
 *
 * There is **no HTTP route** for any of this: the project still has no administrative surface, and
 * exposing one is a later milestone. The service boundary is what the route will call.
 */

const AUDIT_MODULE = 'AUTH'
const ASSIGNMENT_ENTITY = 'auth_user_role_assignment'
const ROLE_PERMISSION_ENTITY = 'auth_role_permission'

function asDate(value) {
  return value instanceof Date ? value : new Date(value)
}

function toIso(value) {
  if (value === null || value === undefined) return null
  return asDate(value).toISOString()
}

/** Half-open `[from, to)` overlap, with `null` meaning "no end". */
export function windowsOverlap(leftFrom, leftTo, rightFrom, rightTo) {
  const leftEnd = leftTo === null ? Number.POSITIVE_INFINITY : asDate(leftTo).getTime()
  const rightEnd = rightTo === null ? Number.POSITIVE_INFINITY : asDate(rightTo).getTime()

  return asDate(leftFrom).getTime() < rightEnd && asDate(rightFrom).getTime() < leftEnd
}

function sameScope(row, input) {
  return (
    row.scopeType === input.scopeType &&
    (row.branchId ?? null) === input.branchId &&
    (row.departmentId ?? null) === input.departmentId &&
    (row.locationId ?? null) === input.locationId
  )
}

export function createRbacService({
  getDb = getPrismaClient,
  audit = defaultAuditService,
  authorization = defaultAuthorization,
  now = () => new Date(),
} = {}) {
  /**
   * Load and vet the acting principal. The id always comes from the authenticated session; a body
   * field can never name the actor.
   */
  async function loadActor(client, actorUserId) {
    if (typeof actorUserId !== 'string' || actorUserId === '') {
      throw new AuthenticationError('Authentication required')
    }

    const actor = await client.user.findUnique({
      where: { id: actorUserId },
      select: { id: true, accountType: true, isActive: true, deletedAt: true },
    })

    if (actor === null || actor === undefined || actor.isActive !== true) {
      throw new AuthenticationError('Authentication required')
    }
    if (actor.deletedAt !== null && actor.deletedAt !== undefined) {
      throw new AuthenticationError('Authentication required')
    }
    if (actor.accountType === 'SERVICE_ACCOUNT') {
      throw new ForbiddenError('A service account cannot change authorization')
    }

    return actor
  }

  /** The highest priority among the actor's in-force roles, or `null` when it holds none. */
  async function actorHighestPriority(client, actorUserId) {
    const assignments = await client.userRoleAssignment.findMany({
      where: { userId: actorUserId, isActive: true },
    })

    const at = now()
    const live = (assignments ?? []).filter(
      (assignment) =>
        asDate(assignment.effectiveFrom).getTime() <= at.getTime() &&
        (assignment.effectiveTo === null ||
          assignment.effectiveTo === undefined ||
          at.getTime() < asDate(assignment.effectiveTo).getTime()),
    )

    if (live.length === 0) return null

    const roles = await client.role.findMany({
      where: { id: { in: [...new Set(live.map((assignment) => assignment.roleId))].sort() } },
    })

    const active = (roles ?? []).filter((role) => role.isActive === true)
    if (active.length === 0) return null

    return Math.max(...active.map((role) => role.priority))
  }

  /**
   * Refuse to delegate a role the actor cannot already exercise.
   *
   * The actor must hold every permission the role grants, at a scope that contains the target
   * scope, and the role may not carry a higher priority than the actor's own best role.
   */
  async function assertCanDelegate(client, actorUserId, role, targetScope) {
    const highest = await actorHighestPriority(client, actorUserId)

    if (highest === null) {
      throw new ForbiddenError('The caller holds no role and cannot grant one')
    }
    if (role.priority > highest) {
      throw new ForbiddenError('The caller cannot grant a role that outranks their own')
    }

    const rolePermissions = await client.rolePermission.findMany({ where: { roleId: role.id } })
    const permissionIds = [...new Set((rolePermissions ?? []).map((row) => row.permissionId))].sort()

    if (permissionIds.length === 0) return

    const permissions = await client.permission.findMany({ where: { id: { in: permissionIds } } })

    for (const permission of permissions ?? []) {
      const held =
        targetScope.type === 'SELF'
          ? await authorization.hasPermission(actorUserId, permission.code, { db: client })
          : (
              await authorization.authorize(
                { userId: actorUserId, permission: permission.code, scope: targetScope },
                { db: client },
              )
            ).allowed

      if (held !== true) {
        throw new ForbiddenError(
          `The caller does not hold ${permission.code} at a scope that contains this assignment`,
        )
      }
    }
  }

  async function assertScopeReferences(client, input) {
    const checks = [
      ['branchId', 'branch'],
      ['departmentId', 'department'],
      ['locationId', 'location'],
    ]

    for (const [field, model] of checks) {
      const id = input[field]
      if (id === null) continue

      const row = await client[model].findUnique({ where: { id } })
      if (row === null || row === undefined) {
        throw new NotFoundError(`Unknown ${model} for scope ${input.scopeType}`)
      }
    }
  }

  async function assertNoOverlap(client, input, { ignoreId = null } = {}) {
    const existing = await client.userRoleAssignment.findMany({
      where: { userId: input.userId, roleId: input.roleId },
    })

    for (const row of existing ?? []) {
      if (row.id === ignoreId) continue
      if (sameScope(row, input) !== true) continue

      const overlap = windowsOverlap(
        row.effectiveFrom,
        row.effectiveTo ?? null,
        input.effectiveFrom,
        input.effectiveTo,
      )

      if (overlap === true) {
        throw new ConflictError(
          'An assignment for this user, role and scope already covers part of that window',
        )
      }
    }
  }

  /**
   * Audit a refused authorization change, then let the caller throw.
   *
   * The event is committed by its own transaction, because there is no state change to roll back.
   * A failed audit write is not swallowed: it propagates and the request fails.
   */
  async function recordRefusal(client, { actorUserId, reason, entityType = 'auth_user', entityId }) {
    await client.$transaction(async (tx) => {
      await audit.record(
        {
          actorType: 'USER',
          actorUserId,
          action: 'ESCALATE',
          module: AUDIT_MODULE,
          entityType,
          entityId: entityId ?? actorUserId,
          changedFields: [],
          reason: reason.slice(0, 500),
        },
        { db: tx },
      )
    })
  }

  function scopeOf(input) {
    return {
      type: input.scopeType,
      branchId: input.branchId,
      departmentId: input.departmentId,
      locationId: input.locationId,
    }
  }

  function describeAssignment(row) {
    return {
      userId: row.userId,
      roleId: row.roleId,
      scopeType: row.scopeType,
      branchId: row.branchId ?? null,
      departmentId: row.departmentId ?? null,
      locationId: row.locationId ?? null,
      effectiveFrom: toIso(row.effectiveFrom),
      effectiveTo: toIso(row.effectiveTo ?? null),
      isActive: row.isActive,
    }
  }

  /**
   * Grant a role to a user for one scope and one effective window.
   *
   * @param {{ actorUserId: string } & object} params
   * @returns {Promise<{ id: string }>}
   */
  async function assignRole({ actorUserId, ...payload } = {}) {
    const input = validateAssignment(payload)
    const client = getDb()

    await loadActor(client, actorUserId)

    if (input.userId === actorUserId) {
      await recordRefusal(client, {
        actorUserId,
        reason: 'Refused: a user cannot change their own role assignments',
        entityId: input.userId,
      })
      throw new ForbiddenError('A user cannot change their own authorization')
    }

    const target = await client.user.findUnique({
      where: { id: input.userId },
      select: { id: true, isActive: true, deletedAt: true, accountType: true },
    })

    if (target === null || target === undefined) throw new NotFoundError('User not found')
    if (target.deletedAt !== null && target.deletedAt !== undefined) throw new NotFoundError('User not found')

    const role = await client.role.findUnique({ where: { id: input.roleId } })
    if (role === null || role === undefined) throw new NotFoundError('Role not found')
    if (role.isActive !== true) throw new ConflictError('Cannot assign an inactive role')

    await assertScopeReferences(client, input)

    try {
      await assertCanDelegate(client, actorUserId, role, scopeOf(input))
    } catch (error) {
      await recordRefusal(client, {
        actorUserId,
        reason: `Refused: role assignment rejected (${error.message})`,
        entityId: input.userId,
      })
      throw error
    }

    await assertNoOverlap(client, input)

    return client.$transaction(async (tx) => {
      const assignment = await tx.userRoleAssignment.create({
        data: {
          userId: input.userId,
          roleId: input.roleId,
          scopeType: input.scopeType,
          branchId: input.branchId,
          departmentId: input.departmentId,
          locationId: input.locationId,
          effectiveFrom: input.effectiveFrom,
          effectiveTo: input.effectiveTo,
          assignedByUserId: actorUserId,
          isActive: true,
        },
      })

      await audit.record(
        {
          actorType: 'USER',
          actorUserId,
          action: 'ASSIGN',
          module: AUDIT_MODULE,
          entityType: ASSIGNMENT_ENTITY,
          entityId: assignment.id,
          afterData: describeAssignment(assignment),
          changedFields: ['userId', 'roleId', 'scopeType', 'effectiveFrom', 'effectiveTo'],
          reason: input.reason ?? 'Role assignment created',
        },
        { db: tx },
      )

      return { id: assignment.id }
    })
  }

  /**
   * Modify an existing assignment: its administrative switch or its effective window.
   */
  async function updateAssignment({ actorUserId, assignmentId, ...payload } = {}) {
    const changes = validateAssignmentUpdate(payload)
    const client = getDb()

    await loadActor(client, actorUserId)

    const existing = await client.userRoleAssignment.findUnique({ where: { id: assignmentId } })
    if (existing === null || existing === undefined) throw new NotFoundError('Assignment not found')

    if (existing.userId === actorUserId) {
      await recordRefusal(client, {
        actorUserId,
        reason: 'Refused: a user cannot change their own role assignments',
        entityId: existing.userId,
      })
      throw new ForbiddenError('A user cannot change their own authorization')
    }

    const role = await client.role.findUnique({ where: { id: existing.roleId } })
    if (role === null || role === undefined) throw new NotFoundError('Role not found')

    const next = {
      scopeType: existing.scopeType,
      branchId: existing.branchId ?? null,
      departmentId: existing.departmentId ?? null,
      locationId: existing.locationId ?? null,
      effectiveFrom:
        changes.effectiveFrom === undefined ? asDate(existing.effectiveFrom) : changes.effectiveFrom,
      effectiveTo:
        changes.effectiveTo === undefined
          ? existing.effectiveTo === null
            ? null
            : asDate(existing.effectiveTo)
          : changes.effectiveTo,
      userId: existing.userId,
      roleId: existing.roleId,
    }

    if (next.effectiveTo !== null && next.effectiveTo.getTime() <= next.effectiveFrom.getTime()) {
      throw new ConflictError('effectiveTo must be later than effectiveFrom')
    }

    // Re-enabling an assignment restores its grant, so the same delegation and overlap rules apply.
    const enabling = changes.isActive === true && existing.isActive !== true
    if (enabling || changes.effectiveFrom !== undefined || changes.effectiveTo !== undefined) {
      try {
        await assertCanDelegate(client, actorUserId, role, scopeOf(next))
      } catch (error) {
        await recordRefusal(client, {
          actorUserId,
          reason: `Refused: assignment update rejected (${error.message})`,
          entityId: existing.userId,
        })
        throw error
      }
    }

    if (changes.effectiveFrom !== undefined || changes.effectiveTo !== undefined) {
      await assertNoOverlap(client, next, { ignoreId: existing.id })
    }

    return client.$transaction(async (tx) => {
      const data = {}
      if (changes.isActive !== undefined) data.isActive = changes.isActive
      if (changes.effectiveFrom !== undefined) data.effectiveFrom = changes.effectiveFrom
      if (changes.effectiveTo !== undefined) data.effectiveTo = changes.effectiveTo

      const updated = await tx.userRoleAssignment.update({
        where: { id: existing.id },
        data,
      })

      await audit.record(
        {
          actorType: 'USER',
          actorUserId,
          action: 'UPDATE',
          module: AUDIT_MODULE,
          entityType: ASSIGNMENT_ENTITY,
          entityId: existing.id,
          beforeData: describeAssignment(existing),
          afterData: describeAssignment(updated),
          changedFields: Object.keys(data).sort(),
          reason: changes.reason ?? 'Role assignment updated',
        },
        { db: tx },
      )

      return { id: updated.id }
    })
  }

  /** Revoke an assignment. The row is kept, deactivated, so the grant history survives. */
  async function revokeAssignment({ actorUserId, assignmentId, reason } = {}) {
    const { reason: revokeReason } = validateRevocation({ reason })
    const client = getDb()

    await loadActor(client, actorUserId)

    const existing = await client.userRoleAssignment.findUnique({ where: { id: assignmentId } })
    if (existing === null || existing === undefined) throw new NotFoundError('Assignment not found')

    if (existing.userId === actorUserId) {
      await recordRefusal(client, {
        actorUserId,
        reason: 'Refused: a user cannot revoke their own role assignments',
        entityId: existing.userId,
      })
      throw new ForbiddenError('A user cannot change their own authorization')
    }

    if (existing.isActive !== true) {
      return { id: existing.id, changed: false }
    }

    return client.$transaction(async (tx) => {
      const updated = await tx.userRoleAssignment.update({
        where: { id: existing.id },
        data: { isActive: false },
      })

      await audit.record(
        {
          actorType: 'USER',
          actorUserId,
          action: 'DELETE',
          module: AUDIT_MODULE,
          entityType: ASSIGNMENT_ENTITY,
          entityId: existing.id,
          beforeData: describeAssignment(existing),
          afterData: describeAssignment(updated),
          changedFields: ['isActive'],
          reason: revokeReason ?? 'Role assignment revoked',
        },
        { db: tx },
      )

      return { id: updated.id, changed: true }
    })
  }

  /**
   * Add a permission to a role.
   *
   * Refused when the caller does not hold the permission, when the role outranks the caller, and
   * when another active role of the same priority already grants it (Q-11).
   */
  async function grantPermissionToRole({ actorUserId, roleId, permissionId, reason } = {}) {
    const input = validateRolePermission({ roleId, permissionId, reason })
    const client = getDb()

    await loadActor(client, actorUserId)

    const role = await client.role.findUnique({ where: { id: input.roleId } })
    if (role === null || role === undefined) throw new NotFoundError('Role not found')
    if (role.isActive !== true) throw new ConflictError('Cannot change an inactive role')
    if (role.isSystem === true) {
      await recordRefusal(client, {
        actorUserId,
        reason: `Refused: ${role.code} is a protected system role; its permission mapping is owned by the catalogue`,
        entityType: 'auth_role',
        entityId: role.id,
      })
      throw new ConflictError(
        'System role permission mappings are protected and cannot be changed through role management',
      )
    }

    const permission = await client.permission.findUnique({ where: { id: input.permissionId } })
    if (permission === null || permission === undefined) throw new NotFoundError('Permission not found')

    const highest = await actorHighestPriority(client, actorUserId)

    if (highest === null || role.priority > highest) {
      await recordRefusal(client, {
        actorUserId,
        reason: `Refused: cannot grant ${permission.code} to a role that outranks the caller`,
        entityType: 'auth_role',
        entityId: role.id,
      })
      throw new ForbiddenError('The caller cannot grant a permission to a role that outranks their own')
    }

    if ((await authorization.hasPermission(actorUserId, permission.code, { db: client })) !== true) {
      await recordRefusal(client, {
        actorUserId,
        reason: `Refused: cannot grant ${permission.code}, which the caller does not hold`,
        entityType: 'auth_role',
        entityId: role.id,
      })
      throw new ForbiddenError('The caller cannot grant a permission it does not hold')
    }

    const existing = await client.rolePermission.findFirst({
      where: { roleId: role.id, permissionId: permission.id },
    })
    if (existing !== null && existing !== undefined) {
      throw new ConflictError('The role already grants that permission')
    }

    // Q-11: two roles that can grant the same permission must carry distinct priorities.
    const peers = await client.rolePermission.findMany({ where: { permissionId: permission.id } })
    const peerRoleIds = [...new Set((peers ?? []).map((row) => row.roleId))].sort()

    if (peerRoleIds.length > 0) {
      const peerRoles = await client.role.findMany({ where: { id: { in: peerRoleIds } } })
      const clash = (peerRoles ?? []).find(
        (peer) => peer.isActive === true && peer.priority === role.priority,
      )

      if (clash !== undefined) {
        throw new ConflictError(
          `Role ${clash.code} already grants ${permission.code} at priority ${clash.priority}; priorities must differ`,
        )
      }
    }

    return client.$transaction(async (tx) => {
      const created = await tx.rolePermission.create({
        data: { roleId: role.id, permissionId: permission.id, grantedByUserId: actorUserId },
      })

      await audit.record(
        {
          actorType: 'USER',
          actorUserId,
          action: 'ASSIGN',
          module: AUDIT_MODULE,
          entityType: ROLE_PERMISSION_ENTITY,
          entityId: created.id,
          afterData: { roleId: role.id, permissionId: permission.id, roleCode: role.code, permissionCode: permission.code },
          changedFields: ['roleId', 'permissionId'],
          reason: input.reason ?? `Permission ${permission.code} granted to role ${role.code}`,
        },
        { db: tx },
      )

      return { id: created.id }
    })
  }

  /** Remove a permission from a role. */
  async function revokePermissionFromRole({ actorUserId, rolePermissionId, reason } = {}) {
    const { reason: revokeReason } = validateRevocation({ reason })
    const client = getDb()

    await loadActor(client, actorUserId)

    const existing = await client.rolePermission.findUnique({ where: { id: rolePermissionId } })
    if (existing === null || existing === undefined) throw new NotFoundError('Role permission not found')

    const role = await client.role.findUnique({ where: { id: existing.roleId } })
    if (role === null || role === undefined) throw new NotFoundError('Role not found')

    if (role.isSystem === true) {
      await recordRefusal(client, {
        actorUserId,
        reason: `Refused: ${role.code} is a protected system role; its permission mapping is owned by the catalogue`,
        entityType: 'auth_role',
        entityId: role.id,
      })
      throw new ConflictError(
        'System role permission mappings are protected and cannot be changed through role management',
      )
    }

    const highest = await actorHighestPriority(client, actorUserId)

    if (highest === null || role.priority > highest) {
      await recordRefusal(client, {
        actorUserId,
        reason: 'Refused: cannot change a role that outranks the caller',
        entityType: 'auth_role',
        entityId: role.id,
      })
      throw new ForbiddenError('The caller cannot change a role that outranks their own')
    }

    return client.$transaction(async (tx) => {
      await tx.rolePermission.delete({ where: { id: existing.id } })

      await audit.record(
        {
          actorType: 'USER',
          actorUserId,
          action: 'DELETE',
          module: AUDIT_MODULE,
          entityType: ROLE_PERMISSION_ENTITY,
          entityId: existing.id,
          beforeData: { roleId: existing.roleId, permissionId: existing.permissionId },
          changedFields: ['roleId', 'permissionId'],
          reason: revokeReason ?? 'Role permission revoked',
        },
        { db: tx },
      )

      return { id: existing.id }
    })
  }

  return {
    assignRole,
    updateAssignment,
    revokeAssignment,
    grantPermissionToRole,
    revokePermissionFromRole,
  }
}

export const rbacService = createRbacService()

export default rbacService
