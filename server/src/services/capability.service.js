import { SCOPE_TYPE, authorizationService as defaultAuthorization } from './authorization.service.js'

/**
 * What the signed-in account may effectively do (D1).
 *
 * This service answers a question the identity payload could not: *which permissions does this
 * principal actually hold, and where?* It resolves nothing itself. `authorizationService.resolveGrants`
 * already applies the A3 rules — the assignment window, the active-role check, the highest-priority
 * winner per permission, and the Q-11 conflict refusal — and this module only re-states that
 * outcome in a shape a client can read. There is no second implementation of authorization here,
 * which is what keeps the answer honest: if the server would refuse a request, the payload does not
 * claim the permission.
 *
 * Two properties are deliberate:
 *
 * 1. **A conflict is reported, not hidden.** Two roles granting one permission at the same priority
 *    is a configuration error, and the resolver denies it. It appears in `conflicts` so a screen can
 *    say "this needs an administrator" instead of silently omitting the row.
 * 2. **Scope survives the flattening.** A flat `permissions: string[]` loses *where* a permission
 *    applies, which is the difference between a department manager and an administrator.
 *    `permissionScopes` carries the winning scopes for every permission that is not global, and
 *    `roles` carries the scope of each role assignment. A permission with no entry in
 *    `permissionScopes` is held globally — that absence means "unrestricted", never "not held"
 *    (holding is decided by `permissions`).
 *
 * This is identity data about the caller's own authority, and it grants nothing: every request is
 * still authorized on the server from the session cookie alone. A client that tampered with this
 * payload would draw navigation it cannot use and would then collect `403`s.
 */

/** The only status this service produces. The client distinguishes it from `unknown`/`anonymous`. */
export const CAPABILITY_STATUS = Object.freeze({ KNOWN: 'known' })

/**
 * A scope as it travels to a client: the type and only the identifier that type uses.
 *
 * Internal row ids of roles and assignments stay behind; a scope identifier is included because
 * without it "department scope" would be a claim the client could not tell apart from any other.
 */
function publicScope(scope) {
  const type = scope?.type ?? null
  if (type === SCOPE_TYPE.BRANCH) return { type, branchId: scope.branchId ?? null }
  if (type === SCOPE_TYPE.DEPARTMENT) return { type, departmentId: scope.departmentId ?? null }
  if (type === SCOPE_TYPE.LOCATION) return { type, locationId: scope.locationId ?? null }
  return { type }
}

/** True when the grant is unrestricted, so the scope adds nothing a client needs. */
function isGlobalOnly(scopes) {
  return scopes.length > 0 && scopes.every((scope) => scope.type === SCOPE_TYPE.GLOBAL)
}

export function createCapabilityService({
  authorization = defaultAuthorization,
  now = () => new Date(),
} = {}) {
  /**
   * Describe the effective authority of one principal.
   *
   * @param {string} userId the authenticated account, taken from the session and nothing else
   * @returns {Promise<{ status: string, permissions: string[], permissionScopes: Record<string, object[]>,
   *   roles: Array<{ code: string, name: string|null, priority: number, scopes: object[] }>,
   *   conflicts: string[], resolvedAt: string }>}
   */
  async function describeFor(userId, { db } = {}) {
    const { roles, permissions } = await authorization.resolveGrants(userId, { db })

    const codes = []
    const conflicts = []

    for (const [code, outcome] of permissions) {
      if (outcome?.conflict === true) {
        conflicts.push(code)
        continue
      }
      if (outcome?.winner === null || outcome?.winner === undefined) continue
      codes.push(code)
    }

    codes.sort()
    conflicts.sort()

    const permissionScopes = {}
    for (const code of codes) {
      const scopes = permissions.get(code).winner.scopes ?? []
      if (!isGlobalOnly(scopes)) permissionScopes[code] = scopes.map(publicScope)
    }

    return {
      status: CAPABILITY_STATUS.KNOWN,
      permissions: codes,
      permissionScopes,
      roles: roles.map((role) => ({
        code: role.code,
        name: role.name,
        priority: role.priority,
        scopes: role.scopes.map(publicScope),
      })),
      conflicts,
      resolvedAt: now().toISOString(),
    }
  }

  return { describeFor }
}

export const capabilityService = createCapabilityService()

export default capabilityService
