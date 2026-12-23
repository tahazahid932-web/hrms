/**
 * Client-side authentication routing policy.
 *
 * The decisions the guards make live here as plain functions so they can be tested without a DOM,
 * a renderer or a test framework. Nothing in this module is a security control: the server decides
 * what a request may do, and a user who defeats every guard still receives `401` or `403` from the
 * API. The guards exist so a signed-out or password-blocked user is not shown a screen that cannot
 * load.
 *
 * Where an account lands after signing in is not decided here. It arrives as a `dashboard`
 * resolution computed from the server's own role answer (`access/dashboards.js`), because the
 * account type alone cannot tell an HR manager from an HR administrator.
 */

import { DASHBOARD_PATHS, DASHBOARD_ROUTES } from '../modules/dashboard/paths.js'

export const AUTH_STATUS = Object.freeze({
  LOADING: 'loading',
  AUTHENTICATED: 'authenticated',
  ANONYMOUS: 'anonymous',
})

export const AUTH_ROUTES = Object.freeze({
  LOGIN: '/login',
  CHANGE_PASSWORD: '/change-password',
  HOME: '/',
})

/** How a route treats the current session. */
export const GUARD_MODE = Object.freeze({
  /** Signed in, password already chosen. */
  PROTECTED: 'protected',
  /** Signed in, password change not yet completed. */
  PASSWORD_CHANGE: 'password-change',
  /** Signed out only: the sign-in screen. */
  ANONYMOUS_ONLY: 'anonymous-only',
})

/** The screens that exist only for a visitor without a usable session. */
const AUTH_ROUTE_PATHS = new Set([AUTH_ROUTES.LOGIN, AUTH_ROUTES.CHANGE_PASSWORD])

/** True for the sign-in and password-change screens. */
export function isAuthRoute(pathname) {
  return AUTH_ROUTE_PATHS.has(pathname)
}

const ACCOUNT_TYPE_LABELS = Object.freeze({
  SYSTEM_ADMIN: 'Administrator',
  EMPLOYEE: 'Employee',
  SERVICE_ACCOUNT: 'Service account',
})

/** A display label for an account type. It grants nothing and is never used to allow anything. */
export function accountTypeLabel(accountType) {
  return ACCOUNT_TYPE_LABELS[accountType] ?? 'Signed-in user'
}

/**
 * Whether a path is one of the dashboards.
 *
 * A post-login destination that is somebody else's dashboard is replaced by the account's own: a
 * bookmark to `/admin/dashboard` is a request to go to the administrator dashboard, and honouring it
 * for an HR manager would send them to a screen that is about to redirect them anyway. The
 * dashboards themselves still refuse the wrong visitor — this only saves the extra hop.
 */
export function isDashboardPath(path) {
  if (typeof path !== 'string') return false
  return DASHBOARD_PATHS.includes(path.split('?')[0])
}

/** Where the guard sends an account that asked for nothing in particular. */
function homePath(dashboard) {
  return typeof dashboard?.path === 'string' && dashboard.path !== '' ? dashboard.path : DASHBOARD_ROUTES.NEUTRAL
}

/**
 * Accept a post-login destination only when it is a path inside this application.
 *
 * The value arrives through router state, which a user can craft, so an absolute URL, a
 * protocol-relative URL (`//evil.example`) or a scheme (`javascript:`) is replaced by the fallback.
 * The authentication screens are refused as well: a signed-in user sent back to the sign-in screen
 * would be bounced straight out of it again.
 */
export function safeRedirect(target, fallback) {
  if (typeof target !== 'string' || target === '') return fallback
  if (!target.startsWith('/') || target.startsWith('//')) return fallback
  if (target.includes('\\')) return fallback
  if (isAuthRoute(target.split('?')[0])) return fallback
  return target
}

/**
 * Decide what a guard should do next.
 *
 * @param {{ mode: string, status: string, mustChangePassword?: boolean, from?: string|null,
 *   dashboard?: { status: string, path: string|null }|null }} input `dashboard` is the session's
 *   dashboard resolution; a pending one makes the guard wait rather than send the user somewhere it
 *   would have to take back a moment later
 * @returns {{ action: 'wait' } | { action: 'render' } |
 *   { action: 'navigate', to: string, state?: object }}
 */
export function resolveGuard({
  mode,
  status,
  mustChangePassword = false,
  from = null,
  dashboard = null,
}) {
  if (status === AUTH_STATUS.LOADING) return { action: 'wait' }
  if (dashboard?.status === 'pending') return { action: 'wait' }

  const signedIn = status === AUTH_STATUS.AUTHENTICATED
  const home = homePath(dashboard)
  const requested = safeRedirect(from, home)
  // Somebody else's dashboard is not a destination: the account goes to its own.
  const destination = isDashboardPath(requested) && requested !== home ? home : requested

  if (mode === GUARD_MODE.ANONYMOUS_ONLY) {
    if (!signedIn) return { action: 'render' }
    return {
      action: 'navigate',
      to: mustChangePassword === true ? AUTH_ROUTES.CHANGE_PASSWORD : destination,
    }
  }

  if (!signedIn) {
    // An authentication screen is never worth returning to: where the user belongs next is decided
    // by the password-change flag, not by which screen they were refused.
    const remember = typeof from === 'string' && !isAuthRoute(from.split('?')[0])
    return {
      action: 'navigate',
      to: AUTH_ROUTES.LOGIN,
      state: remember ? { from } : undefined,
    }
  }

  if (mode === GUARD_MODE.PROTECTED && mustChangePassword === true) {
    return { action: 'navigate', to: AUTH_ROUTES.CHANGE_PASSWORD }
  }

  if (mode === GUARD_MODE.PASSWORD_CHANGE && mustChangePassword !== true) {
    return { action: 'navigate', to: destination }
  }

  return { action: 'render' }
}
