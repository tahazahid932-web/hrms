import { getPrismaClient } from '../utils/prisma.js'

/**
 * Central authorization service (Milestone A3).
 *
 * Every protected request asks this service, and nothing else, whether a principal may act. The
 * rules come from D-08, section 13.2 of the architecture and the Q-11 / F-2 amendments:
 *
 * 1. An assignment is in force only when `is_active` is true, `now >= effective_from` and
 *    `effective_to IS NULL OR now < effective_to` (half-open window). Its role must also be active.
 * 2. The highest numeric `auth_role.priority` among the roles granting a permission wins. A
 *    lower-priority grant neither widens nor narrows it.
 * 3. Two different roles granting the same permission at the same priority is a configuration
 *    error (Q-11). Resolution then fails closed: the permission is denied.
 * 4. The effective scope is every scope at which the winning role is assigned. A request is
 *    allowed when its scope is contained in one of them.
 * 5. Containment comes from real organisational relationships, never from the order of
 *    `ScopeType` (F-2). When containment cannot be established, access is denied.
 *
 * Nothing here trusts a caller-supplied role name, permission code, scope or user id: the principal
 * comes from the session, the permission code from the route definition, and the scope from the
 * server-side description of the resource.
 */

/** A walk longer than this means the tree is malformed or cyclic; containment then fails. */
const MAX_HIERARCHY_DEPTH = 32

/** Reasons are for logs and tests. They never reach a client. */
export const DENY_REASON = Object.freeze({
  UNKNOWN_PERMISSION: 'UNKNOWN_PERMISSION',
  NO_ASSIGNMENT: 'NO_ASSIGNMENT',
  NO_PERMISSION: 'NO_PERMISSION',
  PRIORITY_CONFLICT: 'PRIORITY_CONFLICT',
  SCOPE_MISMATCH: 'SCOPE_MISMATCH',
  SCOPE_UNRESOLVED: 'SCOPE_UNRESOLVED',
  SUBJECT_MISMATCH: 'SUBJECT_MISMATCH',
})

export const SCOPE_TYPE = Object.freeze({
  GLOBAL: 'GLOBAL',
  BRANCH: 'BRANCH',
  DEPARTMENT: 'DEPARTMENT',
  LOCATION: 'LOCATION',
  SELF: 'SELF',
})

function asDate(value) {
  return value instanceof Date ? value : new Date(value)
}

/**
 * True when an assignment is inside its administrative switch and its effective window.
 *
 * @param {{ isActive?: boolean, effectiveFrom?: Date|string, effectiveTo?: Date|string|null }} assignment
 * @param {Date} at
 */
export function isAssignmentInForce(assignment, at) {
  if (assignment?.isActive !== true) return false
  if (assignment.effectiveFrom === null || assignment.effectiveFrom === undefined) return false

  if (asDate(assignment.effectiveFrom).getTime() > at.getTime()) return false

  if (assignment.effectiveTo !== null && assignment.effectiveTo !== undefined) {
    if (at.getTime() >= asDate(assignment.effectiveTo).getTime()) return false
  }

  return true
}

/**
 * The scope an assignment carries, normalised to one object.
 *
 * @returns {{ type: string, branchId?: string, departmentId?: string, locationId?: string }}
 */
export function scopeOf(assignment) {
  const type = assignment.scopeType

  if (type === SCOPE_TYPE.BRANCH) return { type, branchId: assignment.branchId ?? null }
  if (type === SCOPE_TYPE.DEPARTMENT) return { type, departmentId: assignment.departmentId ?? null }
  if (type === SCOPE_TYPE.LOCATION) return { type, locationId: assignment.locationId ?? null }

  return { type }
}

/** A stable key for a scope, used for sorting so results never depend on row order. */
export function scopeKey(scope) {
  return [scope.type, scope.branchId ?? '', scope.departmentId ?? '', scope.locationId ?? ''].join(':')
}

function compareScopes(left, right) {
  return scopeKey(left).localeCompare(scopeKey(right))
}

/**
 * Choose the winning role for one permission.
 *
 * @param {Array<{ roleId: string, roleCode: string, priority: number, scope: object }>} grants
 * @returns {{ conflict: true, priorities: number[], roleCodes: string[] } | { conflict: false, winner: object }}
 */
