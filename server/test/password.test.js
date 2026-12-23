import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  checkPasswordPolicy,
  hashPassword,
  verifyAgainstTimingHash,
  verifyPassword,
} from '../src/utils/password.js'

test('accepts a long passphrase with spaces', () => {
  const result = checkPasswordPolicy('correct horse battery staple')
  assert.equal(result.ok, true)
  assert.equal(result.value, 'correct horse battery staple')
})

test('rejects a password shorter than the minimum', () => {
  const short = 'x'.repeat(PASSWORD_MIN_LENGTH - 1)
  const result = checkPasswordPolicy(short)
  assert.equal(result.ok, false)
  assert.match(result.message, /at least 15 characters/)
})

test('accepts exactly the minimum length and rejects anything above the maximum', () => {
  assert.equal(checkPasswordPolicy('x'.repeat(PASSWORD_MIN_LENGTH)).ok, true)
  assert.equal(checkPasswordPolicy('x'.repeat(PASSWORD_MAX_LENGTH)).ok, true)
  assert.equal(checkPasswordPolicy('x'.repeat(PASSWORD_MAX_LENGTH + 1)).ok, false)
})

test('rejects a value that is only spaces and a non-string', () => {
  assert.equal(checkPasswordPolicy('               ').ok, false)
  assert.equal(checkPasswordPolicy(undefined).ok, false)
  assert.equal(checkPasswordPolicy(12345678901234567).ok, false)
})

test('hashes with Argon2id and verifies the password', async () => {
  const passwordHash = await hashPassword('correct horse battery staple')

  assert.match(passwordHash, /^\$argon2id\$v=19\$/)
  assert.equal(passwordHash.includes('correct horse'), false)
  assert.equal(await verifyPassword(passwordHash, 'correct horse battery staple'), true)
  assert.equal(await verifyPassword(passwordHash, 'correct horse battery stapl'), false)
})

test('two hashes of the same password differ', async () => {
  const first = await hashPassword('correct horse battery staple')
  const second = await hashPassword('correct horse battery staple')

  assert.notEqual(first, second, 'each hash carries its own salt')
})

test('a malformed hash reads as a failed verification instead of throwing', async () => {
  assert.equal(await verifyPassword('not-a-hash', 'anything'), false)
  assert.equal(await verifyPassword('', 'anything'), false)
  assert.equal(await verifyPassword(undefined, 'anything'), false)
})

test('the timing equalisation helper never throws', async () => {
  await verifyAgainstTimingHash('whatever')
  await verifyAgainstTimingHash(undefined)
})
