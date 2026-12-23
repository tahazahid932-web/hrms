import { ConflictError, ValidationError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { hashPassword } from '../utils/password.js'
import { assertPasswordPolicy } from '../validation/auth.validation.js'
import { auditService as defaultAuditService } from '../services/audit.service.js'
import { SYSTEM_ROLE_CODE } from './roleCatalogue.js'

/**
 * First-administrator bootstrap (Milestone A4).
 *
 * The only way to create the first system administrator. It is a command-line boundary with no
 * HTTP route, and it is deliberately unable to do anything twice:
 *
 * - If any `SYSTEM_ADMIN` account exists, in any state, the run is refused and audited. A deleted
 *   or disabled administrator still blocks, because reviving administrator access is a human
 *   decision, not something a bootstrap script should infer.
 * - If the email or username is already taken, the run is refused rather than taking over the
 *   account.
 * - The password is hashed with the A2 Argon2id helper before it reaches the database and is never
 *   returned, logged or written to the audit log.
 * - `must_change_password` is set, so the first login can only change the password.
 * - The account receives exactly one role, `SYSTEM_ADMIN`, at `GLOBAL` scope, assigned with a
 *   `SYSTEM` actor because no human administrator exists yet.
 */

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,64}$/
const EMAIL_MAX = 160
const AUDIT_MODULE = 'AUTH'

/**
 * Derive a username from an email address.
 *
 * Shared with the employee account provisioning command (`employeeAccountProvisioning.service.js`)
 * so two accounts created from the same address pattern cannot disagree.
 */
export function deriveUsername(email) {
  const local = email.split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '.')
  return local.length >= 3 ? local.slice(0, 64) : null
}

/**
 * Validate bootstrap input. Kept separate so the CLI can report problems before touching a
 * database and so the service can be tested without one.
 *
 * @throws {ValidationError}
 */
export function validateBootstrapInput({ email, password, username } = {}) {
  const problems = []

  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : ''
  if (normalizedEmail === '') {
    problems.push({ field: 'email', message: 'is required' })
  } else if (normalizedEmail.length > EMAIL_MAX) {
    problems.push({ field: 'email', message: `must be at most ${EMAIL_MAX} characters` })
  } else if (EMAIL_PATTERN.test(normalizedEmail) !== true) {
    problems.push({ field: 'email', message: 'must be a valid email address' })
  }

  const derived = normalizedEmail === '' ? null : deriveUsername(normalizedEmail)
  const normalizedUsername =
    typeof username === 'string' && username.trim() !== '' ? username.trim() : derived

  if (normalizedUsername === null || normalizedUsername === '') {
    problems.push({ field: 'username', message: 'is required' })
  } else if (USERNAME_PATTERN.test(normalizedUsername) !== true) {
    problems.push({ field: 'username', message: 'must be 3 to 64 characters of letters, digits, dot, dash or underscore' })
  }

  if (problems.length > 0) throw new ValidationError('Validation failed', problems)

  const checkedPassword = assertPasswordPolicy(password, 'password')

  return { email: normalizedEmail, username: normalizedUsername, password: checkedPassword }
}

export function createAdminBootstrapService({
  getDb = getPrismaClient,
  audit = defaultAuditService,
  now = () => new Date(),
} = {}) {
  /**
   * Create the first system administrator and grant the system role.
   *
   * @param {{ email: string, password: string, username?: string }} input
   * @returns {Promise<{ userId: string, email: string, username: string, roleCode: string }>}
   * @throws {ValidationError} invalid input
   * @throws {ConflictError} an administrator, email or username already exists, or the role is missing
   */
  async function provisionFirstAdministrator(input = {}) {
    const values = validateBootstrapInput(input)
    const client = getDb()

    const existingAdmin = await client.user.findFirst({ where: { accountType: 'SYSTEM_ADMIN' } })

    if (existingAdmin !== null && existingAdmin !== undefined) {
      // Audited before throwing: there is no state change to roll back, and a second bootstrap
      // attempt is exactly the event an operator needs to see.
      await client.$transaction(async (tx) => {
        await audit.record(
          {
            actorType: 'SYSTEM',
            action: 'ESCALATE',
            module: AUDIT_MODULE,
            entityType: 'auth_user',
            entityId: existingAdmin.id,
            changedFields: [],
            reason: 'Refused: an administrator already exists; bootstrap cannot run again',
          },
          { db: tx },
        )
      })

      throw new ConflictError('An administrator already exists; this command will not replace or reset it')
    }

    const emailOwner = await client.user.findFirst({ where: { email: values.email } })
    if (emailOwner !== null && emailOwner !== undefined) {
      throw new ConflictError('A user with that email already exists')
    }

    const usernameOwner = await client.user.findFirst({ where: { username: values.username } })
    if (usernameOwner !== null && usernameOwner !== undefined) {
      throw new ConflictError('A user with that username already exists')
    }

    const role = await client.role.findFirst({ where: { code: SYSTEM_ROLE_CODE.SYSTEM_ADMIN } })
    if (role === null || role === undefined) {
      throw new ConflictError(
        'The SYSTEM_ADMIN role is not provisioned; run the RBAC provisioning command first',
      )
    }
    if (role.isSystem !== true) {
      throw new ConflictError('The SYSTEM_ADMIN role is not a protected system role; refusing to use it')
    }

    const passwordHash = await hashPassword(values.password)
    const effectiveFrom = now()

    return client.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: values.email,
          username: values.username,
          passwordHash,
          accountType: 'SYSTEM_ADMIN',
          isActive: true,
          mustChangePassword: true,
        },
      })

      const assignment = await tx.userRoleAssignment.create({
        data: {
          userId: user.id,
          roleId: role.id,
          scopeType: 'GLOBAL',
          effectiveFrom,
          isActive: true,
          assignedByUserId: null,
        },
      })

      await audit.record(
        {
          actorType: 'SYSTEM',
          action: 'CREATE',
          module: AUDIT_MODULE,
          entityType: 'auth_user',
          entityId: user.id,
          afterData: {
            accountType: 'SYSTEM_ADMIN',
            mustChangePassword: true,
            isActive: true,
          },
          changedFields: ['email', 'username', 'accountType', 'mustChangePassword'],
          reason: 'First system administrator provisioned by the bootstrap command',
        },
        { db: tx },
      )

      await audit.record(
        {
          actorType: 'SYSTEM',
          action: 'ASSIGN',
          module: AUDIT_MODULE,
          entityType: 'auth_user_role_assignment',
          entityId: assignment.id,
          afterData: {
            userId: user.id,
            roleCode: SYSTEM_ROLE_CODE.SYSTEM_ADMIN,
            scopeType: 'GLOBAL',
          },
          changedFields: ['userId', 'roleId', 'scopeType'],
          reason: 'First system administrator received the SYSTEM_ADMIN role',
        },
        { db: tx },
      )

      return {
        userId: user.id,
        email: user.email,
        username: user.username,
        roleCode: SYSTEM_ROLE_CODE.SYSTEM_ADMIN,
      }
    })
  }

  return { provisionFirstAdministrator }
}

export const adminBootstrapService = createAdminBootstrapService()

export default adminBootstrapService
