import { env } from '../config/env.js'
import { authService } from '../services/auth.service.js'
import { capabilityService as defaultCapabilityService } from '../services/capability.service.js'
import { SESSION_ABSOLUTE_TTL_MS } from '../services/session.service.js'
import {
  clearSessionCookie,
  setSessionCookie,
  sessionCookieOptions,
} from '../utils/cookies.js'
import { handle } from './handle.js'

/**
 * Authentication controller.
 *
 * The session identifier is written to an `HttpOnly` cookie and appears in no response body. The
 * cookie flags come from configuration once, at construction, so no request can weaken them.
 *
 * `login` and `me` return the same session payload, and both add `capabilities` to it (D1): the
 * caller's effective permissions, the scope of each, and the roles that produced them. Two rules
 * make that safe:
 *
 * - the capability service resolves through the authorization service, so the payload states
 *   exactly what the server would enforce and nothing more;
 * - a failure to describe authority never fails authentication. The payload then carries
 *   `capabilities: null`, which the client reads as "unknown" and treats as "grant nothing", so a
 *   database problem degrades the interface instead of locking the user out or inventing rights.
 */
export function createAuthController({
  service = authService,
  capabilities = defaultCapabilityService,
  cookieOptions = sessionCookieOptions({
    secure: env.isProduction,
    maxAge: SESSION_ABSOLUTE_TTL_MS,
  }),
  logger = console,
} = {}) {
  function requestContext(req) {
    return {
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
    }
  }

  /** The session payload with its capabilities, or with an explicit `null` when they cannot be read. */
  async function describeSession(user) {
    try {
      return { ...user, capabilities: await capabilities.describeFor(user.id) }
    } catch (error) {
      logger.warn(`Capability resolution failed for the session payload: ${error?.message ?? error}`)
      return { ...user, capabilities: null }
    }
  }

  return {
    login: handle(async (req, res) => {
      const result = await service.login({
        email: req.body?.email,
        password: req.body?.password,
        ...requestContext(req),
      })

      setSessionCookie(res, result.token, cookieOptions)
      res.status(200).json({
        success: true,
        data: { user: await describeSession(result.user), expiresAt: result.expiresAt },
      })
    }),

    logout: handle(async (req, res) => {
      // The route resolves a session when one exists and does not require one, so signing out with
      // an expired or already-revoked cookie still clears the cookie instead of failing.
      if (req.auth) {
        await service.logout({
          sessionId: req.auth.session.id,
          userId: req.auth.user.id,
          ...requestContext(req),
        })
      }

      clearSessionCookie(res, cookieOptions)
      res.status(200).json({ success: true, data: { loggedOut: true } })
    }),

    logoutAll: handle(async (req, res) => {
      const result = await service.logoutAll({
        userId: req.auth.user.id,
        ...requestContext(req),
      })

      clearSessionCookie(res, cookieOptions)
      res.status(200).json({ success: true, data: { loggedOut: true, revoked: result.revoked } })
    }),

    /**
     * The caller's own identity and effective authority — and nothing else: no employee record, no
     * hash, no token, no session id.
     *
     * `capabilities` (D1) lists the permissions the server would honour for this account, the scope
     * of each, and the roles behind them; `conflicts` names any permission denied because two roles
     * grant it at the same priority. `authenticated` and `mustChangePassword` let the client choose
     * between the application, the sign-in screen and the mandatory password-change screen.
     *
     * Authorization stays on the server. This response describes authority; it never grants it, and
     * a client that forges one still meets the guard on every route.
     */
    me: handle(async (req, res) => {
      const user = await describeSession(req.auth.user)
      res.status(200).json({ success: true, data: { authenticated: true, ...user } })
    }),

    changePassword: handle(async (req, res) => {
      const result = await service.changePassword({
        userId: req.auth.user.id,
        currentPassword: req.body?.currentPassword,
        newPassword: req.body?.newPassword,
        ...requestContext(req),
      })

      // Every session is revoked, including this one, so the cookie is no longer useful.
      clearSessionCookie(res, cookieOptions)
      res.status(200).json({ success: true, data: result })
    }),
  }
}

export const authController = createAuthController()

export default authController
