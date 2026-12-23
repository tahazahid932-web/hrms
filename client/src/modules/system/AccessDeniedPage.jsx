import { Link } from 'react-router-dom'
import Badge from '../../components/ui/Badge.jsx'
import Icon from '../../components/ui/Icon.jsx'
import { defaultDestination } from '../../access/navigation.js'

/**
 * The screen shown when a route needs authority the session does not have — or cannot prove.
 *
 * Three states, and the difference is deliberate:
 * - `denied` — the server or the capability list says no. The page names the permission, so the user
 *   can ask for the right grant instead of guessing.
 * - `unknown` — this build cannot tell. The page says so and refuses to claim the user lacks a right
 *   they may hold. This is the state every permission-gated area is in today (D1).
 * - `unauthenticated` — no session; the guards normally redirect before this renders.
 *
 * It never offers "try again": nothing about trying again changes an authorisation decision.
 */
function AccessDeniedPage({ area = 'this area', permission = null, state = 'denied' }) {
  const isUnknown = state === 'unknown'

  return (
    <div className="state-panel state-panel--warning" role="alert">
      <span className="state-panel__icon" aria-hidden="true">
        <Icon name="shield" size={22} />
      </span>
      <p className="state-panel__title">
        {isUnknown ? `This build cannot confirm access to ${area}` : `Your account cannot open ${area}`}
      </p>
      <p className="state-panel__text">
        {isUnknown
          ? 'The session response does not include a permission list, so this screen cannot tell whether your account may use this area. It is hidden rather than guessed at.'
          : 'Your role does not include the permission this area needs. Ask an administrator to grant it if you believe it belongs to your job.'}
      </p>
      {permission !== null ? (
        <p className="state-panel__permission">
          Required permission: <Badge tone="neutral">{permission}</Badge>
        </p>
      ) : null}
      <div className="state-panel__action">
        <Link className="state-panel__link" to={defaultDestination()}>
          Back to the dashboard
        </Link>
      </div>
    </div>
  )
}

export default AccessDeniedPage
