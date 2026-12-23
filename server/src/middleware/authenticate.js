import {
  AuthenticationError,
  PasswordChangeRequiredError,
  authService as defaultAuthService,
} from '../services/auth.service.js'
import { readSessionCookie } from '../utils/cookies.js'

/**
 * Session authentication middleware.
 *
 * Reads the session cookie, resolves it to a live session and a usable account, and attaches
 * `req.auth = { user, session, token }`. Everything it needs comes from the server: the cookie
 * carries an opaque identifier and nothing else, and no header or body field can name a user.
 *
 * Every rejection is the same `401`, whether the cookie is missing, the session expired, the
 * account was disabled or the password hash changed: an unauthenticated caller learns nothing.
 */
export function createAuthenticate({ auth = defaultAuthService } = {}) {
  return async function authenticate(req, res, next) {
    try {
      const token = readSessionCookie(req)

      if (token === null) {
        next(new AuthenticationError('Authentication required'))
        return
      }

      const resolved = await auth.resolveSession(token)

      if (resolved === null) {
        next(new AuthenticationError('Authentication required'))
        return
      }

      req.auth = { user: resolved.user, session: resolved.session, token }
      next()
    } catch (error) {
      next(error)
    }
  }
}

export const authenticate = createAuthenticate()

/**
 * Resolve a session when one is present, and continue regardless.
 *
 * Used by `POST /auth/logout`, which must clear a cookie that has already expired: refusing the
 * request would leave the stale cookie in the browser and the client unable to finish signing out.
 * It attaches nothing when the session cannot be resolved, so a caller cannot use it to probe.
 */
export function createOptionalAuthenticate({ auth = defaultAuthService } = {}) {
  return async function optionalAuthenticate(req, res, next) {
    try {
      const token = readSessionCookie(req)
      if (token === null) {
        next()
        return
      }

      const resolved = await auth.resolveSession(token)
      if (resolved !== null) req.auth = { user: resolved.user, session: resolved.session, token }

      next()
    } catch (error) {
      next(error)
    }
  }
}

export const optionalAuthenticate = createOptionalAuthenticate()

/**
 * Block every authenticated business endpoint while `must_change_password` is set.
 *
 * Enforcement is server-side on purpose: a client that ignores the flag is refused here, so the
 * mandatory password-change screen cannot be bypassed by calling the API directly or by typing a
 * dashboard URL (D-19). Only the session routes — login, logout, logout-all, change-password and
 * `/me` — are mounted without this middleware: the client needs `/me` to learn that a change is
 * required, and `/me` exposes nothing but the caller's own identity.
 */
export function requirePasswordChangeSatisfied(req, res, next) {
  if (req.auth?.user?.mustChangePassword === true) {
    next(new PasswordChangeRequiredError())
    return
  }

  next()
}
