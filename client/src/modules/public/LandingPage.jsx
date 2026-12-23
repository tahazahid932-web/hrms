import { Link, useNavigate } from 'react-router-dom'
import { useEffect } from 'react'
import Badge from '../../components/ui/Badge.jsx'
import Icon from '../../components/ui/Icon.jsx'
import { AUTH_STATUS } from '../../auth/session.js'
import { useAuth } from '../../hooks/useAuth.js'
import { defaultDestination } from '../../access/navigation.js'

/**
 * The public entry screen.
 *
 * It is the only page reachable without a session, so it explains the product in one screen and
 * offers one action. A signed-in visitor is sent on to their dashboard without being asked twice.
 */
function LandingPage() {
  const { status } = useAuth()
  const navigate = useNavigate()

  useEffect(() => {
    if (status === AUTH_STATUS.AUTHENTICATED) navigate(defaultDestination(), { replace: true })
  }, [navigate, status])

  return (
    <main className="landing">
      <div className="landing__panel">
        <header className="landing__header">
          <span className="landing__mark" aria-hidden="true">
            SW
          </span>
          <span className="landing__wordmark">Systems Workforce</span>
        </header>

        <div className="landing__body">
          <Badge tone="accent">Enterprise platform</Badge>
          <h1 className="landing__title">One place for people, time and leave administration.</h1>
          <p className="landing__lead">
            Systems Workforce is the internal platform for employee records, attendance, scheduling and
            leave. Sign in with the account your administrator created to reach the workspace your role
            allows.
          </p>

          <div className="landing__actions">
            <Link className="button button--primary button--md" to="/login">
              Sign in
              <Icon name="chevronRight" size={16} className="button__icon" />
            </Link>
          </div>

          <ul className="landing__facts">
            <li>
              <Icon name="shield" size={16} />
              <span>Access is decided by the server on every request.</span>
            </li>
            <li>
              <Icon name="employees" size={16} />
              <span>Self-service shows your own record and nothing else.</span>
            </li>
            <li>
              <Icon name="infoCircle" size={16} />
              <span>Modules appear as their APIs ship, not before.</span>
            </li>
          </ul>
        </div>

        <footer className="landing__footer">
          <span>Systems Limited</span>
          <Link className="landing__footer-link" to="/login">
            Sign in
          </Link>
        </footer>
      </div>
    </main>
  )
}

export default LandingPage
