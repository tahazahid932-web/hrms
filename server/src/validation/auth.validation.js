import { ValidationError } from '../utils/AppError.js'
import { PASSWORD_MAX_LENGTH, checkPasswordPolicy } from '../utils/password.js'
import { validatePayload } from './common.js'

/**
 * Validation for the authentication endpoints and service boundaries.
 *
 * Passwords are never trimmed: a leading or trailing space is part of a passphrase.
 */

const PASSWORD_FIELD = {
  type: 'string',
  required: true,
  max: PASSWORD_MAX_LENGTH,
  trim: false,
}

export const LOGIN_RULES = {
  email: { type: 'string', required: true, max: 160 },
  password: { ...PASSWORD_FIELD },
}

export const CHANGE_PASSWORD_RULES = {
  currentPassword: { ...PASSWORD_FIELD },
  newPassword: { ...PASSWORD_FIELD },
}

export const ADMIN_RESET_RULES = {
  userId: { type: 'uuid', required: true },
  newPassword: { ...PASSWORD_FIELD },
}

/**
 * Enforce the approved password policy (D-19) and return the value.
 *
 * @param {unknown} password
 * @param {string} field
 * @returns {string}
 * @throws {ValidationError}
 */
export function assertPasswordPolicy(password, field) {
  const result = checkPasswordPolicy(password)
  if (!result.ok) {
    throw new ValidationError('Validation failed', [{ field, message: result.message }])
  }
  return result.value
}

/** @returns {{ email: string, password: string }} */
export function validateLogin(payload) {
  const values = validatePayload(payload, LOGIN_RULES)
  return { email: values.email.toLowerCase(), password: values.password }
}

/** @returns {{ currentPassword: string, newPassword: string }} */
export function validateChangePassword(payload) {
  const values = validatePayload(payload, CHANGE_PASSWORD_RULES)
  assertPasswordPolicy(values.newPassword, 'newPassword')
  return { currentPassword: values.currentPassword, newPassword: values.newPassword }
}

/** @returns {{ userId: string, newPassword: string }} */
export function validateAdminReset(payload) {
  const values = validatePayload(payload, ADMIN_RESET_RULES)
  assertPasswordPolicy(values.newPassword, 'newPassword')
  return { userId: values.userId, newPassword: values.newPassword }
}
