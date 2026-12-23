/**
 * One translation from an API error to what a screen shows.
 *
 * The API sends `{ success: false, message, details? }` and no error code, so the decision is made
 * on the HTTP status (mapping document §2). Every screen that renders a failure goes through this
 * function, which is why the same 403 reads the same way in every module.
 *
 * `retryable` is a promise to the user: it is true only when sending the same request again can
 * plausibly succeed. A 403 retried is still a 403, so it is false.
 */

/** @typedef {{ tone: 'danger'|'warning'|'info', title: string, message: string, retryable: boolean, signInRequired: boolean }} FailureDescription */

export const SIGN_IN_REQUIRED = 'SIGN_IN_REQUIRED'

/**
 * @param {unknown} error
 * @returns {FailureDescription}
 */
export function describeFailure(error) {
  const status = typeof error?.status === 'number' ? error.status : 0
  const serverMessage = typeof error?.message === 'string' ? error.message.trim() : ''

  if (status === 400) {
    return {
      tone: 'danger',
      title: 'Check the details',
      message: serverMessage || 'Some of the values were not accepted. Correct them and try again.',
      retryable: false,
      signInRequired: false,
    }
  }

  if (status === 401) {
    return {
      tone: 'warning',
      title: 'Your session has ended',
      message: 'Sign in again to continue. Nothing you entered has been saved.',
      retryable: false,
      signInRequired: true,
    }
  }

  if (status === 403) {
    return {
      tone: 'warning',
      title: 'Not permitted',
      message:
        serverMessage ||
        'Your account is not allowed to do this. Ask an administrator if you believe it should be.',
      retryable: false,
      signInRequired: false,
    }
  }

  if (status === 404) {
    return {
      tone: 'info',
      title: 'Not found',
      message: serverMessage || 'The record does not exist, or it is outside the part of the organisation you can reach.',
      retryable: false,
      signInRequired: false,
    }
  }

  if (status === 409) {
    return {
      tone: 'warning',
      title: 'Cannot continue',
      message: serverMessage || 'The record changed while you were working on it. Reload and try again.',
      retryable: false,
      signInRequired: false,
    }
  }

  if (status === 422) {
    return {
      tone: 'danger',
      title: 'Rule not satisfied',
      message: serverMessage || 'The request breaks a business rule. Read the message and adjust it.',
      retryable: false,
      signInRequired: false,
    }
  }

  if (status === 429) {
    return {
      tone: 'warning',
      title: 'Too many attempts',
      message: serverMessage || 'Wait a moment before trying again.',
      retryable: false,
      signInRequired: false,
    }
  }

  if (status === 503) {
    return {
      tone: 'danger',
      title: 'Service unavailable',
      message: serverMessage || 'The service is temporarily unavailable. Try again shortly.',
      retryable: true,
      signInRequired: false,
    }
  }

  if (status === 0) {
    return {
      tone: 'danger',
      title: 'Cannot reach the service',
      message: serverMessage || 'Check your connection and try again.',
      retryable: true,
      signInRequired: false,
    }
  }

  return {
    tone: 'danger',
    title: 'Something went wrong',
    message: serverMessage || 'The request failed. Try again, and contact an administrator if it keeps failing.',
    retryable: true,
    signInRequired: false,
  }
}

/**
 * Per-field messages from the API's `details` array.
 *
 * The field names are the request body's names, which is why a form can spread the result straight
 * onto its inputs. A detail without a field is ignored here: it belongs in the summary message,
 * which the envelope already carries.
 *
 * @param {unknown} error
 * @returns {Record<string, string>}
 */
export function fieldErrorsFrom(error) {
  const details = Array.isArray(error?.details) ? error.details : []
  const errors = {}

  for (const detail of details) {
    const field = typeof detail?.field === 'string' ? detail.field.trim() : ''
    const message = typeof detail?.message === 'string' ? detail.message.trim() : ''
    if (field === '' || message === '') continue
    if (errors[field] === undefined) errors[field] = message
  }

  return errors
}

/** True when a failure means the session is gone and the guards should take over. */
export function isSessionEnded(error) {
  return error?.status === 401
}
