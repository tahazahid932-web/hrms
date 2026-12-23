import { Link } from 'react-router-dom'
import { AUTH_ROUTES } from '../../auth/session.js'

/**
 * The states every self-service screen can be in.
 *
 * They are shared because the three of them must look the same everywhere: a loading panel that
 * says what is being fetched, a failure panel that says what the user can do about it, and an
 * empty state that is a sentence rather than a table of dashes.
 */

export function EssLoading({ label }) {
  return (
    <section className="panel ess-state" aria-busy="true" aria-live="polite">
      <p className="ess-state__title">{label}</p>
      <p className="ess-state__text">Reading your own record from the server.</p>
    </section>
  )
}

/**
 * A failed read.
 *
 * `session-expired` offers a sign-in link and no retry: the cookie is gone, so retrying would fail
 * the same way. `not-linked` offers no retry either — an administrator has to fix the link. The
 * remaining kinds are transient and offer a retry.
 */
export function EssFailure({ failure, onRetry }) {
  return (
    <section className="panel ess-state ess-state--error" role="alert">
      <p className="ess-state__title">
        {failure.signInRequired ? 'Session ended' : 'Self-service is unavailable'}
      </p>
      <p className="ess-state__text">{failure.message}</p>
      <div className="ess-state__actions">
        {failure.signInRequired ? (
          <Link className="ess-action" to={AUTH_ROUTES.LOGIN}>
            Sign in again
          </Link>
        ) : null}
        {failure.retryable && typeof onRetry === 'function' ? (
          <button type="button" className="ess-action" onClick={onRetry}>
            Try again
          </button>
        ) : null}
      </div>
    </section>
  )
}

/** A definition list of `{ label, value }` rows, or a sentence when there are none. */
export function DetailList({ rows, emptyLabel }) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return <p className="ess-empty">{emptyLabel}</p>
  }

  return (
    <dl className="ess-detail">
      {rows.map((entry) => (
        <div className="ess-detail__row" key={entry.label}>
          <dt className="ess-detail__label">{entry.label}</dt>
          <dd className="ess-detail__value">{entry.value}</dd>
        </div>
      ))}
    </dl>
  )
}
