import { TooManyRequestsError } from '../utils/AppError.js'

/**
 * A failure-counting rate limiter for `POST /auth/login`.
 *
 * Why this exists: the account lockout in `auth.service.js` counts failures *per account*, which
 * leaves two holes no account-level counter can close. An attacker can spray one guess across many
 * accounts, and every attempt still costs an Argon2id verification — 19 MiB and two passes — so an
 * unbounded stream of requests is also a CPU exhaustion path that needs no valid credential at all.
 * This limiter counts failed logins **per client address**, so both are bounded by one window.
 *
 * Design decisions that matter:
 *
 * - **Only failures count.** A successful sign-in is not a failure and resets nothing, but it also
 *   never brings a legitimate user closer to a refusal: a busy office behind one address can sign
 *   in all day. Only the answer that a guess produced (`401`) is counted, so an attacker cannot be
 *   throttled by someone else's success and a real user is not blocked by their own.
 * - **Fixed window, no extension on refusal.** The counter resets when the window expires; a
 *   blocked caller does not extend the window, so a refusal never becomes permanent for an address
 *   that is merely busy.
 * - **Bounded memory.** The bucket map is pruned of expired entries on every request and cleared
 *   outright if it ever reaches `MAX_TRACKED_KEYS`, so the limiter itself cannot be turned into a
 *   memory exhaustion path by cycling addresses.
 * - **`Retry-After` is set**, so a client (or a proxy) knows how long to wait instead of guessing.
 *
 * Limits of the approach, stated so no document overclaims it: the state is in this process. A
 * deployment with several API instances gets a per-instance limit, and a restart forgets every
 * counter. That is acceptable for a first line of defence behind the per-account lockout; a shared
 * store (Redis) is the upgrade path, and the interface here takes `store` so it can be replaced
 * without touching the routes.
 */

/** Failed attempts allowed from one address per window. */
export const LOGIN_FAILURE_LIMIT = Object.freeze({
  max: 10,
  windowMs: 15 * 60 * 1000,
})

/** Above this many tracked addresses the map is dropped rather than grown. */
export const MAX_TRACKED_KEYS = 10_000

/**
 * Create the middleware.
 *
 * @param {{
 *   max?: number,
 *   windowMs?: number,
 *   now?: () => number,
 *   keyOf?: (req: object) => string,
 *   isFailure?: (res: object) => boolean,
 *   store?: Map<string, { count: number, expiresAt: number }>,
 * }} [options]
 * @returns {import('express').RequestHandler & { reset: () => void }}
 */
export function createFailureRateLimiter({
  max = LOGIN_FAILURE_LIMIT.max,
  windowMs = LOGIN_FAILURE_LIMIT.windowMs,
  now = () => Date.now(),
  keyOf = (req) => req.ip ?? 'unknown',
  isFailure = (res) => res.statusCode === 401,
  store = new Map(),
} = {}) {
  function prune(at) {
    for (const [key, bucket] of store) {
      if (bucket.expiresAt <= at) store.delete(key)
    }
  }

  function limiter(req, res, next) {
    const at = now()
    prune(at)

    if (store.size >= MAX_TRACKED_KEYS) store.clear()

    const key = keyOf(req)
    const bucket = store.get(key)

    if (bucket !== undefined && bucket.count >= max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.expiresAt - at) / 1000))
      res.setHeader('Retry-After', String(retryAfterSeconds))
      next(new TooManyRequestsError())
      return
    }

    res.on('finish', () => {
      if (isFailure(res) !== true) return

      const finishedAt = now()
      const current = store.get(key)

      if (current === undefined || current.expiresAt <= finishedAt) {
        store.set(key, { count: 1, expiresAt: finishedAt + windowMs })
        return
      }

      current.count += 1
    })

    next()
  }

  limiter.reset = () => store.clear()

  return limiter
}

export default createFailureRateLimiter
