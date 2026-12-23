import { Link, useRouteError } from 'react-router-dom'
import Icon from '../../components/ui/Icon.jsx'
import { defaultDestination } from '../../access/navigation.js'

/**
 * The router's own failure screen.
 *
 * This catches the errors a component boundary cannot: a loader that throws, a route element that
 * fails before it mounts, a `404` from the router itself. It reports what happened, offers the way
 * back, and keeps the technical message behind a disclosure.
 */
function RouteErrorPage() {
  const error = useRouteError()
  const status = typeof error?.status === 'number' ? error.status : null
  const message =
    typeof error?.statusText === 'string' && error.statusText !== ''
      ? error.statusText
      : typeof error?.message === 'string'
        ? error.message
        : 'This screen could not be loaded.'

  return (
    <div className="standalone">
      <div className="standalone__card">
        <p className="standalone__eyebrow">Systems Workforce</p>
        <span className="state-panel__icon" aria-hidden="true">
          <Icon name="alertCircle" size={22} />
        </span>
        <h1 className="standalone__title">
          {status === 404 ? 'That page does not exist' : 'Something went wrong'}
        </h1>
        <p className="standalone__text">{message}</p>
        <ul className="standalone__links">
          <li>
            <Link className="standalone__link" to={defaultDestination()}>
              Go to the dashboard
            </Link>
          </li>
          <li>
            <Link className="standalone__link" to="/">
              Back to the home page
            </Link>
          </li>
        </ul>
        {import.meta.env.DEV === true ? (
          <details className="state-panel__details">
            <summary>Technical detail</summary>
            <pre>{String(error?.stack ?? message)}</pre>
          </details>
        ) : null}
      </div>
    </div>
  )
}

export default RouteErrorPage
