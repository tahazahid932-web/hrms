import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../utils/AppError.js'
import { businessToday, isoDateOf } from '../utils/businessDate.js'
import { PASSWORD_MAX_LENGTH, checkPasswordPolicy, hashPassword } from '../utils/password.js'
import { getPrismaClient } from '../utils/prisma.js'
import { canAccessEmployee } from '../authorization/employeeScope.js'
import { loadEmploymentState, lockEmployee } from '../attendance/employmentState.js'
import { AuthenticationError } from '../services/auth.service.js'
import { auditService as defaultAuditService } from '../services/audit.service.js'
import { authorizationService as defaultAuthorization } from '../services/authorization.service.js'
import { validatePayload } from '../validation/common.js'
import { deriveUsername } from './adminBootstrap.service.js'

/**
 * Employee account provisioning (ESS-00).
 *
 * Creates an authentication account for an employee who already has an `hr_employee` record, and
 * links the two through `hr_employee.user_id`. It is a command-line boundary: there is no HTTP
 * route, no self-registration and no invitation link, so an employee cannot create or link an
 * account for themselves.
 *
 * ### Authority
 *
 * The actor must be a live, active `auth_user` who holds `employee.create` at a scope that
 * contains the target employee (`canAccessEmployee`). That is the two administrator roles,
 * `SYSTEM_ADMIN` and `HR_ADMIN`, exactly as employee creation is authorised. No new permission
 * code is introduced: the approved catalogue stays at 44 codes and five system roles, following
 * the precedent set when the holiday routes reused `shift.*` rather than widening the catalogue.
 *
 * ### What the account is
 *
 * `account_type = EMPLOYEE`, `is_active = true`, `must_change_password = true` and
 * `password_changed_at = null`, so the A2 guard answers `403` on every route except the password
 * change until the employee has chosen their own password. **No role is assigned.** There is no
 * `EMPLOYEE` system role and this service does not create one: self-service authority is
 * ownership of the employee record, not a grant.
 *
 * ### Credentials
 *
 * The initial password is chosen by the administrator, hashed with the A2 Argon2id helper before
 * any write, and never returned, logged, audited or printed — the same contract as
 * `resetPasswordByAdministrator`. The plaintext exists only in the caller's memory.
 *
 * ### Concurrency
 *
 * Two administrators can run the command for the same employee at the same time. The guard is a
 * compare-and-set on the link (`UPDATE hr_employee SET user_id = ... WHERE id = ... AND user_id IS
 * NULL`) inside the transaction, preceded by a `FOR UPDATE` lock on the employee row. A loser
 * matches zero rows, throws, and its newly created account is rolled back with the transaction.
 * The partial unique index `uq_hr_employee_user_id_live` is the second line of defence. **None of
 * this has been executed against PostgreSQL**: the row lock, the conditional update and the index
 * are unverified until a database is available.
 */

/** The administrative permission that authorises provisioning. */
export const PROVISIONING_PERMISSION = 'employee.create'

/** The only account type this service writes. */
export const PROVISIONED_ACCOUNT_TYPE = 'EMPLOYEE'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const EMAIL_MAX = 160
const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,64}$/

const AUDIT_ACCOUNT_MODULE = 'AUTH'
const AUDIT_ACCOUNT_ENTITY = 'auth_user'
const AUDIT_LINK_MODULE = 'HR'
const AUDIT_LINK_ENTITY = 'hr_employee'

const ACCOUNT_SELECT = Object.freeze({
  id: true,
  email: true,
  username: true,
  mustChangePassword: true,
})

/**
 * Input rules for one provisioning run.
 *
 * `validatePayload` rejects unknown fields, so a caller cannot smuggle an `actorUserId`,
 * an `accountType` or a role into the write. `email` and `username` are optional: when they are
 * absent the employee's `work_email` and a username derived from it are used.
 */
export const PROVISIONING_RULES = Object.freeze({
  employeeId: { type: 'uuid', required: true },
  email: { type: 'string', max: EMAIL_MAX, nullable: true },
  username: { type: 'string', max: 64, nullable: true },
  password: { type: 'string', required: true, max: PASSWORD_MAX_LENGTH, trim: false },
})

