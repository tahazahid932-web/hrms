import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { ApiError } from '../../api/client.js'
import { useAuth } from '../../hooks/useAuth.js'

/**
 * Sign-in screen.
 *
 * The backend accepts an email address and a password. There is no registration link, no "create
 * an account" path and no employee self-signup: accounts are provisioned by an administrator
 * (`npm run provision:employee`), and this screen is the only way in.
 *
 * After a successful sign-in the router guard sends the user where they were going, or to the
 * dashboard for their account type, or to the mandatory password-change screen. That decision is
 * made in one place (`auth/session.js`), not here.
 */
function LoginPage() {
  const { login, flash, error: bootstrapError } = useAuth()
  const location = useLocation()

  const [email, setEmail] = useState(location.state?.email ?? flash?.email ?? '')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(null)
  const [submitting, setSubmitting] = useState(false)

  // A finished password change is reported by the provider, not by router state: the guard, not
  // this page, performs the redirect that follows it, so the message has to outlive the navigation.
  const notice =
    location.state?.notice ??
    (flash?.kind === 'password-changed'
      ? 'Your password has been changed. Sign in with your new password.'
      : null)
  const unavailable = bootstrapError?.isUnavailable === true

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting) return

    setError(null)
    setSubmitting(true)

    try {
      await login({ email: email.trim(), password })
      // No navigation here: the guard on `/login` sees the new session and redirects.
    } catch (caught) {
      setError(caught)
      setPassword('')
    } finally {
      setSubmitting(false)
    }
  }

  const message =
    error instanceof ApiError
      ? error.message
      : error
        ? 'Sign-in failed. Try again.'
        : null

  return (
    <main className="auth-page">
      <div className="auth-card">
        <p className="auth-card__eyebrow">Systems Workforce</p>
        <h1 className="auth-card__title">Sign in</h1>
        <p className="auth-card__text">
          Use the work email address and password issued to you by your administrator.
        </p>

        {notice && (
          <p className="auth-alert auth-alert--success" role="status">
            {notice}
          </p>
        )}

        {unavailable && (
          <p className="auth-alert auth-alert--warning" role="status">
            The service cannot be reached right now. Signing in will not work until it is back.
          </p>
        )}

        {message && (
          <p className="auth-alert auth-alert--error" role="alert">
            {message}
          </p>
        )}

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div className="auth-field">
            <label className="auth-field__label" htmlFor="login-email">
              Work email
            </label>
            <input
              id="login-email"
              className="auth-field__input"
              type="email"
              name="email"
              autoComplete="username"
              inputMode="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-invalid={message ? 'true' : undefined}
              disabled={submitting}
            />
          </div>

          <div className="auth-field">
            <label className="auth-field__label" htmlFor="login-password">
              Password
            </label>
            <input
              id="login-password"
              className="auth-field__input"
              type="password"
              name="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-invalid={message ? 'true' : undefined}
              disabled={submitting}
            />
          </div>

          <button className="auth-submit" type="submit" disabled={submitting}>
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <p className="auth-card__footnote">
          Accounts are created by an administrator. There is no self-registration.
        </p>
      </div>
    </main>
  )
}

export default LoginPage
