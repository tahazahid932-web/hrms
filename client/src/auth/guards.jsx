import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { GUARD_MODE, resolveGuard } from './session.js'

/**
 * Route guards.
 *
 * These are navigation, not enforcement. They keep a signed-out user off a screen that cannot
 * load and keep a user with a pending password change on the change screen, but every request they
 * would have made is refused by the API if the user's authority does not allow it. The decision
 * itself is `resolveGuard` in `session.js`, so it can be tested without rendering anything.
 */
function SessionGate({ mode }) {
  const { status, user } = useAuth()
  const location = useLocation()

  // A protected route remembers where the user was going; the sign-in screen itself does not,
  // otherwise signing in would send the user straight back to the sign-in screen.
  const from =
    mode === GUARD_MODE.ANONYMOUS_ONLY
      ? (location.state?.from ?? null)
      : `${location.pathname}${location.search}`

  const decision = resolveGuard({
    mode,
    status,
    mustChangePassword: user?.mustChangePassword === true,
    from,
    accountType: user?.accountType ?? null,
  })

  if (decision.action === 'wait') {
    return (
      <main className="auth-page">
        <p className="auth-page__status" role="status">
          Restoring your session…
        </p>
      </main>
    )
  }

  if (decision.action === 'navigate') {
    return <Navigate to={decision.to} state={decision.state} replace />
  }

  return <Outlet />
}

/** Signed in and past any mandatory password change. */
export function RequireAuth() {
  return <SessionGate mode={GUARD_MODE.PROTECTED} />
}

/** Signed in, and still owing a password change. */
export function RequirePasswordChange() {
  return <SessionGate mode={GUARD_MODE.PASSWORD_CHANGE} />
}

/** Signed out only: the sign-in screen. */
export function RedirectIfAuthenticated() {
  return <SessionGate mode={GUARD_MODE.ANONYMOUS_ONLY} />
}
