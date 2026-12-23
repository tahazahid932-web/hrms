import { createHash, randomBytes } from 'node:crypto'
import { getPrismaClient } from '../utils/prisma.js'

/**
 * Server-side session lifecycle (D-19).
 *
 * A session is an opaque 256-bit random identifier. Only its SHA-256 hexadecimal hash is stored,
 * in `auth_session.token_hash`, so a database read cannot yield a usable session. The raw
 * identifier exists only in the response cookie and in the caller's memory.
 *
 * Two windows bound usability, both enforced here because no column or constraint can express
 * them:
 *
 * | Window | Value |
 * | --- | --- |
 * | Absolute lifetime | 12 hours from `issued_at` |
 * | Idle lifetime | 30 minutes from `last_seen_at` |
 *
 * Expiry is a lifecycle event, not a failed login: the row is marked revoked with a reason and is
 * never deleted, so session evidence survives.
 */

export const SESSION_ABSOLUTE_TTL_MS = 12 * 60 * 60 * 1000
export const SESSION_IDLE_TTL_MS = 30 * 60 * 1000

/** Values written to `auth_session.revoke_reason` (VARCHAR(120)). */
export const SESSION_REVOKE_REASON = Object.freeze({
  LOGOUT: 'LOGOUT',
  LOGOUT_ALL: 'LOGOUT_ALL',
  PASSWORD_CHANGE: 'PASSWORD_CHANGE',
  ADMIN_RESET: 'ADMIN_RESET',
  ABSOLUTE_EXPIRY: 'ABSOLUTE_EXPIRY',
  IDLE_EXPIRY: 'IDLE_EXPIRY',
  ACCOUNT_DISABLED: 'ACCOUNT_DISABLED',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
})

const SESSION_SELECT = {
  id: true,
  userId: true,
  issuedAt: true,
  lastSeenAt: true,
  expiresAt: true,
  revokedAt: true,
  revokeReason: true,
}

/** A fresh 256-bit identifier, URL-safe so it is safe inside a cookie value. */
export function generateSessionToken() {
  return randomBytes(32).toString('base64url')
}

/**
 * The stored form of a session identifier: SHA-256, lowercase hexadecimal, 64 characters, which
 * matches `auth_session.token_hash CHAR(64)`.
 *
 * @param {string} token
 * @returns {string}
 */
export function hashSessionToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

function asDate(value) {
  return value instanceof Date ? value : new Date(value)
}

export function createSessionService({
  getDb = getPrismaClient,
  now = () => new Date(),
  generateToken = generateSessionToken,
} = {}) {
  async function revokeRow(client, sessionId, reason, at) {
    await client.authSession.update({
      where: { id: sessionId },
      data: { revokedAt: at, revokeReason: reason },
      select: { id: true },
    })
  }

  /**
   * Issue a session for a user.
   *
   * @returns {Promise<{ token: string, session: object }>} `token` is returned to the caller once
   *   and never stored
   */
  async function issue({ userId, ipAddress = null, userAgent = null }, { db } = {}) {
    const client = db ?? getDb()
    const token = generateToken()
    const issuedAt = now()
    const expiresAt = new Date(issuedAt.getTime() + SESSION_ABSOLUTE_TTL_MS)

    const session = await client.authSession.create({
      data: {
        userId,
        tokenHash: hashSessionToken(token),
        ipAddress,
        userAgent,
        issuedAt,
        lastSeenAt: issuedAt,
        expiresAt,
      },
      select: SESSION_SELECT,
    })

    return { token, session }
  }

  /**
   * Resolve a raw identifier to a live session, sliding its idle window.
   *
   * Returns `null` for an unknown, revoked, absolute-expired or idle-expired session. An expired
   * row is marked revoked on the way out so the reason is recorded once.
   *
   * @returns {Promise<{ session: object, userId: string }|null>}
   */
  async function authenticate(token, { db } = {}) {
    if (typeof token !== 'string' || token === '') return null

    const client = db ?? getDb()
    const session = await client.authSession.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      select: SESSION_SELECT,
    })

    if (session === null || session === undefined) return null
    if (session.revokedAt !== null && session.revokedAt !== undefined) return null

    const at = now()
    const issuedAt = asDate(session.issuedAt)
    const lastSeenAt = asDate(session.lastSeenAt)

    if (at.getTime() >= issuedAt.getTime() + SESSION_ABSOLUTE_TTL_MS) {
      await revokeRow(client, session.id, SESSION_REVOKE_REASON.ABSOLUTE_EXPIRY, at)
      return null
    }

    if (at.getTime() >= lastSeenAt.getTime() + SESSION_IDLE_TTL_MS) {
      await revokeRow(client, session.id, SESSION_REVOKE_REASON.IDLE_EXPIRY, at)
      return null
    }

    const touched = await client.authSession.update({
      where: { id: session.id },
      data: { lastSeenAt: at },
      select: SESSION_SELECT,
    })

    return { session: touched, userId: session.userId }
  }

  /** Revoke one session by identifier. */
  async function revokeById(sessionId, reason, { db } = {}) {
    const client = db ?? getDb()
    await revokeRow(client, sessionId, reason, now())
  }

  /** Revoke one session by raw token. Silently does nothing when the token is unknown. */
  async function revokeByToken(token, reason, { db } = {}) {
    if (typeof token !== 'string' || token === '') return
    const client = db ?? getDb()
    const session = await client.authSession.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      select: { id: true, revokedAt: true },
    })
    if (session === null || session === undefined) return
    if (session.revokedAt !== null && session.revokedAt !== undefined) return
    await revokeRow(client, session.id, reason, now())
  }

  /**
   * Revoke every live session for a user.
   *
   * @returns {Promise<number>} rows revoked
   */
  async function revokeAllForUser(userId, reason, { db } = {}) {
    const client = db ?? getDb()
    const at = now()

    const result = await client.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: at, revokeReason: reason },
    })

    return result?.count ?? 0
  }

  return { issue, authenticate, revokeById, revokeByToken, revokeAllForUser }
}

export const sessionService = createSessionService()

export default sessionService
