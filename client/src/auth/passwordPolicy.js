/**
 * The password policy the client shows before a request is sent.
 *
 * It mirrors the backend rule (A2: 15 to 128 characters, no composition requirement) so the user
 * learns what is wrong while typing. The server enforces the same rule and its answer is the
 * authority; this copy exists only to avoid a round trip for an obvious mistake.
 */

export const PASSWORD_MIN_LENGTH = 15
export const PASSWORD_MAX_LENGTH = 128

export const PASSWORD_REQUIREMENTS = Object.freeze([
  `At least ${PASSWORD_MIN_LENGTH} characters`,
  `At most ${PASSWORD_MAX_LENGTH} characters`,
  'A phrase you do not use anywhere else',
])

/**
 * @param {string} password
 * @returns {string[]} human-readable problems; an empty array means the policy is satisfied
 */
export function passwordProblems(password) {
  if (typeof password !== 'string' || password === '') return ['Enter a new password']
  if (password.length < PASSWORD_MIN_LENGTH) {
    return [`Use at least ${PASSWORD_MIN_LENGTH} characters`]
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return [`Use at most ${PASSWORD_MAX_LENGTH} characters`]
  }
  if (password.trim() === '') return ['Use at least one character that is not a space']
  return []
}
