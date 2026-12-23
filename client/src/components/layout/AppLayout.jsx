import { useCallback, useEffect, useMemo, useReducer, useState } from 'react'
import { Outlet, useLocation, useMatches, useNavigate } from 'react-router-dom'
import Breadcrumbs from '../ui/Breadcrumbs.jsx'
import PageHeader from '../ui/PageHeader.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useCapabilities } from '../../hooks/useCapabilities.js'
import { useViewport } from '../../hooks/useViewport.js'
import { roleCodes } from '../../access/capabilities.js'
import { resolveNavigation } from '../../access/navigation.js'
import { AUTH_ROUTES } from '../../auth/session.js'
import ErrorBoundary from './ErrorBoundary.jsx'
import { activeHandle, breadcrumbItems, pageBadge, pageDescription, pageTitle } from './layoutModel.js'
import Sidebar from './Sidebar.jsx'
import Topbar from './Topbar.jsx'
import {
  SHELL_ACTION,
  VIEWPORT,
  initialShellState,
  shellClassName,
  shellReducer,
} from './shellState.js'

/**
 * The application shell.
 *
 * Contract
 * - one `<main>` landmark with the skip link pointing at it, a navigation `<aside>`, and a header;
 * - the navigation is rendered from the registry for *this* session, so a destination the account
 *   cannot reach never appears (and never appears disabled either — see `access/navigation.js`);
 * - the drawer closes itself on `Escape`, on the scrim, and when a destination is chosen;
 * - a screen that throws is caught by `ErrorBoundary` and replaced, while the rest of the shell stays
 *   usable;
 * - it reads the route's `handle` for the page title and breadcrumbs, so a screen describes itself
 *   in the router table instead of repeating strings in two places.
 */
function AppLayout() {
  const matches = useMatches()
  const location = useLocation()
  const navigate = useNavigate()
  const { user, logout, logoutAll } = useAuth()
  const { capabilities, hasEmployeeRecord } = useCapabilities()
  const viewport = useViewport()

  const [shell, dispatch] = useReducer(shellReducer, { viewport }, initialShellState)
  const [signingOut, setSigningOut] = useState(false)

  // The width is the source of truth for the breakpoint; the reducer only reacts to it changing.
  useEffect(() => {
    dispatch({ type: SHELL_ACTION.SET_VIEWPORT, viewport })
  }, [viewport])

  // A drawer that stays open across a navigation covers the page the user just asked for.
  useEffect(() => {
    dispatch({ type: SHELL_ACTION.ROUTE_CHANGED })
  }, [location.pathname])

  useEffect(() => {
    if (shell.navOpen !== true || shell.viewport === VIEWPORT.DESKTOP) return undefined

    const onKeyDown = (event) => {
      if (event.key === 'Escape') dispatch({ type: SHELL_ACTION.CLOSE_NAV })
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [shell.navOpen, shell.viewport])

  const groups = useMemo(
    () => resolveNavigation({ capabilities, hasEmployeeRecord }),
    [capabilities, hasEmployeeRecord],
  )

  const handle = useMemo(() => activeHandle(matches), [matches])
  const breadcrumbs = useMemo(() => breadcrumbItems(handle), [handle])

  const signOut = useCallback(async () => {
    setSigningOut(true)
    try {
      await logout()
    } finally {
      setSigningOut(false)
      navigate(AUTH_ROUTES.LOGIN, { replace: true })
    }
  }, [logout, navigate])

  const signOutEverywhere = useCallback(async () => {
    setSigningOut(true)
    try {
      await logoutAll()
    } finally {
      setSigningOut(false)
      navigate(AUTH_ROUTES.LOGIN, { replace: true })
    }
  }, [logoutAll, navigate])

  const closeOnNavigate = useCallback(() => {
    if (shell.viewport !== VIEWPORT.DESKTOP) dispatch({ type: SHELL_ACTION.CLOSE_NAV })
  }, [shell.viewport])

  // Only an undetermined answer needs a note. A known answer with no permissions is not a defect:
  // it is an account that holds none, and the sidebar simply lists what such an account can open.
  const sidebarNote =
    capabilities.status === 'unknown'
      ? 'Only the areas this session can verify are listed: the server did not describe what your account may do.'
      : null

  return (
    <div className={shellClassName(shell)}>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <Sidebar
        groups={groups}
        pathname={location.pathname}
        onNavigate={closeOnNavigate}
        note={sidebarNote}
      />

      <button
        type="button"
        className="app-shell__scrim"
        aria-label="Close navigation"
        onClick={() => dispatch({ type: SHELL_ACTION.CLOSE_NAV })}
        tabIndex={-1}
      />

      <div className="app-main">
        <Topbar
          shell={shell}
          onToggleNav={() => dispatch({ type: SHELL_ACTION.TOGGLE_NAV })}
          user={user}
          roles={roleCodes(capabilities)}
          hasEmployeeRecord={hasEmployeeRecord}
          onSignOut={signOut}
          onSignOutEverywhere={signOutEverywhere}
          signingOut={signingOut}
        />

        <main className="app-content" id="main-content">
          <Breadcrumbs items={breadcrumbs} />
          <PageHeader
            title={pageTitle(handle)}
            description={pageDescription(handle)}
            badge={pageBadge(handle)}
            meta={handle.meta ?? null}
            actions={handle.actions ?? null}
          />
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  )
}

export default AppLayout