function normaliseEmail(value, field) {
  const email = String(value).trim().toLowerCase()

  if (email.length > EMAIL_MAX) {
    throw new ValidationError('Validation failed', [
      { field, message: `must be at most ${EMAIL_MAX} characters` },
    ])
  }
  if (EMAIL_PATTERN.test(email) !== true) {
    throw new ValidationError('Validation failed', [{ field, message: 'must be an email address' }])
  }

  return email
}

/**
 * Validate the provisioning input without a database.
 *
 * Kept separate so the CLI can report problems before it connects, and so the rules can be tested
 * on their own. The password policy is the A2 policy (D-19: 15–128 characters, no composition
 * rules); it is enforced here, before the hash is computed.
 *
 * @param {{ employeeId?: string, email?: string|null, username?: string|null, password?: string }} payload
 * @returns {{ employeeId: string, email: string|null, username: string|null, password: string }}
 * @throws {ValidationError}
 */
export function validateProvisioningInput(payload = {}) {
  const values = validatePayload(payload, PROVISIONING_RULES)
  const problems = []

  const policy = checkPasswordPolicy(values.password)
  if (policy.ok !== true) problems.push({ field: 'password', message: policy.message })

  let email = null
  if (values.email !== null && values.email !== undefined) {
    try {
      email = normaliseEmail(values.email, 'email')
    } catch (error) {
      problems.push(...(error.details ?? []))
    }
  }

  let username = null
  if (values.username !== null && values.username !== undefined) {
    const candidate = String(values.username).trim()
    if (USERNAME_PATTERN.test(candidate) !== true) {
      problems.push({
        field: 'username',
        message: 'must be 3 to 64 characters of letters, digits, dot, dash or underscore',
      })
    } else {
      username = candidate
    }
  }

  if (problems.length > 0) throw new ValidationError('Validation failed', problems)

  return { employeeId: values.employeeId, email, username, password: values.password }
}

/**
 * Eligibility: the same facts and the same rules the attendance path applies (BD-22, A6), with one
 * addition — the employment status row must resolve. Provisioning creates an identity, so an
 * employee whose status cannot be read is refused rather than assumed eligible.
 *
 * @throws {ConflictError}
 */
function assertEligible({ employee, status }, at) {
  if (status === null || status === undefined) {
    throw new ConflictError('The employment status of this employee cannot be resolved')
  }
  if (employee.isActive !== true) {
    throw new ConflictError('An inactive employment record cannot be given an account')
  }
  if (status.isTerminal === true) {
    throw new ConflictError('An employee with a terminal employment status cannot be given an account')
  }
  if (employee.terminationDate instanceof Date && businessToday(at) >= isoDateOf(employee.terminationDate)) {
    throw new ConflictError('An employee on or after their termination date cannot be given an account')
  }
}

/**
 * Resolve the address and username the account will carry.
 *
 * The employee's `work_email` is the default because it is the address the organisation already
 * uses for them. Nothing is derived from the personal address: a corporate login must not depend
 * on data the employee can change elsewhere. It is read with its own query because the eligibility
 * projection deliberately carries only the facts an employment decision needs.
 *
 * @throws {ValidationError}
 */
async function resolveIdentity(client, values, employee) {
  let source = values.email

  if (source === null || source === undefined) {
    const row = await client.employee.findFirst({
      where: { id: employee.id },
      select: { workEmail: true },
    })
    source = row?.workEmail ?? null
  }

  if (source === null || source === undefined || String(source).trim() === '') {
    throw new ValidationError('Validation failed', [
      { field: 'email', message: 'is required: the employee has no work email address' },
    ])
  }

  const email = normaliseEmail(source, 'email')
  const username = values.username ?? deriveUsername(email)

  if (username === null || USERNAME_PATTERN.test(username) !== true) {
    throw new ValidationError('Validation failed', [
      { field: 'username', message: 'could not be derived from the email address; supply one' },
    ])
  }

  return { email, username }
}

/** True when the employee already points at an account. */
function isLinked(employee) {
  return employee.userId !== null && employee.userId !== undefined
}

