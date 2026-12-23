import assert from 'node:assert/strict'
import test from 'node:test'
import { REDACTED, isSensitiveKey, redactForAudit } from '../src/utils/auditRedaction.js'

test('redacts credentials at the top level', () => {
  const result = redactForAudit({
    password: 'hunter2',
    passwordHash: '$2b$12$abcdefghijklmnopqrstuv',
    apiKey: 'sk-live-123',
    accessToken: 'eyJhbGciOi',
    refreshToken: 'rt-456',
    clientSecret: 'shhh',
    mfaSecretEncrypted: Buffer.from('seed'),
  })

  for (const value of Object.values(result)) assert.equal(value, REDACTED)
})

test('redacts personal and financial identifiers', () => {
  const result = redactForAudit({
    taxIdentifier: '1234567-8',
    taxIdentifierEncrypted: Buffer.from('cipher'),
    accountNumberEncrypted: Buffer.from('cipher'),
    ibanCiphertext: Buffer.from('cipher'),
    socialSecurityNumber: '123-45-6789',
    nationalIdNumber: '35202-1234567-1',
    passportNumber: 'AB1234567',
    documentNumber: 'DOC-9911',
    cardNumber: '4111111111111111',
  })

  for (const value of Object.values(result)) assert.equal(value, REDACTED)
})

test('preserves values that are not sensitive', () => {
  const payload = {
    email: 'a.hassan@systems.example',
    firstName: 'Ayesha',
    status: 'ACTIVE',
    isActive: true,
    mfaEnabled: true,
    passwordChangedAt: '2026-01-01T00:00:00.000Z',
    tokenCount: 3,
    employeeNumber: 'EMP-0412',
    bankName: 'Example Bank',
  }

  assert.deepEqual(redactForAudit(payload), payload)
})

test('redacts nested objects and arrays without changing structure', () => {
  const result = redactForAudit({
    employee: {
      firstName: 'Ayesha',
      payroll: { iban: 'PK00TEST', bankName: 'Example Bank' },
      documents: [
        { documentNumber: 'DOC-1', type: 'PASSPORT' },
        { documentNumber: 'DOC-2', type: 'NATIONAL_ID' },
      ],
    },
  })

  assert.equal(result.employee.firstName, 'Ayesha')
  assert.equal(result.employee.payroll.iban, REDACTED)
  assert.equal(result.employee.payroll.bankName, 'Example Bank')
  assert.equal(result.employee.documents.length, 2)
  assert.equal(result.employee.documents[0].documentNumber, REDACTED)
  assert.equal(result.employee.documents[1].type, 'NATIONAL_ID')
})

test('does not modify the original payload', () => {
  const payload = {
    employee: { firstName: 'Ayesha', password: 'hunter2' },
    documents: [{ documentNumber: 'DOC-1' }],
  }
  const snapshot = structuredClone(payload)

  const result = redactForAudit(payload)

  assert.deepEqual(payload, snapshot)
  assert.notEqual(result.employee, payload.employee)
  assert.notEqual(result.documents, payload.documents)
})

test('handles null, undefined, primitives and empty containers', () => {
  assert.equal(redactForAudit(null), null)
  assert.equal(redactForAudit(undefined), undefined)
  assert.equal(redactForAudit('text'), 'text')
  assert.equal(redactForAudit(42), 42)
  assert.equal(redactForAudit(true), true)
  assert.equal(redactForAudit(10n), '10')
  assert.deepEqual(redactForAudit({}), {})
  assert.deepEqual(redactForAudit([]), [])

  const mixed = redactForAudit({ a: null, b: undefined, c: [null, 1, 'x'] })
  assert.deepEqual(mixed, { a: null, b: undefined, c: [null, 1, 'x'] })
})

test('redacts regardless of key casing and separators', () => {
  const result = redactForAudit({
    PASSWORD: 'a',
    password_hash: 'b',
    'x-api-key': 'c',
    ApiKey: 'd',
    newPassword: 'e',
    confirmPassword: 'f',
    temporarySecret: 'g',
  })

  for (const value of Object.values(result)) assert.equal(value, REDACTED)
})

test('stops at the depth limit instead of recursing forever', () => {
  let payload = { leaf: 'deep' }
  for (let index = 0; index < 20; index += 1) payload = { nested: payload }

  const serialised = JSON.stringify(redactForAudit(payload, { maxDepth: 3 }))
  assert.ok(serialised.includes('[max depth]'))
  assert.ok(!serialised.includes('deep'))
})

test('marks circular references and keeps shared references intact', () => {
  const node = { name: 'root' }
  node.self = node

  const circular = redactForAudit(node)
  assert.equal(circular.self, '[circular]')
  assert.equal(circular.name, 'root')

  const shared = { value: 1 }
  const result = redactForAudit({ left: shared, right: shared })
  assert.deepEqual(result.left, { value: 1 })
  assert.deepEqual(result.right, { value: 1 })
})

test('marks binary values and clones dates', () => {
  const when = new Date('2026-12-21T10:00:00.000Z')
  const result = redactForAudit({ blob: Buffer.from('raw'), when, mfaSecret: Buffer.from('x') })

  assert.equal(result.blob, '[binary]')
  assert.equal(result.mfaSecret, REDACTED)
  assert.ok(result.when instanceof Date)
  assert.equal(result.when.getTime(), when.getTime())
  assert.notEqual(result.when, when)
})

test('accepts a custom mask', () => {
  assert.deepEqual(redactForAudit({ password: 'x' }, { mask: '[hidden]' }), { password: '[hidden]' })
})

test('classifies keys consistently', () => {
  for (const key of ['password', 'passwordHash', 'apiKey', 'refresh_token', 'mfaSecret', 'iban']) {
    assert.equal(isSensitiveKey(key), true, key)
  }
  for (const key of ['email', 'firstName', 'mfaEnabled', 'tokenCount', 'employeeNumber']) {
    assert.equal(isSensitiveKey(key), false, key)
  }
})
