import AppError, { NotFoundError, ValidationError } from '../utils/AppError.js'
import { hashPassword, verifyAgainstTimingHash, verifyPassword } from '../utils/password.js'
import { getPrismaClient } from '../utils/prisma.js'
import { validateAdminReset, validateChangePassword, validateLogin } from '../validation/auth.validation.js'
import { auditService as defaultAuditService } from './audit.service.js'
import {
  SESSION_REVOKE_REASON,
  createSessionService,
  sessionService as defaultSessionService,
} from './session.service.js'

/**
 * Authentication service (Milestone A2).
 *
 * Scope is authentication only. Nothing here resolves a permission, a role or a scope: a
 * successful login proves identity and nothing else. Every business endpoint stays unguarded by
 * authorization until the RBAC milestone.
 *
 * Trust boundaries:
 *
 * - The actor of an audited action is always taken from server state — the session row for a
 *   login, `req.auth.user.id` for an authenticated call. No actor id is ever read from a request
 *   body.
 * - A failed login is audited as a `SYSTEM` actor with no user principal, because no user
 *   authenticated. The affected account is the audited *entity*, not the actor.
 * - An AI actor can never authenticate: `login` only accepts an email and a password, and every
 *   principal it returns comes from `auth_user`.
 */

/** Failed attempts that lock an account, and how long the lock lasts (D-19 amendment). */
export const MAX_FAILED_LOGIN_ATTEMPTS = 10
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000

/** One message for every credential failure, so the response never reveals which part failed. */
const INVALID_CREDENTIALS_MESSAGE = 'Invalid email or password'

/** Columns that may be returned to a client. `passwordHash` is deliberately absent. */
const AUTHENTICATED_USER_SELECT = {
  id: true,
  email: true,
  username: true,
  accountType: true,
  isActive: true,
  isLocked: true,
  lockedUntil: true,
  mustChangePassword: true,
  passwordChangedAt: true,
  lastLoginAt: true,
  deletedAt: true,
}

const LOGIN_USER_SELECT = {
  ...AUTHENTICATED_USER_SELECT,
  passwordHash: true,
  failedLoginCount: true,
}

/** Credential failures answer 401 with one message. */
export class AuthenticationError extends AppError {
  constructor(message = INVALID_CREDENTIALS_MESSAGE) {
    super(message, 401, { code: 'UNAUTHENTICATED' })
    this.name = 'AuthenticationError'
  }
}

/** An authenticated user whose password is flagged must change it before anything else. */
export class PasswordChangeRequiredError extends AppError {
  constructor() {
    super('Password change required before continuing', 403, { code: 'PASSWORD_CHANGE_REQUIRED' })
    this.name = 'PasswordChangeRequiredError'
  }
}

function asDate(value) {
  return value instanceof Date ? value : new Date(value)
}

/** True while an account lock is in force. A lock without an end date never expires by itself. */
export function isLockActive(user, at) {
  if (user?.isLocked !== true) return false
  if (user.lockedUntil === null || user.lockedUntil === undefined) return true
  return asDate(user.lockedUntil).getTime() > at.getTime()
}

/** True when a previous lock has elapsed, so the failed-attempt counter starts again at zero. */
function hasLockElapsed(user, at) {
  if (user?.lockedUntil === null || user?.lockedUntil === undefined) return false
  return asDate(user.lockedUntil).getTime() <= at.getTime()
}

function toAuthUser(row) {
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    accountType: row.accountType,
    mustChangePassword: row.mustChangePassword === true,
    lastLoginAt: row.lastLoginAt ?? null,
  }
}

