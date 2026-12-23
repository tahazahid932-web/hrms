/**
 * The one place the browser talks to the API.
 *
 * The session lives in an `HttpOnly` cookie, so every request sends `credentials: 'include'` and no
 * token is ever read, stored or attached by this module. A response body is the only thing the
 * client sees, and it never contains the session identifier.
 *
 * Errors are normalised to `ApiError` so a screen can tell "your session ended" (401), "you may not
 * do this" (403) and "that field is wrong" (400) apart without parsing prose. Nothing here retries:
 * a failed authentication request is reported to the caller, and the caller decides.
 */

const DEFAULT_BASE_URL = '/api/v1'

/**
 * `VITE_API_BASE_URL` lets a deployment point the client at another origin. The default is a
 * same-origin path, which is what the Vite development proxy and a reverse proxy in production
 * both serve, and same-origin is what keeps `SameSite=Lax` cookies working.
 */
export const API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, '')

export class ApiError extends Error {
  constructor(message, { status = 0, details = null, cause = null } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.details = Array.isArray(details) ? details : []
    if (cause) this.cause = cause
  }

  /** No session, or the session ended. */
  get isUnauthenticated() {
    return this.status === 401
  }

  /**
   * The record is missing — or outside the caller's scope.
   *
   * Employee routes answer `404` rather than `403` for a record the caller may not see, because the
   * API does not confirm that it exists. A screen must read this as "not found, or not yours".
   */
  get isNotFound() {
    return this.status === 404
  }

  /** Signed in but not allowed — including "password change required". */
  get isForbidden() {
    return this.status === 403
  }

  /** Per-field problems, from the backend's `details` array. */
  get isValidation() {
    return this.status === 400 || this.status === 422
  }

  /** The record changed underneath the request (a state it no longer allows). */
  get isConflict() {
    return this.status === 409
  }

  /** The request was well formed but breaks a business rule. */
  get isUnprocessable() {
    return this.status === 422
  }

  /** Too many attempts; the answer says when, or the client waits a moment. */
  get isRateLimited() {
    return this.status === 429
  }

  /** The API failed, rather than refusing. Sending the same request again may work. */
  get isServerError() {
    return this.status >= 500 && this.status !== 503
  }

  /** The request never reached the API, or the API is unavailable. */
  get isUnavailable() {
    return this.status === 0 || this.status === 503
  }

  /** The first message for a field, for inline display. */
  messageFor(field) {
    return this.details.find((detail) => detail?.field === field)?.message ?? null
  }
}

/**
 * Hooks the auth layer registers so a `401` anywhere ends the session in the client, and a `403`
 * makes it re-check `/auth/me` (an administrator may have forced a password change mid-session).
 * Registered once by the provider; both are optional.
 */
let onUnauthenticated = null
let onForbidden = null

export function setAuthErrorHandlers({ unauthenticated = null, forbidden = null } = {}) {
  onUnauthenticated = unauthenticated
  onForbidden = forbidden
}

async function readBody(response) {
  const text = await response.text()
  if (text === '') return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function messageFor(response, body) {
  if (body !== null && typeof body.message === 'string' && body.message !== '') return body.message
  if (response.status === 401) return 'Your session has ended. Sign in again.'
  if (response.status === 403) return 'You are not allowed to do that.'
  if (response.status === 404) return 'Not found.'
  if (response.status === 409) return 'The record changed while you were working on it. Reload and try again.'
  if (response.status === 422) return 'The request breaks a business rule.'
  if (response.status === 429) return 'Too many attempts. Wait a moment before trying again.'
  if (response.status === 503) return 'The service is unavailable. Try again shortly.'
  if (response.status >= 500) return 'The service failed while handling the request. Try again shortly.'
  return 'The request failed.'
}

/**
 * Send one request and return the parsed body.
 *
 * @param {string} path path below the base URL, beginning with `/`
 * @param {{ method?: string, body?: unknown, signal?: AbortSignal }} options
 * @returns {Promise<unknown>} the parsed response body
 * @throws {ApiError}
 */
export async function request(path, { method = 'GET', body, signal } = {}) {
  const headers = { accept: 'application/json' }
  if (body !== undefined) headers['content-type'] = 'application/json'

  let response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      credentials: 'include',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw new ApiError('The service is unavailable. Check your connection and try again.', {
      status: 0,
      cause: error,
    })
  }

  const payload = await readBody(response)

  if (!response.ok) {
    const error = new ApiError(messageFor(response, payload), {
      status: response.status,
      details: payload?.details ?? null,
    })

    if (error.isUnauthenticated && onUnauthenticated !== null) onUnauthenticated(error)
    if (error.isForbidden && onForbidden !== null) onForbidden(error)

    throw error
  }

  return payload
}

/**
 * Send one `multipart/form-data` request and return the parsed body.
 *
 * The browser owns the `Content-Type` of a multipart body because it owns the boundary, so this
 * function sets no such header: doing so is how an upload arrives unparseable. Everything else —
 * credentials, envelope, error normalisation — is the same as `request`, because an upload is not a
 * different kind of call, only a different encoding.
 *
 * @param {string} path path below the base URL, beginning with `/`
 * @param {FormData} form the body, built by the caller
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<unknown>} the parsed response body
 * @throws {ApiError}
 */
export async function requestMultipart(path, form, { signal } = {}) {
  let response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { accept: 'application/json' },
      body: form,
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw new ApiError('The upload did not reach the server. Check your connection and try again.', {
      status: 0,
      cause: error,
    })
  }

  const payload = await readBody(response)

  if (!response.ok) {
    const error = new ApiError(messageFor(response, payload), {
      status: response.status,
      details: payload?.details ?? null,
    })

    if (error.isUnauthenticated && onUnauthenticated !== null) onUnauthenticated(error)
    if (error.isForbidden && onForbidden !== null) onForbidden(error)

    throw error
  }

  return payload
}

/**
 * The three ways a successful body is read, so every module reads one the same way.
 *
 * The envelope is `{ success: true, data }` for one record, `{ success: true, data, pagination }`
 * for a page of them, and `{ success: true, ...members }` for a response that is several named
 * members rather than one record (`/attendance/summary`, `/leave/queue`). None of these functions
 * invents a field: what the server did not send comes back as `null` or `[]`, and a module whose
 * endpoint documents a page of rows returns the `pagination` the server computed.
 */

/** One record, or `null` when the server sent none (`data: null` is an answer, not a failure). */
export function itemOf(body) {
  return body?.data ?? null
}

/** One page: the rows and the server's own pagination block. */
export function collectionOf(body) {
  return { data: Array.isArray(body?.data) ? body.data : [], pagination: body?.pagination ?? null }
}

/** A response whose members are spread beside `success` — the members, with `success` removed. */
export function membersOf(body) {
  if (body === null || typeof body !== 'object') return {}

  const members = { ...body }
  delete members.success
  return members
}
