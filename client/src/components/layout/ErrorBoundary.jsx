import { Component } from 'react'
import Button from '../ui/Button.jsx'
import Icon from '../ui/Icon.jsx'

/**
 * Route-level crash recovery.
 *
 * Contract
 * - catches a render error in the page below it and keeps the shell (navigation, header) usable;
 * - shows what happened, offers "try again" (which re-mounts the page) and "back to the dashboard";
 * - the technical message is behind a disclosure, because it helps whoever reports the problem and
 *   means nothing to everyone else;
 * - it does not catch errors from event handlers or promises. Those belong to the screen, which
 *   reports them as state — a crash boundary is not an error-handling strategy.
 */
export class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
    this.handleReset = this.handleReset.bind(this)
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    // The console is the only reporting channel this build has; no third-party service is wired in.
    console.error('A screen failed to render', error, info)
  }

  handleReset() {
    this.setState({ error: null })
  }

  render() {
    const { error } = this.state
    if (error === null) return this.props.children

    const message = typeof error?.message === 'string' ? error.message : 'Unknown error'

    return (
      <div className="state-panel state-panel--danger" role="alert">
        <span className="state-panel__icon" aria-hidden="true">
          <Icon name="alertCircle" size={22} />
        </span>
        <p className="state-panel__title">This screen could not be displayed</p>
        <p className="state-panel__text">
          The rest of the application is still available. Try again, or return to the dashboard and
          open the screen from there.
        </p>
        <div className="state-panel__action">
          <Button variant="secondary" size="sm" leadingIcon="refresh" onClick={this.handleReset}>
            Try again
          </Button>
          <Button variant="quiet" size="sm" onClick={() => window.location.assign('/admin/dashboard')}>
            Back to dashboard
          </Button>
        </div>
        <details className="state-panel__details">
          <summary>Technical detail</summary>
          <pre>{message}</pre>
        </details>
      </div>
    )
  }
}

export default ErrorBoundary
