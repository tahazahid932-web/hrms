import { Link } from 'react-router-dom'
import { AUTH_ROUTES } from '../../auth/session.js'
import FactGrid from '../../components/records/FactGrid.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import ErrorState from '../../components/ui/ErrorState.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'

/**
 * The states every self-service screen can be in.
 *
 * They live in one place because the three of them must look the same everywhere: a loading panel
 * shaped like the content that is coming, a failure that says what the user can do about it, and an
 * empty state that is a sentence rather than a table of dashes. All three are the design system's
 * own components — this file only decides which one a self-service read produces.
 */

export function EssLoading({ label }) {
  return (
    <div className="ess-state" aria-busy="true" aria-live="polite">
      <p className="sr-only">{label}</p>
      <Skeleton variant="block" height={160} />
    </div>
  )
}

/**
 * A failed read.
 *
 * `session-expired` offers a sign-in link and no retry: the cookie is gone, so retrying would fail
 * the same way. `not-linked` offers no retry either — an administrator has to fix the link. The
 * remaining kinds are transient, and the retry is offered only when the failure itself says one can
 * help.
 */
export function EssFailure({ failure, onRetry }) {
  const signInRequired = failure.signInRequired === true

  return (
    <ErrorState
      title={signInRequired ? 'Session ended' : 'Self-service is unavailable'}
      message={failure.message}
      tone={signInRequired ? 'warning' : 'danger'}
      onRetry={failure.retryable === true && typeof onRetry === 'function' ? onRetry : null}
      action={
        signInRequired ? (
          <Link className="button button--secondary button--sm" to={AUTH_ROUTES.LOGIN}>
            Sign in again
          </Link>
        ) : null
      }
    />
  )
}

/** An empty list or section, in the product's one empty-state shape. */
export function EssEmpty({ title, description = null, variant = 'empty', action = null }) {
  return (
    <EmptyState icon="inbox" title={title} description={description} variant={variant} action={action} />
  )
}

/** A definition list of `{ label, value }` rows, or an empty state when there are none. */
export function DetailList({ rows, emptyLabel, columns = 2 }) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return <EssEmpty title={emptyLabel} />
  }

  return <FactGrid rows={rows} columns={columns} />
}
