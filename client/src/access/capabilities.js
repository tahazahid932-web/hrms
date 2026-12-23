/**
 * What the signed-in account may do, as far as the client knows.
 *
 * `GET /api/v1/auth/me` and the login response carry a `capabilities` object (backend dependency
 * D1, resolved): the effective permissions, the scope of each, the roles behind them, and any
 * permission denied by a priority conflict. This module reads that payload and nothing else — it
 * never infers authority from `accountType`, an email or a route.
 *
 * Three states, and the difference matters more than it looks:
 *
 * - `known` — the payload arrived. `can()` answers `true` or `false` for every code.
 * - `unknown` — no usable payload (an older server, a failed resolution, a malformed body).
 *   `can()` answers `undefined`, which means "cannot be determined", not "not allowed". The
 *   interface hides permission-gated areas and explains why, rather than telling a user they lack a
 *   right they may well have.
 * - `anonymous` — nobody is signed in. `can()` answers `undefined` as well: there is no authority
 *   to describe.
 *
 * This is navigation, not enforcement. The server decides every request from the session cookie; a
 * client that edited this object would draw links it cannot use and collect `403`s.
 */

export const CAPABILITY_STATUS = Object.freeze({
  KNOWN: 'known',
  UNKNOWN: 'unknown',
  ANONYMOUS: 'anonymous',
})

/** A scope as the server sends it: a type and the identifier that type uses. */
function readScope(scope) {
  if (scope === null || typeof scope !== 'object') return null
  const type = typeof scope.type === 'string' ? scope.type : ''
  if (type === '') return null

  const read = { type }
  if (type === 'BRANCH') read.branchId = typeof scope.branchId === 'string' ? scope.branchId : null
  if (type === 'DEPARTMENT') {
    read.departmentId = typeof scope.departmentId === 'string' ? scope.departmentId : null
  }
  if (type === 'LOCATION') {
    read.locationId = typeof scope.locationId === 'string' ? scope.locationId : null
  }
  return read
}

function readScopes(scopes) {
  return Array.isArray(scopes) ? scopes.map(readScope).filter((scope) => scope !== null) : []
}

/** The `capabilities` object the server sends, when it is one this client understands. */
function readCapabilityPayload(capabilities) {
  if (capabilities === null || typeof capabilities !== 'object') return null
  if (capabilities.status !== 'known') return null
  if (!Array.isArray(capabilities.permissions)) return null

  const permissions = capabilities.permissions.filter(
    (code) => typeof code === 'string' && code !== '',
  )

  const scopes = {}
  const permissionScopes = capabilities.permissionScopes
  if (permissionScopes !== null && typeof permissionScopes === 'object') {
    for (const code of permissions) {
      const entry = permissionScopes[code]
      if (entry === undefined) continue
      const read = readScopes(entry)
      if (read.length > 0) scopes[code] = read
    }
  }

  const roles = Array.isArray(capabilities.roles)
    ? capabilities.roles
        .filter((role) => typeof role?.code === 'string' && role.code !== '')
        .map((role) => ({
          code: role.code,
          name: typeof role.name === 'string' ? role.name : null,
          priority: typeof role.priority === 'number' ? role.priority : null,
          scopes: readScopes(role.scopes),
        }))
    : []

  const conflicts = Array.isArray(capabilities.conflicts)
    ? capabilities.conflicts.filter((code) => typeof code === 'string' && code !== '')
    : []

  return { permissions, scopes, roles, conflicts }
}

/** The pre-D1 flat shape (`permissions` on the user itself), accepted so a stale server still works. */
function readLegacyPayload(user) {
  if (!Array.isArray(user.permissions)) return null

  const permissions = user.permissions.filter((code) => typeof code === 'string' && code !== '')

  const scopes = {}
  if (Array.isArray(user.scopes)) {
    for (const entry of user.scopes) {
      const code = typeof entry?.permission === 'string' ? entry.permission : ''
      if (code === '') continue
      const scope = readScope(entry.scope)
      scopes[code] = scope === null ? [] : [scope]
    }
  }

  return { permissions, scopes, roles: [], conflicts: [] }
}

