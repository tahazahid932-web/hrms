import { request } from './client.js'

/**
 * The session endpoints of `/api/v1/auth`.
 *
 * Each function returns the `data` member of the standard envelope, so callers deal with the
 * payload and never with `{ success, data }`. The session token is never part of any payload: it
 * arrives in an `HttpOnly` cookie the browser stores, and this module cannot read it.
 */

/** @returns {Promise<{ id: string, email: string, username: string, accountType: string, mustChangePassword: boolean, lastLoginAt: string|null }>} */
export async function fetchMe() {
  const body = await request('/auth/me')
  return body.data
}

/**
 * @param {{ email: string, password: string }} credentials
 * @returns {Promise<{ user: object, expiresAt: string }>}
 */
export async function login({ email, password }) {
  const body = await request('/auth/login', { method: 'POST', body: { email, password } })
  return body.data
}

/**
 * Revoke the current session. The server answers the same way when there was no session.
 *
 * An empty `204` (a proxy that strips bodies, say) is treated as a success: the caller's only
 * question is whether the session ended, and a signed-out user must never be stuck on an error they
 * cannot act on.
 */
export async function logout() {
  const body = await request('/auth/logout', { method: 'POST', body: {} })
  return body?.data ?? { loggedOut: true }
}

/**
 * Revoke every session of the signed-in account, including this one.
 *
 * The mapping document lists this as `POST /auth/logout-all`; it exists so a user on a shared or
 * lost device can end the sessions they cannot see. The response carries `revoked`, which the menu
 * reports back so the number is the server's, not a guess.
 *
 * @returns {Promise<{ loggedOut: true, revoked: number }>}
 */
export async function logoutAll() {
  const body = await request('/auth/logout-all', { method: 'POST', body: {} })
  return body.data
}

/**
 * Change the signed-in account's own password.
 *
 * The backend revokes every session on success, including the one that made the request, so the
 * caller must treat the result as "signed out" (D-19).
 *
 * @param {{ currentPassword: string, newPassword: string }} input
 * @returns {Promise<{ sessionsRevoked: number }>}
 */
export async function changePassword({ currentPassword, newPassword }) {
  const body = await request('/auth/change-password', {
    method: 'POST',
    body: { currentPassword, newPassword },
  })
  return body.data
}

export const authApi = { fetchMe, login, logout, logoutAll, changePassword }

export default authApi