export function createAuthService({
  getDb = getPrismaClient,
  sessions = null,
  audit = defaultAuditService,
  now = () => new Date(),
} = {}) {
  const sessionStore = sessions ?? createSessionService({ getDb, now })

  function auditEvent(event, tx) {
    return audit.record(event, { db: tx })
  }

  async function recordLoginAttempt(tx, { userId, email, success, failureReason, ipAddress, userAgent, at }) {
    await tx.authLoginHistory.create({
      data: {
        userId,
        emailAttempted: email,
        success,
        failureReason,
        ipAddress,
        userAgent,
        occurredAt: at,
      },
    })
  }

  /**
   * Commit the failure bookkeeping, then fail the login.
   *
   * The writes must survive the thrown error, so they are committed by their own transaction
   * before the error leaves this function. An audit failure inside that transaction aborts it and
   * surfaces as the audit error, never as a quiet success.
   */
  async function failLogin(client, { user, email, ipAddress, userAgent, at, failureReason, reason, lock = false }) {
    await client.$transaction(async (tx) => {
      if (user === null) {
        await recordLoginAttempt(tx, {
          userId: null,
          email,
          success: false,
          failureReason,
          ipAddress,
          userAgent,
          at,
        })
        // No audit row: `core_audit_log.entity_id` is NOT NULL, and an unknown email has no
        // entity to point at. `auth_login_history` is the record for that case (BR-11).
        return
      }

      const data = {}
      if (lock) {
        data.failedLoginCount = MAX_FAILED_LOGIN_ATTEMPTS
        data.isLocked = true
        data.lockedUntil = new Date(at.getTime() + LOCKOUT_DURATION_MS)
      } else if (failureReason === 'INVALID_CREDENTIALS') {
        const base = hasLockElapsed(user, at) ? 0 : (user.failedLoginCount ?? 0)
        data.failedLoginCount = Math.min(base + 1, MAX_FAILED_LOGIN_ATTEMPTS)
        if (data.failedLoginCount >= MAX_FAILED_LOGIN_ATTEMPTS) {
          data.isLocked = true
          data.lockedUntil = new Date(at.getTime() + LOCKOUT_DURATION_MS)
          lock = true
        }
      }

      if (Object.keys(data).length > 0) {
        await tx.user.update({ where: { id: user.id }, data, select: { id: true } })
      }

      await recordLoginAttempt(tx, {
        userId: user.id,
        email,
        success: false,
        failureReason,
        ipAddress,
        userAgent,
        at,
      })

      await auditEvent(
        {
          actorType: 'SYSTEM',
          action: 'LOGIN',
          module: 'AUTH',
          entityType: 'auth_user',
          entityId: user.id,
          ipAddress,
          userAgent,
          reason: reason.slice(0, 500),
        },
        tx,
      )

      if (lock) {
        await auditEvent(
          {
            actorType: 'SYSTEM',
            action: 'UPDATE',
            module: 'AUTH',
            entityType: 'auth_user',
            entityId: user.id,
            changedFields: ['isLocked', 'lockedUntil', 'failedLoginCount'],
            ipAddress,
            userAgent,
            reason: `Account locked for ${LOCKOUT_DURATION_MS / 60000} minutes after ${MAX_FAILED_LOGIN_ATTEMPTS} consecutive failed login attempts`,
          },
          tx,
        )
      }
    })

    throw new AuthenticationError()
  }

  /**
   * Authenticate an email and password and open a session.
   *
   * Every failure — unknown email, wrong password, inactive account, deleted account, locked
   * account, prohibited service account — answers the same 401 with the same message. The reason
   * is recorded in `auth_login_history` and, where an account exists, in `core_audit_log`.
   *
   * @returns {Promise<{ token: string, expiresAt: Date, user: object }>}
   * @throws {AuthenticationError} on any credential failure
   * @throws {import('../utils/AppError.js').ValidationError} on a malformed request body
   */
  async function login({ email, password, ipAddress = null, userAgent = null } = {}) {
    const input = validateLogin({ email, password })
    const client = getDb()
    const at = now()

    // `auth_user.email` is matched exactly, so it is stored lowercase. Any future account-creation
    // path must normalise before writing.
    //
    // `findFirst`, not `findUnique`: email uniqueness is the partial index `uq_auth_user_email_live`
    // (`WHERE deleted_at IS NULL`), which Prisma does not model, so `findUnique({ where: { email } })`
    // is rejected by a real client before the query runs.
    const user = await client.user.findFirst({
      where: { email: input.email },
      select: LOGIN_USER_SELECT,
    })

    if (user === null || user === undefined) {
      // Spend the same work as a real verification so timing does not reveal that the email
      // is unknown.
      await verifyAgainstTimingHash(input.password)
      await failLogin(client, {
        user: null,
        email: input.email,
        ipAddress,
        userAgent,
        at,
        failureReason: 'INVALID_CREDENTIALS',
        reason: 'Login attempt for an email address with no account',
      })
    }

    // The password is verified before the lock is reported so a locked account costs the same
    // wall-clock time as a normal attempt; otherwise lock state would leak through timing.
    const passwordMatches = await verifyPassword(user.passwordHash, input.password)

    if (isLockActive(user, at)) {
      await failLogin(client, {
        user,
        email: input.email,
        ipAddress,
        userAgent,
        at,
        failureReason: 'LOCKED',
        reason: 'Login attempt while the account was locked',
      })
    }

    if (!passwordMatches) {
      await failLogin(client, {
        user,
        email: input.email,
        ipAddress,
        userAgent,
        at,
        failureReason: 'INVALID_CREDENTIALS',
        reason: 'Login attempt with an incorrect password',
      })
    }

    if (user.deletedAt !== null && user.deletedAt !== undefined) {
      await failLogin(client, {
        user,
        email: input.email,
        ipAddress,
        userAgent,
        at,
        failureReason: 'INACTIVE',
        reason: 'Login attempt for a deleted account',
      })
    }

    if (user.isActive !== true) {
      await failLogin(client, {
        user,
        email: input.email,
        ipAddress,
        userAgent,
        at,
        failureReason: 'INACTIVE',
        reason: 'Login attempt for an inactive account',
      })
    }

    if (user.accountType === 'SERVICE_ACCOUNT') {
      await failLogin(client, {
        user,
        email: input.email,
        ipAddress,
        userAgent,
        at,
        failureReason: 'INACTIVE',
        reason: 'Interactive login refused for a service account',
      })
    }

    return client.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, isLocked: false, lockedUntil: null, lastLoginAt: at },
        select: AUTHENTICATED_USER_SELECT,
      })

      const issued = await sessionStore.issue({ userId: user.id, ipAddress, userAgent }, { db: tx })

      await recordLoginAttempt(tx, {
        userId: user.id,
        email: input.email,
        success: true,
        failureReason: null,
        ipAddress,
        userAgent,
        at,
      })

      await auditEvent(
        {
          actorType: 'USER',
          actorUserId: user.id,
          action: 'LOGIN',
          module: 'AUTH',
          entityType: 'auth_user',
          entityId: user.id,
          ipAddress,
          userAgent,
          reason: 'Successful login',
        },
        tx,
      )

      return { token: issued.token, expiresAt: issued.session.expiresAt, user: toAuthUser(updated) }
    })
  }

  /**
   * Resolve a raw session identifier into an authenticated principal.
   *
   * Returns `null` when the session is unknown, revoked or expired, or when the account has since
   * been disabled, deleted or locked. A session belonging to an account that is no longer usable is
   * revoked on the way out.
   *
   * @returns {Promise<{ user: object, session: object }|null>}
   */
  async function resolveSession(token, { db } = {}) {
    const client = db ?? getDb()
    const resolved = await sessionStore.authenticate(token, { db: client })
    if (resolved === null) return null

    const user = await client.user.findUnique({
      where: { id: resolved.userId },
      select: AUTHENTICATED_USER_SELECT,
    })

    if (user === null || user === undefined) return null

    const at = now()

    if (user.deletedAt !== null && user.deletedAt !== undefined) {
      await sessionStore.revokeById(resolved.session.id, SESSION_REVOKE_REASON.ACCOUNT_DISABLED, {
        db: client,
      })
      return null
    }

    if (user.isActive !== true) {
      await sessionStore.revokeById(resolved.session.id, SESSION_REVOKE_REASON.ACCOUNT_DISABLED, {
        db: client,
      })
      return null
    }

    if (isLockActive(user, at)) {
      await sessionStore.revokeById(resolved.session.id, SESSION_REVOKE_REASON.ACCOUNT_LOCKED, {
        db: client,
      })
      return null
    }

    return { user: toAuthUser(user), session: resolved.session }
  }

  /** Revoke the session that made the request. */
  async function logout({ sessionId, userId, ipAddress = null, userAgent = null } = {}) {
    const client = getDb()

    return client.$transaction(async (tx) => {
      await sessionStore.revokeById(sessionId, SESSION_REVOKE_REASON.LOGOUT, { db: tx })

      await auditEvent(
        {
          actorType: 'USER',
          actorUserId: userId,
          action: 'LOGOUT',
          module: 'AUTH',
          entityType: 'auth_session',
          entityId: sessionId,
          ipAddress,
          userAgent,
          reason: 'Logout',
        },
        tx,
      )

      return { revoked: 1 }
    })
  }

  /** Revoke every live session for the authenticated user. */
  async function logoutAll({ userId, ipAddress = null, userAgent = null } = {}) {
    const client = getDb()

    return client.$transaction(async (tx) => {
      const revoked = await sessionStore.revokeAllForUser(userId, SESSION_REVOKE_REASON.LOGOUT_ALL, {
        db: tx,
      })

      await auditEvent(
        {
          actorType: 'USER',
          actorUserId: userId,
          action: 'LOGOUT',
          module: 'AUTH',
          entityType: 'auth_user',
          entityId: userId,
          ipAddress,
          userAgent,
          reason: `Logout from all sessions (${revoked} revoked)`,
        },
        tx,
      )

      return { revoked }
    })
  }

  /**
   * Change the authenticated user's password.
   *
   * The current password is required. On success every existing session is revoked, including the
   * one that made the request, so the caller must log in again (D-19).
   *
   * @returns {Promise<{ sessionsRevoked: number }>}
   * @throws {AuthenticationError} when the account is no longer usable
   * @throws {import('../utils/AppError.js').ValidationError} on a wrong current password or a
   *   password that fails the policy
   */
  async function changePassword({
    userId,
    currentPassword,
    newPassword,
    ipAddress = null,
    userAgent = null,
  } = {}) {
    const input = validateChangePassword({ currentPassword, newPassword })
    const client = getDb()

    const user = await client.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true, isActive: true, deletedAt: true },
    })

    if (user === null || user === undefined || user.isActive !== true) {
      throw new AuthenticationError('Authentication required')
    }
    if (user.deletedAt !== null && user.deletedAt !== undefined) {
      throw new AuthenticationError('Authentication required')
    }

    const matches = await verifyPassword(user.passwordHash, input.currentPassword)
    if (!matches) {
      throw new ValidationError('Current password is incorrect', [
        { field: 'currentPassword', message: 'is incorrect' },
      ])
    }

    // A "new" password that is the current one would satisfy the A2 policy while leaving the
    // account exactly as the administrator handed it over, which defeats the forced change.
    if (await verifyPassword(user.passwordHash, input.newPassword)) {
      throw new ValidationError('Validation failed', [
        { field: 'newPassword', message: 'must be different from the current password' },
      ])
    }

    const passwordHash = await hashPassword(input.newPassword)
    const at = now()

    return client.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash,
          passwordChangedAt: at,
          mustChangePassword: false,
          failedLoginCount: 0,
          isLocked: false,
          lockedUntil: null,
        },
        select: { id: true },
      })

      const sessionsRevoked = await sessionStore.revokeAllForUser(
        userId,
        SESSION_REVOKE_REASON.PASSWORD_CHANGE,
        { db: tx },
      )

      await auditEvent(
        {
          actorType: 'USER',
          actorUserId: userId,
          action: 'UPDATE',
          module: 'AUTH',
          entityType: 'auth_user',
          entityId: userId,
          changedFields: ['passwordHash', 'passwordChangedAt', 'mustChangePassword'],
          ipAddress,
          userAgent,
          reason: 'Password changed by the account owner',
        },
        tx,
      )

      return { sessionsRevoked }
    })
  }

  /**
   * Administrator-controlled password reset (D-19).
   *
   * Sets a new password, forces a change at next login and revokes every session. This is the
   * service boundary only: there is **no HTTP route** for it, because the project has no
   * administrator authorization yet and a route without one would let any authenticated caller
   * reset any account. The RBAC milestone must authorize `AUTH:user:reset-password` before a route
   * is added; the caller must also pass the administrator's own id, which must come from
   * `req.auth.user.id`, never from a body field.
   *
   * @param {{ actorUserId: string, targetUserId: string, newPassword: string,
   *   ipAddress?: string|null, userAgent?: string|null }} params
   * @returns {Promise<{ userId: string, sessionsRevoked: number }>}
   * @throws {NotFoundError} when the target account does not exist or is deleted
   */
  async function resetPasswordByAdministrator({
    actorUserId,
    targetUserId,
    newPassword,
    ipAddress = null,
    userAgent = null,
  } = {}) {
    const input = validateAdminReset({ userId: targetUserId, newPassword })

    if (typeof actorUserId !== 'string' || actorUserId === '') {
      throw new AuthenticationError('Authentication required')
    }

    const client = getDb()
    const target = await client.user.findUnique({
      where: { id: input.userId },
      select: { id: true, isActive: true, deletedAt: true },
    })

    if (target === null || target === undefined) throw new NotFoundError('User not found')
    if (target.deletedAt !== null && target.deletedAt !== undefined) {
      throw new NotFoundError('User not found')
    }

    const passwordHash = await hashPassword(input.newPassword)
    const at = now()

    return client.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: target.id },
        data: {
          passwordHash,
          passwordChangedAt: at,
          mustChangePassword: true,
          failedLoginCount: 0,
          isLocked: false,
          lockedUntil: null,
        },
        select: { id: true },
      })

      const sessionsRevoked = await sessionStore.revokeAllForUser(
        target.id,
        SESSION_REVOKE_REASON.ADMIN_RESET,
        { db: tx },
      )

      await auditEvent(
        {
          actorType: 'USER',
          actorUserId,
          action: 'UPDATE',
          module: 'AUTH',
          entityType: 'auth_user',
          entityId: target.id,
          changedFields: ['passwordHash', 'passwordChangedAt', 'mustChangePassword'],
          ipAddress,
          userAgent,
          reason: 'Password reset by an administrator; every session was revoked',
        },
        tx,
      )

      return { userId: target.id, sessionsRevoked }
    })
  }

  return { login, logout, logoutAll, changePassword, resetPasswordByAdministrator, resolveSession }
}

export const authService = createAuthService()

export default authService
