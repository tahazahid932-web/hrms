/**
 * Session cookie transport.
 *
 * The session identifier travels only in an `HttpOnly` cookie, so page scripts cannot read it and
 * a cross-site request cannot attach it to a form post. Attributes are fixed here and are never
 * derived from a request header or query parameter.
 */

export const SESSION_COOKIE_NAME = 'sw_session'

/**
 * Attributes shared by every session cookie. `secure` and `maxAge` come from configuration and the
 * session policy, never from a request.
 */
export function sessionCookieOptions({ secure, maxAge }) {
  return { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge }
}

/**
 * Parse a `Cookie` header into a plain object.
 *
 * Express does not parse cookies without an extra dependency; the header grammar is small enough
 * that a dependency is not justified. Malformed pairs are skipped rather than throwing.
 *
 * @param {string|undefined} header
 * @returns {Record<string, string>}
 */
export function parseCookieHeader(header) {
  if (typeof header !== 'string' || header === '') return {}

  const cookies = {}

  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 1) continue

    const name = part.slice(0, separator).trim()
    if (name === '' || Object.hasOwn(cookies, name)) continue

    const rawValue = part.slice(separator + 1).trim()
    try {
      cookies[name] = decodeURIComponent(rawValue)
    } catch {
      cookies[name] = rawValue
    }
  }

  return cookies
}

/**
 * Read the session identifier from a request, or `null`.
 *
 * @param {{ headers?: Record<string, unknown> }} req
 * @returns {string|null}
 */
export function readSessionCookie(req) {
  const cookies = parseCookieHeader(req?.headers?.cookie)
  const value = cookies[SESSION_COOKIE_NAME]
  return typeof value === 'string' && value !== '' ? value : null
}

/** Attach the session cookie. The raw identifier is never written anywhere else. */
export function setSessionCookie(res, token, options) {
  res.cookie(SESSION_COOKIE_NAME, token, options)
}

/** Remove the session cookie. Clearing needs the same path and flags as setting. */
export function clearSessionCookie(res, options) {
  const { maxAge, ...rest } = options
  res.clearCookie(SESSION_COOKIE_NAME, rest)
}
