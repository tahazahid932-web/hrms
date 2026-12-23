import { MODULE_CODES as MODULE_CODE_VALUES, PERMISSION_ACTIONS as PERMISSION_ACTION_VALUES } from '../domain/enums.js'

/**
 * Catalogue validation (Milestone A4).
 *
 * The catalogue is code, so a bad entry is a defect rather than user input. It is still checked
 * before anything is written, against the enum catalogue in `domain/enums.js` (which a test pins
 * to the generated Prisma client), so a typo fails immediately instead of creating a permission the
 * schema would reject or a role whose mapping can never match.
 */

const MODULE_CODES = new Set(MODULE_CODE_VALUES)
const PERMISSION_ACTIONS = new Set(PERMISSION_ACTION_VALUES)

const CODE_PATTERN = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/
const ROLE_CODE_PATTERN = /^[A-Z][A-Z0-9_]*$/
/** `auth_permission.description` and `auth_role.description` are both `VARCHAR(300)`. */
const DESCRIPTION_MAX = 300
const ROLE_NAME_MAX = 120

export class CatalogueError extends Error {
  constructor(problems) {
    super(`Invalid provisioning catalogue: ${problems.map((problem) => problem.message).join('; ')}`)
    this.name = 'CatalogueError'
    this.problems = problems
  }
}

function checkPermission(spec, problems) {
  if (typeof spec?.code !== 'string' || CODE_PATTERN.test(spec.code) !== true) {
    problems.push({ code: spec?.code ?? null, message: 'permission code must be resource.action in lower case' })
    return
  }

  if (MODULE_CODES.has(spec.module) !== true) {
    problems.push({ code: spec.code, message: `unknown module ${String(spec.module)}` })
  }

  if (PERMISSION_ACTIONS.has(spec.action) !== true) {
    problems.push({ code: spec.code, message: `unknown action ${String(spec.action)}` })
  }

  if (typeof spec.resource !== 'string' || spec.resource === '' || spec.resource.length > 64) {
    problems.push({ code: spec.code, message: 'resource must be 1 to 64 characters' })
  }

  if (spec.code !== `${spec.resource}.${String(spec.action).toLowerCase()}`) {
    problems.push({ code: spec.code, message: 'code must be resource.action for its own resource and action' })
  }

  if (typeof spec.description !== 'string' || spec.description.trim() === '') {
    problems.push({ code: spec.code, message: 'description must be a non-empty sentence' })
  } else if (spec.description.length > DESCRIPTION_MAX) {
    problems.push({ code: spec.code, message: `description must be at most ${DESCRIPTION_MAX} characters` })
  }

  if (typeof spec.isSensitive !== 'boolean') {
    problems.push({ code: spec.code, message: 'isSensitive must be a boolean' })
  }
}

function checkRole(role, permissionCodes, problems) {
  if (typeof role?.code !== 'string' || ROLE_CODE_PATTERN.test(role.code) !== true) {
    problems.push({ code: role?.code ?? null, message: 'role code must be upper snake case' })
    return
  }

  if (typeof role.name !== 'string' || role.name.trim() === '' || role.name.length > ROLE_NAME_MAX) {
    problems.push({ code: role.code, message: `name must be 1 to ${ROLE_NAME_MAX} characters` })
  }

  if (typeof role.description !== 'string' || role.description.trim() === '') {
    problems.push({ code: role.code, message: 'description must state the purpose of the role' })
  } else if (role.description.length > DESCRIPTION_MAX) {
    // M-10: without this, an over-long role description was only discovered when provisioning
    // reached the database, and the failure looked like an environment problem.
    problems.push({
      code: role.code,
      message: `role description must be at most ${DESCRIPTION_MAX} characters`,
    })
  }

  if (Number.isInteger(role.priority) !== true) {
    problems.push({ code: role.code, message: 'priority must be an integer' })
  }

  if (Array.isArray(role.permissions) !== true || role.permissions.length === 0) {
    problems.push({ code: role.code, message: 'a system role must grant at least one permission' })
    return
  }

  for (const code of role.permissions) {
    if (permissionCodes.has(code) !== true) {
      problems.push({ code: role.code, message: `grants unknown permission ${String(code)}` })
    }
  }

  if (new Set(role.permissions).size !== role.permissions.length) {
    problems.push({ code: role.code, message: 'grants the same permission twice' })
  }
}

/**
 * Validate a catalogue before it is used.
 *
 * @param {{ permissions: readonly object[], roles: readonly object[] }} catalogue
 * @throws {CatalogueError}
 */
export function validateCatalogue({ permissions, roles }) {
  const problems = []

  const codes = new Set()
  for (const spec of permissions) {
    checkPermission(spec, problems)
    if (codes.has(spec.code)) problems.push({ code: spec.code, message: 'duplicate permission code' })
    codes.add(spec.code)
  }

  const roleCodes = new Set()
  for (const role of roles) {
    checkRole(role, codes, problems)
    if (roleCodes.has(role.code)) problems.push({ code: role.code, message: 'duplicate role code' })
    roleCodes.add(role.code)
  }

  // Q-11: two roles that can grant the same permission must not share a priority. Checked here so
  // a catalogue edit cannot ship an equal-priority conflict that runtime resolution would deny.
  const priorityByCode = new Map()
  for (const role of roles) {
    for (const code of role.permissions ?? []) {
      const seen = priorityByCode.get(code) ?? []
      for (const other of seen) {
        if (other.priority === role.priority) {
          problems.push({
            code: role.code,
            message: `equal-priority conflict with ${other.code} on ${code} (both priority ${role.priority})`,
          })
        }
      }
      seen.push({ code: role.code, priority: role.priority })
      priorityByCode.set(code, seen)
    }
  }

  if (problems.length > 0) throw new CatalogueError(problems)
}
