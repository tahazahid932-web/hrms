/**
 * Centralised redaction for audit payloads.
 *
 * `core_audit_log.before_data` and `after_data` are immutable once written, so a secret
 * that reaches them cannot be removed afterwards. Every writer must therefore pass its
 * payload through `redactForAudit` before persisting it (BR-56, architecture section 12).
 *
 * Policy: a key is redacted when its normalised name matches a secret or an identifier
 * rule, whatever the value's type. The mask is a fixed `***` rather than a partial mask,
 * because a partial mask still discloses length, prefix or format.
 *
 * This module is a pure function with no logging and no dependencies. It never returns
 * the original object, so callers cannot accidentally persist unredacted data by keeping
 * a reference.
 */

export const REDACTED = '***'

const MAX_DEPTH_MARKER = '[max depth]'
const CIRCULAR_MARKER = '[circular]'
const BINARY_MARKER = '[binary]'

/** Credentials and cryptographic material. Compared against the normalised key. */
const SECRET_KEYS = new Set([
  'password',
  'passwd',
  'pwd',
  'passwordhash',
  'passworddigest',
  'salt',
  'secret',
  'secretkey',
  'clientsecret',
  'apikey',
  'accesskey',
  'accesskeyid',
  'privatekey',
  'encryptionkey',
  'masterkey',
  'signingkey',
  'token',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'authtoken',
  'sessiontoken',
  'tokenhash',
  'authorization',
  'cookie',
  'setcookie',
  'credential',
  'credentials',
  'pin',
  'cvv',
  'cvc',
  'otp',
  'otpcode',
  'mfasecret',
])

/** Suffixes that make a key a secret, so `newPassword` and `temporaryPassword` match. */
const SECRET_SUFFIXES = [
  'password',
  'passwd',
  'pwd',
  'secret',
  'token',
  'tokens',
  'apikey',
  'privatekey',
  'encryptionkey',
  'credential',
  'credentials',
  'cookie',
  'mfasecret',
]

/** Personal and financial identifiers that must not be readable in an audit diff. */
const IDENTIFIER_KEYS = new Set([
  'taxidentifier',
  'taxid',
  'tin',
  'accountnumber',
  'accountno',
  'bankaccount',
  'bankaccountnumber',
  'iban',
  'socialsecuritynumber',
  'ssn',
  'nationalid',
  'nationalidnumber',
  'identitynumber',
  'idnumber',
  'passportnumber',
  'documentnumber',
  'cardnumber',
  'creditcardnumber',
  'debitcardnumber',
  'routingnumber',
  'sortcode',
  'bankcode',
])

const IDENTIFIER_SUFFIXES = [
  'accountnumber',
  'taxidentifier',
  'socialsecuritynumber',
  'nationalid',
  'nationalidnumber',
  'idnumber',
  'passportnumber',
  'documentnumber',
  'cardnumber',
  'routingnumber',
]

/** Suffixes that mark a column as ciphertext, so the base name is matched instead. */
const CIPHERTEXT_SUFFIXES = ['encrypted', 'ciphertext']

function normaliseKey(key) {
  return String(key)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

function baseKey(key) {
  const normalised = normaliseKey(key)
  for (const suffix of CIPHERTEXT_SUFFIXES) {
    if (normalised.length > suffix.length && normalised.endsWith(suffix)) {
      return normalised.slice(0, -suffix.length)
    }
  }
  return normalised
}

function matches(name, keys, suffixes) {
  if (keys.has(name)) return true
  return suffixes.some((suffix) => name.length >= suffix.length && name.endsWith(suffix))
}

/**
 * True when the key holds a credential or a sensitive identifier.
 * @param {string} key
 * @returns {boolean}
 */
export function isSensitiveKey(key) {
  const name = baseKey(key)
  if (name === '') return false
  return (
    matches(name, SECRET_KEYS, SECRET_SUFFIXES) ||
    matches(name, IDENTIFIER_KEYS, IDENTIFIER_SUFFIXES)
  )
}

function isPlainObject(value) {
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isBinary(value) {
  return (
    value instanceof Uint8Array ||
    (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) ||
    value instanceof ArrayBuffer
  )
}

function walk(value, depth, ancestors, maxDepth, mask) {
  if (value === null || value === undefined) return value

  const type = typeof value
  if (type === 'string' || type === 'number' || type === 'boolean') return value
  if (type === 'bigint') return value.toString()
  if (type === 'function' || type === 'symbol') return undefined
  if (depth > maxDepth) return MAX_DEPTH_MARKER

  if (value instanceof Date) return new Date(value.getTime())
  if (isBinary(value)) return BINARY_MARKER

  if (ancestors.has(value)) return CIRCULAR_MARKER
  ancestors.add(value)

  try {
    if (Array.isArray(value)) {
      return value.map((item) => walk(item, depth + 1, ancestors, maxDepth, mask))
    }

    if (!isPlainObject(value)) return String(value)

    const result = {}
    for (const [key, nested] of Object.entries(value)) {
      result[key] = isSensitiveKey(key)
        ? mask
        : walk(nested, depth + 1, ancestors, maxDepth, mask)
    }
    return result
  } finally {
    ancestors.delete(value)
  }
}

/**
 * Return a redacted deep copy of an audit payload.
 *
 * Plain objects and arrays are copied recursively; `Date` is cloned, binary values become
 * `[binary]`, circular references become `[circular]` and anything deeper than `maxDepth`
 * becomes `[max depth]`. The input is never modified.
 *
 * @param {unknown} value payload to redact
 * @param {{ maxDepth?: number, mask?: string }} [options]
 * @returns {unknown}
 */
export function redactForAudit(value, options = {}) {
  const { maxDepth = 12, mask = REDACTED } = options
  return walk(value, 0, new WeakSet(), maxDepth, mask)
}
