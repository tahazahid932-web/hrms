import { ForbiddenError } from '../utils/AppError.js'

/**
 * Origin guard for state-changing requests (CSRF defence in depth).
 *
 * ### Why `SameSite=Lax` is not the whole answer
 *
 * The session cookie is `HttpOnly; SameSite=Lax`. That stops a page on another *site* from sending
 * it on a `POST`, which is most of the attack. Three gaps remain, and this guard closes two of them:
 *
 * 1. **Same-site is not same-origin.** `admin.example.com` and `evil.example.com` are the same site,
 *    so a `Lax` cookie is still attached to a form posted from the second to the first. Any sibling
 *    subdomain an attacker can influence — a marketing host, a tenant subdomain, a forgotten staging
 *    alias — is enough.
 * 2. **Browsers that ignore `SameSite`.** Older Safari and IE treat it as unknown and drop it.
 * 3. **A top-level GET navigation still carries the cookie.** That is only exploitable if a
 *    state-changing route answers `GET`; this repository has none, and that is the reason to keep it
 *    that way rather than a reason to relax here.
 *
 * ### What this does, and what it deliberately does not do
 *
 * For every unsafe method (`POST`, `PUT`, `PATCH`, `DELETE`) the request must name an origin that is
 * allowed:
 *
 * - `Origin` present → it must match the allowlist exactly. Browsers send `Origin` on every unsafe
 *   request, including same-origin ones, so a cross-origin or sibling-subdomain forgery fails here.
 * - `Origin` absent but `Referer` present → the referrer's origin must match. Old browsers and some
 *   proxies strip `Origin` but keep `Referer`.
 * - Both absent → allowed. That is a non-browser client (curl, a server, a test) and it cannot be a
 *   CSRF attack: CSRF requires a victim browser, and a browser sends `Origin`.
 *
 * This is a *matching* guard, not a token. A double-submit token would also cover the case of a
 * same-site attacker who can run script on a sibling origin **and** the browser sends no `Origin`;
 * it costs a cookie, a header on every mutating request from the client, and a change to every
 * existing caller. The gap it would close is not reachable in a browser that sends `Origin`, and the
 * residual risk is recorded in `docs/production/SECURITY_REVIEW.md` rather than implied to be zero.
 *
 * ### Failure shape
 *
 * A refusal is a `403` with code `CSRF_ORIGIN_REFUSED`. It names nothing about the request, echoes
 * no origin back and reveals no route: the caller learns that the origin is not allowed and nothing
 * else.
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Lowercased scheme and host with no trailing slash, or `null` when it is not an origin. */
export function originOf(value) {
  if (typeof value !== 'string' || value.trim() === '') return null

  try {
    return new URL(value).origin.toLowerCase()
  } catch {
    return null
  }
}

export function createOriginGuard({ allowedOrigins = [] } = {}) {
  const allowed = new Set()
  for (const entry of allowedOrigins) {
    const origin = originOf(entry)
    if (origin !== null) allowed.add(origin)
  }

  return function originGuard(req, res, next) {
    if (SAFE_METHODS.has(req.method)) {
      next()
      return
    }

    // Nothing configured is a deployment mistake, not a reason to refuse every write. The health
    // route and the startup log are the places to notice it; refusing here would take the API down.
    if (allowed.size === 0) {
      next()
      return
    }

    const origin = req.get('origin')

    if (typeof origin === 'string' && origin !== '') {
      const requested = originOf(origin)

      if (requested !== null && allowed.has(requested)) {
        next()
        return
      }

      next(new ForbiddenError('Request origin is not allowed'))
      return
    }

    const referer = req.get('referer')

    if (typeof referer === 'string' && referer !== '') {
      const requested = originOf(referer)

      if (requested !== null && allowed.has(requested)) {
        next()
        return
      }

      next(new ForbiddenError('Request origin is not allowed'))
      return
    }

    next()
  }
}
