/**
 * Client-side authentication routing policy.
 *
 * The decisions the guards make live here as plain functions so they can be tested without a DOM,
 * a renderer or a test framework. Nothing in this module is a security control: the server decides
 * what a request may do, and a user who defeats every guard still receives `401` or `403` from the
 * API. The guards exist so a signed-out or password-blocked user is not shown a screen that cannot
 * load.
 */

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

const ACCOUNT_TYPE_LANDING = Object.freeze({
  SYSTEM_ADMIN: '/admin/dashboard',
  EMPLOYEE: '/employee/dashboard',
})

/** A display label for an account type. It grants nothing and is never used to allow anything. */
export function accountTypeLabel(accountType) {
  return ACCOUNT_TYPE_LABELS[accountType] ?? 'Signed-in user'
}

/**
 * Where an account lands when it has no destination of its own.
 *
 * The API publishes no permission list, so this cannot be permission-aware: it is the dashboard
 * that matches the account type, with the landing page as the default. A user who belongs
 * elsewhere navigates there, and every screen still checks authority on the server.
 */
export function landingPathFor(accountType) {
  return ACCOUNT_TYPE_LANDING[accountType] ?? AUTH_ROUTES.HOME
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
 *   accountType?: string|null }} input
 * @returns {{ action: 'wait' } | { action: 'render' } |
 *   { action: 'navigate', to: string, state?: object }}
 */
export function resolveGuard({
  mode,
  status,
  mustChangePassword = false,
  from = null,
  accountType = null,
}) {
  if (status === AUTH_STATUS.LOADING) return { action: 'wait' }

  const signedIn = status === AUTH_STATUS.AUTHENTICATED
  const destination = safeRedirect(from, landingPathFor(accountType))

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