export function selectWinningRole(grants) {
  const byRole = new Map()

  for (const grant of grants) {
    const existing = byRole.get(grant.roleId)
    if (existing === undefined) {
      byRole.set(grant.roleId, {
        roleId: grant.roleId,
        roleCode: grant.roleCode,
        priority: grant.priority,
        scopes: [grant.scope],
      })
      continue
    }
    existing.scopes.push(grant.scope)
  }

  const roles = [...byRole.values()]
  if (roles.length === 0) return { conflict: false, winner: null }

  const highest = Math.max(...roles.map((role) => role.priority))
  const top = roles.filter((role) => role.priority === highest)

  if (top.length > 1) {
    return {
      conflict: true,
      priorities: [highest],
      roleCodes: top.map((role) => role.roleCode).sort(),
    }
  }

  const [winner] = top
  return {
    conflict: false,
    winner: {
      roleId: winner.roleId,
      roleCode: winner.roleCode,
      priority: winner.priority,
      scopes: [...winner.scopes].sort(compareScopes),
    },
  }
}

export function createAuthorizationService({ getDb = getPrismaClient, now = () => new Date() } = {}) {
  /**
   * The roles a principal effectively holds, with the scopes each is assigned at.
   *
   * This is the single place where the two temporal rules are applied — the assignment must be
   * active, inside its half-open effective window, and its role must be active — so permission
   * resolution and capability reporting cannot drift apart. Ordered by priority (highest first),
   * then by code, so a caller never depends on row order.
   *
   * @returns {Promise<Array<{ roleId: string, code: string, name: string|null, priority: number,
   *   scopes: object[] }>>}
   */
  async function loadEffectiveRoles(userId, { db } = {}) {
    if (typeof userId !== 'string' || userId === '') return []

    const client = db ?? getDb()
    const at = now()

    const assignments = await client.userRoleAssignment.findMany({
      where: { userId, isActive: true },
    })

    const inForce = (assignments ?? []).filter((assignment) => isAssignmentInForce(assignment, at))
    if (inForce.length === 0) return []

    const roleIds = [...new Set(inForce.map((assignment) => assignment.roleId))].sort()
    const roles = await client.role.findMany({ where: { id: { in: roleIds } } })

    return (roles ?? [])
      .filter((role) => role.isActive === true)
      .sort((left, right) => {
        const byPriority = (right.priority ?? 0) - (left.priority ?? 0)
        return byPriority !== 0 ? byPriority : String(left.code).localeCompare(String(right.code))
      })
      .map((role) => ({
        roleId: role.id,
        code: role.code,
        name: role.name ?? null,
        priority: role.priority,
        scopes: inForce
          .filter((assignment) => assignment.roleId === role.id)
          .map(scopeOf)
          .sort(compareScopes),
      }))
  }

  /**
   * Resolve every permission the principal holds, and the roles that produced it.
   *
   * Four explicit queries instead of nested includes: the shape is the same on every driver and
   * the result is sorted, so nothing downstream can depend on database row order.
   *
   * @returns {Promise<{ roles: object[], permissions: Map<string, object> }>}
   *   `permissions` maps a permission code to its resolution outcome (winner, or a conflict).
   */
  async function resolveGrants(userId, { db } = {}) {
    const client = db ?? getDb()
    const roles = await loadEffectiveRoles(userId, { db: client })
    if (roles.length === 0) return { roles, permissions: new Map() }

    const rolePermissions = await client.rolePermission.findMany({
      where: { roleId: { in: roles.map((role) => role.roleId) } },
    })

    const permissionIds = [
      ...new Set((rolePermissions ?? []).map((row) => row.permissionId)),
    ].sort()
    if (permissionIds.length === 0) return { roles, permissions: new Map() }

    const permissions = await client.permission.findMany({ where: { id: { in: permissionIds } } })
    const codeById = new Map((permissions ?? []).map((permission) => [permission.id, permission.code]))
    const rolesById = new Map(roles.map((role) => [role.roleId, role]))

    const grantingRolesByCode = new Map()

    for (const row of rolePermissions ?? []) {
      const code = codeById.get(row.permissionId)
      const role = rolesById.get(row.roleId)
      if (code === undefined || role === undefined) continue

      const granting = grantingRolesByCode.get(code) ?? []
      granting.push(role)
      grantingRolesByCode.set(code, granting)
    }

    const resolved = new Map()

    for (const [code, grantingRoles] of grantingRolesByCode) {
      const grants = []

      for (const role of grantingRoles) {
        for (const scope of role.scopes) {
          grants.push({
            roleId: role.roleId,
            roleCode: role.code,
            priority: role.priority,
            scope,
          })
        }
      }

      resolved.set(code, selectWinningRole(grants))
    }

    return { roles, permissions: resolved }
  }

  /**
   * Load the in-force role assignments of a user and the permissions their roles grant.
   *
   * @returns {Promise<Map<string, object>>} permission code -> resolution outcome
   */
  async function loadPermissionMap(userId, { db } = {}) {
    const { permissions } = await resolveGrants(userId, { db })
    return permissions
  }

  /**
   * Does the principal hold a permission at all, ignoring scope?
   *
   * @returns {Promise<boolean>}
   */
  async function hasPermission(userId, permissionCode, { db } = {}) {
    const map = await loadPermissionMap(userId, { db })
    const outcome = map.get(permissionCode)

    return outcome !== undefined && outcome.conflict === false && outcome.winner !== null
  }

  /**
   * The scopes at which the principal holds a permission.
   *
   * @returns {Promise<{ granted: boolean, reason?: string, scopes?: object[], roleCode?: string }>}
   */
  async function permissionScopes(userId, permissionCode, { db } = {}) {
    const map = await loadPermissionMap(userId, { db })
    const outcome = map.get(permissionCode)

    if (outcome === undefined) return { granted: false, reason: DENY_REASON.NO_PERMISSION }
    if (outcome.conflict === true) return { granted: false, reason: DENY_REASON.PRIORITY_CONFLICT }

    return {
      granted: true,
      scopes: outcome.winner.scopes,
      roleCode: outcome.winner.roleCode,
      priority: outcome.winner.priority,
    }
  }

  /**
   * Establish containment from real organisational relationships (F-2).
   *
   * - `GLOBAL` contains every scope.
   * - `SELF` contains only the principal's own records.
   * - `BRANCH` contains the branch, its departments and the locations that resolve to it.
   * - `DEPARTMENT` contains the department and its descendant departments. A department can span
   *   locations, so it does not contain a location.
   * - `LOCATION` contains the location and its descendant locations. A location is not a
   *   department, so it does not contain one.
   *
   * Anything else — including a scope whose references are missing or whose tree is broken — is
   * not contained.
   */
  async function scopeContains(grantScope, requestScope, { db } = {}) {
    if (grantScope === null || requestScope === null) return false
    if (requestScope.type === SCOPE_TYPE.GLOBAL) return grantScope.type === SCOPE_TYPE.GLOBAL

    const client = db ?? getDb()

    if (grantScope.type === SCOPE_TYPE.GLOBAL) return true

    if (requestScope.type === SCOPE_TYPE.SELF) {
      return grantScope.type === SCOPE_TYPE.SELF
    }

    if (grantScope.type === SCOPE_TYPE.SELF) return false

    if (grantScope.type === SCOPE_TYPE.BRANCH) {
      if (grantScope.branchId === null || grantScope.branchId === undefined) return false
      if (requestScope.type === SCOPE_TYPE.BRANCH) return grantScope.branchId === requestScope.branchId
      if (requestScope.type === SCOPE_TYPE.DEPARTMENT) {
        return (await branchOfDepartment(client, requestScope.departmentId)) === grantScope.branchId
      }
      if (requestScope.type === SCOPE_TYPE.LOCATION) {
        return (await branchOfLocation(client, requestScope.locationId)) === grantScope.branchId
      }
      return false
    }

    if (grantScope.type === SCOPE_TYPE.DEPARTMENT) {
      if (grantScope.departmentId === null || grantScope.departmentId === undefined) return false
      if (requestScope.type !== SCOPE_TYPE.DEPARTMENT) return false
      return departmentIsWithin(client, requestScope.departmentId, grantScope.departmentId)
    }

    if (grantScope.type === SCOPE_TYPE.LOCATION) {
      if (grantScope.locationId === null || grantScope.locationId === undefined) return false
      if (requestScope.type !== SCOPE_TYPE.LOCATION) return false
      return locationIsWithin(client, requestScope.locationId, grantScope.locationId)
    }

    return false
  }

  async function branchOfDepartment(client, departmentId) {
    if (typeof departmentId !== 'string' || departmentId === '') return null

    let current = await client.department.findUnique({ where: { id: departmentId } })
    let depth = 0

    while (current !== null && current !== undefined && depth < MAX_HIERARCHY_DEPTH) {
      if (current.branchId) return current.branchId
      if (!current.parentDepartmentId) return null
      current = await client.department.findUnique({ where: { id: current.parentDepartmentId } })
      depth += 1
    }

    return null
  }

  /** The branch a location resolves to: its own, or the nearest ancestor's. */
  async function branchOfLocation(client, locationId) {
    if (typeof locationId !== 'string' || locationId === '') return null

    let current = await client.location.findUnique({ where: { id: locationId } })
    let depth = 0

    while (current !== null && current !== undefined && depth < MAX_HIERARCHY_DEPTH) {
      if (current.branchId) return current.branchId
      if (!current.parentLocationId) return null
      current = await client.location.findUnique({ where: { id: current.parentLocationId } })
      depth += 1
    }

    return null
  }

  async function departmentIsWithin(client, candidateId, ancestorId) {
    if (typeof candidateId !== 'string' || candidateId === '') return false

    let currentId = candidateId
    let depth = 0

    while (currentId && depth < MAX_HIERARCHY_DEPTH) {
      if (currentId === ancestorId) return true
      const current = await client.department.findUnique({ where: { id: currentId } })
      if (current === null || current === undefined) return false
      currentId = current.parentDepartmentId
      depth += 1
    }

    return false
  }

  async function locationIsWithin(client, candidateId, ancestorId) {
    if (typeof candidateId !== 'string' || candidateId === '') return false

    let currentId = candidateId
    let depth = 0

    while (currentId && depth < MAX_HIERARCHY_DEPTH) {
      if (currentId === ancestorId) return true
      const current = await client.location.findUnique({ where: { id: currentId } })
      if (current === null || current === undefined) return false
      currentId = current.parentLocationId
      depth += 1
    }

    return false
  }

  /**
   * Decide a request.
   *
   * @param {{ userId: string, permission: string, scope?: object|null, subjectUserId?: string|null }} request
   *   `scope` is the server-side description of the resource. `subjectUserId` is set when the
   *   request is about a specific person, so `SELF` can be evaluated.
   * @returns {Promise<{ allowed: boolean, reason?: string, roleCode?: string }>}
   */
  async function authorize({ userId, permission, scope = null, subjectUserId = null }, { db } = {}) {
    if (typeof userId !== 'string' || userId === '') {
      return { allowed: false, reason: DENY_REASON.NO_ASSIGNMENT }
    }
    if (typeof permission !== 'string' || permission === '') {
      return { allowed: false, reason: DENY_REASON.UNKNOWN_PERMISSION }
    }

    const client = db ?? getDb()
    const map = await loadPermissionMap(userId, { db: client })
    const outcome = map.get(permission)

    if (outcome === undefined) return { allowed: false, reason: DENY_REASON.NO_PERMISSION }
    if (outcome.conflict === true) return { allowed: false, reason: DENY_REASON.PRIORITY_CONFLICT }

    const requestScope = scope ?? { type: SCOPE_TYPE.GLOBAL }

    if (requestScope.type === SCOPE_TYPE.SELF) {
      if (typeof subjectUserId !== 'string' || subjectUserId === '') {
        return { allowed: false, reason: DENY_REASON.SCOPE_UNRESOLVED }
      }
      if (subjectUserId !== userId) {
        return { allowed: false, reason: DENY_REASON.SUBJECT_MISMATCH }
      }
    }

    for (const grantScope of outcome.winner.scopes) {
      if (await scopeContains(grantScope, requestScope, { db: client })) {
        return { allowed: true, roleCode: outcome.winner.roleCode }
      }
    }

    return { allowed: false, reason: DENY_REASON.SCOPE_MISMATCH }
  }

  return {
    loadEffectiveRoles,
    resolveGrants,
    loadPermissionMap,
    hasPermission,
    permissionScopes,
    authorize,
    scopeContains,
  }
}

export const authorizationService = createAuthorizationService()

export default authorizationService
