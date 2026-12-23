import { useState } from 'react'
import { ApiError } from '../../api/client.js'
import { PASSWORD_REQUIREMENTS, passwordProblems } from '../../auth/passwordPolicy.js'
import { useAuth } from '../../hooks/useAuth.js'

/**
 * Mandatory password change.
 *
 * Shown when the signed-in account still carries `mustChangePassword` — which is every account an
 * administrator provisioned, and every account whose password an administrator reset. The API
 * refuses business endpoints for such a session, so this screen is not a suggestion: leaving it
 * gains nothing.
 *
 * A successful change revokes every session on the server, including this one (D-19), so the
 * screen finishes at the sign-in form with a confirmation and the email already filled in.
 */
function ChangePasswordPage() {
  const { user, changePassword, logout } = useAuth()

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState(null)
  const [fieldErrors, setFieldErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)

  const email = user?.email ?? ''

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting) return

    setError(null)
    setFieldErrors({})

    const problems = passwordProblems(newPassword)
    if (problems.length > 0) {
      setFieldErrors({ newPassword: problems[0] })
      return
    }
    if (newPassword !== confirmation) {
      setFieldErrors({ confirmation: 'The two passwords do not match' })
      return
    }
    if (newPassword === currentPassword) {
      setFieldErrors({ newPassword: 'Choose a password different from the current one' })
      return
    }

    setSubmitting(true)

    try {
      // On success the session is gone, so the route guard moves the user to the sign-in screen
      // and the provider carries the confirmation with it. Navigating from here would race it.
      await changePassword({ currentPassword, newPassword })
    } catch (caught) {
      if (caught instanceof ApiError && caught.isValidation) {
        setFieldErrors({
          currentPassword: caught.messageFor('currentPassword') ?? undefined,
          newPassword: caught.messageFor('newPassword') ?? undefined,
        })
        setError(caught.messageFor('currentPassword') ? null : caught.message)
      } else if (caught instanceof ApiError) {
        setError(caught.message)
      } else {
        setError('The password could not be changed. Try again.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-card">
        <p className="auth-card__eyebrow">Systems Workforce</p>
        <h1 className="auth-card__title">Choose a new password</h1>
        <p className="auth-card__text">
          {email ? `Signed in as ${email}. ` : ''}
          This account still uses a password set by an administrator, so it has to be changed
          before the rest of the application opens.
        </p>

        {error && (
          <p className="auth-alert auth-alert--error" role="alert">
            {error}
          </p>
        )}

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div className="auth-field">
            <label className="auth-field__label" htmlFor="current-password">
              Current password
            </label>
            <input
              id="current-password"
              className="auth-field__input"
              type="password"
              name="currentPassword"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              aria-invalid={fieldErrors.currentPassword ? 'true' : undefined}
              aria-describedby={fieldErrors.currentPassword ? 'current-password-error' : undefined}
              disabled={submitting}
            />
            {fieldErrors.currentPassword && (
              <p className="auth-field__error" id="current-password-error" role="alert">
                {fieldErrors.currentPassword}
              </p>
            )}
          </div>

          <div className="auth-field">
            <label className="auth-field__label" htmlFor="new-password">
              New password
            </label>
            <input
              id="new-password"
              className="auth-field__input"
              type="password"
              name="newPassword"
              autoComplete="new-password"
              required
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              aria-invalid={fieldErrors.newPassword ? 'true' : undefined}
              aria-describedby="new-password-requirements"
              disabled={submitting}
            />
            <ul className="auth-hint" id="new-password-requirements">
              {PASSWORD_REQUIREMENTS.map((requirement) => (
                <li key={requirement}>{requirement}</li>
              ))}
            </ul>
            {fieldErrors.newPassword && (
              <p className="auth-field__error" role="alert">
                {fieldErrors.newPassword}
              </p>
            )}
          </div>

          <div className="auth-field">
            <label className="auth-field__label" htmlFor="confirm-password">
              Repeat new password
            </label>
            <input
              id="confirm-password"
              className="auth-field__input"
              type="password"
              name="confirmation"
              autoComplete="new-password"
              required
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              aria-invalid={fieldErrors.confirmation ? 'true' : undefined}
              aria-describedby={fieldErrors.confirmation ? 'confirm-password-error' : undefined}
              disabled={submitting}
            />
            {fieldErrors.confirmation && (
              <p className="auth-field__error" id="confirm-password-error" role="alert">
                {fieldErrors.confirmation}
              </p>
            )}
          </div>

          <button className="auth-submit" type="submit" disabled={submitting}>
            {submitting ? 'Saving…' : 'Change password'}
          </button>
        </form>

        <p className="auth-card__footnote">
          Changing the password signs this account out everywhere.{' '}
          <button
            type="button"
            className="auth-link"
            onClick={() => {
              void logout()
            }}
          >
            Sign out instead
          </button>
        </p>
      </div>
    </main>
  )
}

export default ChangePasswordPage
