import { describeFailure } from '../../lib/errors.js'
import Button from './Button.jsx'
import Icon from './Icon.jsx'
import { statePanelClassName } from './variants.js'

/**
 * A failure the user can understand and, sometimes, act on.
 *
 * Contract
 * - props: `failure` (the object `lib/errors.js` returns), or `title` + `message` directly,
 *   `onRetry`, `retryLabel`, `action` (an extra control such as "Sign in"), `className`.
 * - the server's own message is shown when it sent one; otherwise the wording for the status.
 * - the retry button appears only when retrying can help (`retryable`): a 403 or a 404 does not
 *   become a 200 by pressing the button again.
 * - the tone follows the failure, so a session expiry is a warning and a crash is a danger.
 */
function ErrorState({
  failure = null,
  title = null,
  message = null,
  tone = null,
  onRetry = null,
  retryLabel = 'Try again',
  action = null,
  className = '',
}) {
  const described = failure ?? { tone: 'danger', title: 'Something went wrong', message: '', retryable: false }
  const resolvedTitle = title ?? described.title
  const resolvedMessage = message ?? described.message
  const resolvedTone = tone ?? described.tone ?? 'danger'
  const canRetry = onRetry !== null && (failure === null || described.retryable === true)

  return (
    <div className={statePanelClassName({ tone: resolvedTone, className })} role="alert">
      <span className="state-panel__icon" aria-hidden="true">
        <Icon name={resolvedTone === 'info' ? 'infoCircle' : 'alertCircle'} size={22} />
      </span>
      <p className="state-panel__title">{resolvedTitle}</p>
      {resolvedMessage !== '' ? <p className="state-panel__text">{resolvedMessage}</p> : null}
      {canRetry || action !== null ? (
        <div className="state-panel__action">
          {canRetry ? (
            <Button variant="secondary" size="sm" leadingIcon="refresh" onClick={onRetry}>
              {retryLabel}
            </Button>
          ) : null}
          {action}
        </div>
      ) : null}
    </div>
  )
}

/** Convenience for a caught error object; keeps screens from importing `describeFailure` twice. */
export function ErrorStateFromError({ error, onRetry = null, className = '' }) {
  return <ErrorState failure={describeFailure(error)} onRetry={onRetry} className={className} />
}

export default ErrorState