/**
 * Build the capability description from the session payload.
 *
 * Anything that is not a complete payload — a string, a missing member, a `status` the client does
 * not recognise — is treated as "no capability data", never as "no permissions": those two lead to
 * very different behaviour, and only one of them is safe to guess.
 *
 * @param {{ capabilities?: unknown, permissions?: unknown, scopes?: unknown }|null|undefined} user
 * @returns {{ status: string, permissions: string[], scopes: Record<string, Array<object>>,
 *   roles: Array<{ code: string, name: string|null, priority: number|null, scopes: object[] }>,
 *   conflicts: string[], reason: string|null }}
 */
export function capabilitiesFromSession(user) {
  if (user === null || user === undefined) {
    return {
      status: CAPABILITY_STATUS.ANONYMOUS,
      permissions: [],
      scopes: {},
      roles: [],
      conflicts: [],
      reason: 'No session.',
    }
  }

  const payload = readCapabilityPayload(user.capabilities) ?? readLegacyPayload(user)

  if (payload === null) {
    return {
      status: CAPABILITY_STATUS.UNKNOWN,
      permissions: [],
      scopes: {},
      roles: [],
      conflicts: [],
      reason: 'The session payload carries no usable capability description.',
    }
  }

  return {
    status: CAPABILITY_STATUS.KNOWN,
    permissions: payload.permissions,
    scopes: payload.scopes,
    roles: payload.roles,
    conflicts: payload.conflicts,
    reason: null,
  }
}

/**
 * Whether the account holds a permission.
 *
 * @returns {true|false|undefined} `undefined` when the client cannot know
 */
export function can(capabilities, permission) {
  if (typeof permission !== 'string' || permission === '') return undefined
  if (capabilities?.status !== CAPABILITY_STATUS.KNOWN) return undefined
  return capabilities.permissions.includes(permission)
}

/** `true` only when every code is held; `undefined` when any answer is unknown. */
export function canAll(capabilities, permissions) {
  let sawUnknown = false
  for (const permission of permissions) {
    const answer = can(capabilities, permission)
    if (answer === false) return false
    if (answer === undefined) sawUnknown = true
  }
  return sawUnknown ? undefined : true
}

/** `true` when at least one code is held; `undefined` when no answer is `true` and one is unknown. */
export function canAny(capabilities, permissions) {
  let sawUnknown = false
  for (const permission of permissions) {
    const answer = can(capabilities, permission)
    if (answer === true) return true
    if (answer === undefined) sawUnknown = true
  }
  return sawUnknown ? undefined : false
}

/**
 * Whether a permission-gated element should be drawn.
 *
 * Strict on purpose: only a demonstrated `true` draws it. An unknown capability never renders a
 * control for something the account may not be allowed to do.
 */
export function isPermitted(capabilities, permission) {
  return can(capabilities, permission) === true
}

/**
 * The scopes a permission is held at, or `null` when the answer is "unrestricted".
 *
 * `null` also means "not known", so call a `can()` check first: a permission absent from
 * `permissions` is not held, while a permission with no scope entry is held everywhere.
 */
export function scopeFor(capabilities, permission) {
  if (capabilities?.status !== CAPABILITY_STATUS.KNOWN) return null
  return capabilities.scopes?.[permission] ?? null
}

/** The role codes the server reported, highest priority first. */
export function roleCodes(capabilities) {
  if (capabilities?.status !== CAPABILITY_STATUS.KNOWN) return []
  return (capabilities.roles ?? []).map((role) => role.code)
}

/** Permissions the server refused because two roles grant them at the same priority (Q-11). */
export function conflictsOf(capabilities) {
  if (capabilities?.status !== CAPABILITY_STATUS.KNOWN) return []
  return capabilities.conflicts ?? []
}

/** A short sentence for a screen that cannot determine authority. */
export function describeUnknownCapabilities() {
  return 'What your account may do could not be determined: the session response did not include a usable capability description. Areas that need a permission are hidden rather than guessed at.'
}

/**
 * A sentence explaining a conflict, or `null` when there is none.
 *
 * A conflict is not the user's mistake and not a reason to hide the fact: two roles granting one
 * permission at the same priority is a configuration error, and the server fails closed. Saying so
 * is the difference between "you cannot do this" and "this needs an administrator".
 */
export function describeConflicts(capabilities) {
  const conflicts = conflictsOf(capabilities)
  if (conflicts.length === 0) return null

  const codes = conflicts.join(', ')
  return `Your roles grant ${codes} at the same priority, so the server refuses it until an administrator resolves the conflict.`
}
