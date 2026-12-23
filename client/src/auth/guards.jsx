import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { dashboardAccess, resolveDashboard } from '../access/dashboards.js'
import { useAuth } from '../hooks/useAuth.js'
import { useCapabilities } from '../hooks/useCapabilities.js'
import { GUARD_MODE, resolveGuard } from './session.js'

/**
 * Route guards.
 *
 * These are navigation, not enforcement. They keep a signed-out user off a screen that cannot load
 * and keep a user with a pending password change on the change screen, but every request they
 * would have made is refused by the API if the user's authority does not allow it. The decisions
 * themselves are `resolveGuard` and `dashboardAccess`, so they can be tested without rendering
 * anything.
 *
 * Both read the **same** dashboard resolution, computed from the server's own role answer plus the
 * employee-record ownership check. That is what keeps "where do I land" and "may I be here" from
 * disagreeing with each other.
 */

function Waiting({ label }) {
  return (
    <main className="auth-page">
      <p className="auth-page__status" role="status">
        {label}
      </p>
    </main>
  )
}

function SessionGate({ mode }) {
  const { status, user } = useAuth()
  const { capabilities, hasEmployeeRecord } = useCapabilities()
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
    dashboard: resolveDashboard({ capabilities, hasEmployeeRecord }),
  })

  if (decision.action === 'wait') return <Waiting label="Restoring your session…" />
  if (decision.action === 'navigate') return <Navigate to={decision.to} state={decision.state} replace />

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

/**
 * One dashboard, for the audience it belongs to.
 *
 * The screen renders only when the session resolves to this audience. Anything else is settled
 * first — a wait while the session is still being read, a redirect to the account's own dashboard,
 * or the neutral page when no dashboard can be resolved — so another role's panels are never drawn
 * for a moment on the way to the right answer.
 *
 * The pessimistic default is deliberate: an unknown resolution, an unreadable one, or an audience
 * this build forgot to declare all end at the neutral page rather than at a privileged screen.
 *
 * @param {{ audience: string, children: React.ReactNode }} props
 */
export function RequireDashboard({ audience, children }) {
  const { capabilities, hasEmployeeRecord } = useCapabilities()

  const decision = dashboardAccess({
    audience,
    resolution: resolveDashboard({ capabilities, hasEmployeeRecord }),
  })

  if (decision.action === 'wait') return <Waiting label="Resolving your dashboard…" />
  if (decision.action === 'redirect') return <Navigate to={decision.to} replace />

  return children
}