/** The message a refused identity collision carries. */
function describeIdentityConflict(taken) {
  return taken.linkedEmployee === null
    ? `A user with that ${taken.field} already exists`
    : 'That account is already linked to another employee'
}

export function createEmployeeAccountProvisioningService({
  getDb = getPrismaClient,
  audit = defaultAuditService,
  authorization = defaultAuthorization,
  now = () => new Date(),
} = {}) {
  /**
   * The acting administrator. The id comes from the caller's resolved session (or, for the CLI,
   * from the account the operator named), never from a payload field.
   */
  async function loadActor(client, actorUserId) {
    if (typeof actorUserId !== 'string' || actorUserId === '') {
      throw new AuthenticationError('Authentication required')
    }

    const actor = await client.user.findFirst({
      where: { id: actorUserId, deletedAt: null },
      select: { id: true, isActive: true },
    })

    if (actor === null || actor === undefined || actor.isActive !== true) throw new ForbiddenError()

    return actor
  }

  /**
   * Find an existing account that already owns the address or the username.
   *
   * An account is never taken over: the run is refused instead, exactly as the bootstrap refuses an
   * email that is already in use. A soft-deleted account still blocks, because reusing an address
   * that once belonged to somebody is an identity decision, not a provisioning detail.
   */
  async function findIdentityOwner(client, identity) {
    for (const field of ['email', 'username']) {
      const owner = await client.user.findFirst({ where: { [field]: identity[field] } })
      if (owner === null || owner === undefined) continue

      const linked = await client.employee.findFirst({
        where: { userId: owner.id, deletedAt: null },
        select: { id: true },
      })

      return { field, user: owner, linkedEmployee: linked ?? null }
    }

    return null
  }

  /**
   * A refusal is committed in its own transaction before the error is thrown: the caller's
   * transaction has written nothing yet, and an attempt to provision an identity that already
   * exists is exactly the event an operator needs to see.
   */
  async function auditRefusal(client, { actor, entityType, entityId, reason, field }) {
    await client.$transaction(async (tx) => {
      await audit.record(
        {
          actorType: 'USER',
          actorUserId: actor.id,
          action: 'ESCALATE',
          module: entityType === AUDIT_ACCOUNT_ENTITY ? AUDIT_ACCOUNT_MODULE : AUDIT_LINK_MODULE,
          entityType,
          entityId,
          changedFields: [],
          reason,
          ...(field === undefined ? {} : { afterData: { refusedField: field } }),
        },
        { db: tx },
      )
    })
  }

  /**
   * Provision an authentication account for one employee.
   *
   * @param {{
   *   actorUserId: string,
   *   employeeId: string,
   *   email?: string|null,
   *   username?: string|null,
   *   password: string,
   *   ipAddress?: string|null,
   *   userAgent?: string|null,
   * }} input
   * @returns {Promise<{
   *   userId: string, employeeId: string, employeeNumber: string,
   *   email: string, username: string, mustChangePassword: true,
   * }>}
   * @throws {ValidationError} malformed input, or a password outside the policy
   * @throws {AuthenticationError} no actor
   * @throws {ForbiddenError} the actor is not an active account, holds no `employee.create`, or
   *   holds it only outside the employee's scope
   * @throws {NotFoundError} the employee does not exist or is soft-deleted
   * @throws {ConflictError} the employee is ineligible, already linked, or the identity is taken
   */
  async function provisionEmployeeAccount({
    actorUserId,
    employeeId,
    email = null,
    username = null,
    password,
    ipAddress = null,
    userAgent = null,
  } = {}) {
    const values = validateProvisioningInput({ employeeId, email, username, password })
    const client = getDb()

    // Authority first: a caller with no grant learns nothing about the employee, not even whether
    // the identifier exists.
    const actor = await loadActor(client, actorUserId)
    const granted = await authorization.hasPermission(actor.id, PROVISIONING_PERMISSION, { db: client })
    if (granted !== true) throw new ForbiddenError()

    const { employee, status } = await loadEmploymentState(client, values.employeeId)

    // The row is loaded before the scope decision because a grant is scoped by the record's branch
    // and department; a grant that does not reach the record is refused before its state is
    // reported.
    const allowed = await canAccessEmployee(authorization, {
      userId: actor.id,
      permission: PROVISIONING_PERMISSION,
      employee,
      db: client,
    })
    if (allowed !== true) throw new ForbiddenError()

    assertEligible({ employee, status }, now())

    if (isLinked(employee)) {
      await auditRefusal(client, {
        actor,
        entityType: AUDIT_LINK_ENTITY,
        entityId: employee.id,
        reason: 'Refused: the employee already has an authentication account',
      })
      throw new ConflictError('This employee already has an authentication account')
    }

    const identity = await resolveIdentity(client, values, employee)

    const taken = await findIdentityOwner(client, identity)
    if (taken !== null) {
      await auditRefusal(client, {
        actor,
        entityType: AUDIT_ACCOUNT_ENTITY,
        entityId: taken.user.id,
        field: taken.field,
        reason:
          taken.linkedEmployee === null
            ? `Refused: an account already uses that ${taken.field}`
            : `Refused: that account is already linked to another employee`,
      })

      throw new ConflictError(describeIdentityConflict(taken))
    }

    // Hashing is deliberately outside the transaction: Argon2 takes tens of milliseconds and there
    // is no reason to hold the employee row lock for it.
    const passwordHash = await hashPassword(values.password)

    return client.$transaction(async (tx) => {
      const locked = await lockEmployee(tx, employee.id)
      if (locked !== true) throw new NotFoundError('Employee not found')

      // Re-read under the lock: the preflight above ran outside the transaction.
      const current = await loadEmploymentState(tx, employee.id)
      assertEligible(current, now())

      if (isLinked(current.employee)) {
        throw new ConflictError('This employee already has an authentication account')
      }

      const raced = await findIdentityOwner(tx, identity)
      if (raced !== null) throw new ConflictError(describeIdentityConflict(raced))

      const user = await tx.user.create({
        data: {
          email: identity.email,
          username: identity.username,
          passwordHash,
          accountType: PROVISIONED_ACCOUNT_TYPE,
          isActive: true,
          isLocked: false,
          mustChangePassword: true,
        },
        select: ACCOUNT_SELECT,
      })

      // Compare-and-set: only a row that is still unlinked and still live can be claimed.
      const linked = await tx.employee.updateMany({
        where: { id: employee.id, userId: null, deletedAt: null },
        data: { userId: user.id },
      })

      if (linked?.count !== 1) {
        throw new ConflictError('The employee was linked to another account while this run was in progress; retry')
      }

      const confirmed = await tx.employee.findFirst({
        where: { id: employee.id },
        select: { userId: true },
      })

      if (confirmed?.userId !== user.id) {
        throw new ConflictError('The employee link could not be confirmed; retry')
      }

      await audit.record(
        {
          actorType: 'USER',
          actorUserId: actor.id,
          action: 'CREATE',
          module: AUDIT_ACCOUNT_MODULE,
          entityType: AUDIT_ACCOUNT_ENTITY,
          entityId: user.id,
          afterData: {
            accountType: PROVISIONED_ACCOUNT_TYPE,
            isActive: true,
            mustChangePassword: true,
            employeeId: employee.id,
          },
          changedFields: ['email', 'username', 'accountType', 'mustChangePassword', 'employeeId'],
          reason: 'Employee authentication account provisioned by an administrator',
          ipAddress,
          userAgent,
        },
        { db: tx },
      )

      await audit.record(
        {
          actorType: 'USER',
          actorUserId: actor.id,
          action: 'UPDATE',
          module: AUDIT_LINK_MODULE,
          entityType: AUDIT_LINK_ENTITY,
          entityId: employee.id,
          beforeData: { userId: null },
          afterData: { userId: user.id },
          changedFields: ['userId'],
          reason: 'Employee record linked to its new authentication account',
          ipAddress,
          userAgent,
        },
        { db: tx },
      )

      return {
        userId: user.id,
        employeeId: employee.id,
        employeeNumber: employee.employeeNumber,
        email: user.email,
        username: user.username,
        mustChangePassword: true,
      }
    })
  }

  return { provisionEmployeeAccount }
}

export const employeeAccountProvisioningService = createEmployeeAccountProvisioningService()

export default employeeAccountProvisioningService
