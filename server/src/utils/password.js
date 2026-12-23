import { Algorithm, Version, hash, verify } from '@node-rs/argon2'

/**
 * Argon2id password hashing (BR-08, D-19).
 *
 * `@node-rs/argon2` is the approved implementation: a NAPI binding with prebuilt binaries, so
 * no compiler or build step is required on the deployment host. The parameters below follow the
 * OWASP Argon2id recommendation (19 MiB, two passes, one lane) and are recorded in the hash, so
 * a later change can be rolled out by rehashing on next login rather than by invalidating every
 * credential.
 */

/** Minimum length from D-19. Composition rules are deliberately absent. */
export const PASSWORD_MIN_LENGTH = 15

/** Upper bound only to bound hashing cost; a passphrase of 128 characters is ample. */
export const PASSWORD_MAX_LENGTH = 128

export const ARGON2_OPTIONS = Object.freeze({
  algorithm: Algorithm.Argon2id,
  version: Version.V0x13,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
})

/**
 * A hash of a random throwaway string, verified against when an email matches no account so a
 * failed login costs the same wall-clock time either way. It protects no secret.
 */
const TIMING_EQUALISATION_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$mVIvbo/kUbL+U0DQLKE3sA$TSUL00eZuZ4t6+uJdtssYAPRNNvj/bJHHFvllLFOl6k'

/**
 * Hash a password for `auth_user.password_hash`.
 *
 * @param {string} password
 * @returns {Promise<string>} a PHC string beginning `$argon2id$v=19$`
 */
export async function hashPassword(password) {
  return hash(password, ARGON2_OPTIONS)
}

/**
 * Verify a password against a stored hash.
 *
 * Returns `false` for a malformed or foreign hash instead of throwing: a corrupted column value
 * must read as "wrong password", not as a server error that tells an attacker the account exists.
 *
 * @param {string} passwordHash
 * @param {string} password
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(passwordHash, password) {
  if (typeof passwordHash !== 'string' || passwordHash === '') return false
  if (typeof password !== 'string') return false

  try {
    return await verify(passwordHash, password)
  } catch {
    return false
  }
}

/**
 * Burn the same work as a real verification when no account matched.
 * Always resolves; the result is meaningless.
 */
export async function verifyAgainstTimingHash(password) {
  await verifyPassword(TIMING_EQUALISATION_HASH, typeof password === 'string' ? password : '')
}

/**
 * Check a candidate password against the approved policy.
 *
 * @param {unknown} password
 * @returns {{ ok: true, value: string } | { ok: false, message: string }}
 */
export function checkPasswordPolicy(password) {
  if (typeof password !== 'string') return { ok: false, message: 'must be a string' }
  if (password.length < PASSWORD_MIN_LENGTH) {
    return { ok: false, message: `must be at least ${PASSWORD_MIN_LENGTH} characters` }
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return { ok: false, message: `must be at most ${PASSWORD_MAX_LENGTH} characters` }
  }
  if (password.trim() === '') return { ok: false, message: 'must contain a non-space character' }

  return { ok: true, value: password }
}
