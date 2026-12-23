/**
 * Employee self-service routes.
 *
 * They live under `/employee`, away from `/admin` and `/operations`, and the router builds its
 * paths from these constants so a screen cannot link somewhere else by accident. Being a path is
 * not access: the API answers `403` to an account that owns no employee record, whatever the
 * browser shows.
 */

export const ESS_ROUTES = Object.freeze({
  DASHBOARD: '/employee/dashboard',
  ATTENDANCE: '/employee/attendance',
  SCHEDULE: '/employee/schedule',
  CORRECTIONS: '/employee/corrections',
  REQUESTS: '/employee/requests',
  DOCUMENTS: '/employee/documents',
  PROFILE: '/employee/profile',
  PROFILE_CHANGES: '/employee/profile/change-requests',
  LEAVE_CANCELLATIONS: '/employee/leave/cancellations',
  NOTIFICATIONS: '/employee/notifications',
})

/**
 * The detail path of one request.
 *
 * The two segments are the key the list returned, not an employee identifier: the server looks the
 * request up and answers `404` unless it belongs to the caller.
 *
 * @param {{ type?: string, requestId?: string }|null} request
 * @returns {string|null} the path, or `null` when the row has no key to link with
 */
export function requestDetailPath(request) {
  const type = typeof request?.type === 'string' ? request.type : ''
  const id = typeof request?.requestId === 'string' ? request.requestId : ''

  if (type === '' || id === '') return null

  return `${ESS_ROUTES.REQUESTS}/${encodeURIComponent(type)}/${encodeURIComponent(id)}`
}

/** The prefix every employee self-service path shares. */
export const ESS_PREFIX = '/employee'

/** True for a path inside employee self-service. */
export function isEssPath(pathname) {
  if (typeof pathname !== 'string') return false
  return pathname === ESS_PREFIX || pathname.startsWith(`${ESS_PREFIX}/`)
}

/** True for a path inside the administration area. */
export function isAdminPath(pathname) {
  return typeof pathname === 'string' && pathname.startsWith('/admin')
}
