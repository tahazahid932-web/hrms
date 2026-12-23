import { Router } from 'express'
import { env } from '../config/env.js'
import { createAuthController } from '../controllers/auth.controller.js'
import {
  authenticate as defaultAuthenticate,
  optionalAuthenticate as defaultOptionalAuthenticate,
} from '../middleware/authenticate.js'
import { createFailureRateLimiter } from '../middleware/loginRateLimit.js'

/**
 * `/api/v1/auth` — authentication only.
 *
 * | Route | Guard | Notes |
 * | --- | --- | --- |
 * | `POST /login` | failed-login rate limit | opens a session; the client address is throttled after repeated `401`s |
 * | `POST /logout` | optional session | idempotent: clears the cookie even when the session is gone |
 * | `POST /logout-all` | session | allowed while `must_change_password` is set |
 * | `POST /change-password` | session | allowed while `must_change_password` is set |
 * | `GET /me` | session | identity plus the effective `capabilities` (D1) and `mustChangePassword` |
 *
 * `/me` is deliberately not behind the password-change guard: it returns the caller's own identity
 * and authority, and the client cannot decide between "sign in" and "change your password" without
 * it. The capability payload describes what the account holds; it grants nothing, and the server's
 * guards remain the only thing that decides a request.
 * Every business route is behind that guard (see `app.js`).
 *
 * There is deliberately no administrator reset route: the project has no administrator
 * authorization yet, so the operation exists only as a service boundary
 * (`authService.resetPasswordByAdministrator`).
 */
export function createAuthRoutes({
  service,
  authenticate = defaultAuthenticate,
  optionalAuthenticate = defaultOptionalAuthenticate,
  // The capability service is passed rather than built here, so an app instance resolves
  // permissions through the same authorization service its guards use.
  capabilities = undefined,
  controller = createAuthController(capabilities === undefined ? { service } : { service, capabilities }),
  // Built per router, so every app instance owns its counters: a test that signs in badly a dozen
  // times cannot throttle the next test, and a restart forgets every count.
  loginRateLimiter = createFailureRateLimiter({
    max: env.rateLimit.loginMax,
    windowMs: env.rateLimit.loginWindowMs,
  }),
} = {}) {
  const router = Router()

  router.post('/login', loginRateLimiter, controller.login)
  router.post('/logout', optionalAuthenticate, controller.logout)
  router.post('/logout-all', authenticate, controller.logoutAll)
  router.post('/change-password', authenticate, controller.changePassword)
  router.get('/me', authenticate, controller.me)

  return router
}

export default createAuthRoutes()
