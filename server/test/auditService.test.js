import assert from 'node:assert/strict'
import test from 'node:test'
import { AuditWriteError, createAuditService } from '../src/services/audit.service.js'
import { ValidationError } from '../src/utils/AppError.js'
import { createFakeDb } from './support/fakeDb.js'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const ENTITY_ID = '22222222-2222-4222-8222-222222222222'
const REQUEST_ID = '33333333-3333-4333-8333-333333333333'
const AI_EXECUTION_ID = '44444444-4444-4444-8444-444444444444'

function baseEvent(overrides = {}) {
  return {
    actorType: 'USER',
    actorUserId: USER_ID,
    action: 'UPDATE',
    module: 'HR',
    entityType: 'hr_employee',
    entityId: ENTITY_ID,
    ...overrides,
  }
}

function serviceWith(seed = {}) {
  const db = createFakeDb({ seed })
  let clientRequests = 0
  const service = createAuditService({
    getDb: () => {
      clientRequests += 1
      return db
    },
  })
  return { db, service, clientRequests: () => clientRequests }
}

async function expectValidationError(promise, field) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof ValidationError, `expected ValidationError, got ${error?.name}`)
    assert.equal(error.statusCode, 400)
    assert.ok(Array.isArray(error.details))
    assert.ok(
      error.details.some((detail) => detail.field === field),
      `expected an error on "${field}", got ${JSON.stringify(error.details)}`,
    )
    return true
  })
}

test('records a valid user event with every supported field', async () => {
  const { db, service } = serviceWith()

  const result = await service.record(
    baseEvent({
      beforeData: { firstName: 'Ada', departmentId: 'dept-1' },
      afterData: { firstName: 'Ada Lovelace', departmentId: 'dept-2' },
      changedFields: ['firstName', 'departmentId'],
      reason: 'Correction after transfer approval',
      ipAddress: '203.0.113.7',
      userAgent: 'Mozilla/5.0 (test)',
      requestId: REQUEST_ID,
      aiExecutionId: AI_EXECUTION_ID,
    }),
  )

  const [stored] = db.$store.auditLog
  assert.equal(db.$store.auditLog.length, 1)
  assert.equal(stored.actorType, 'USER')
  assert.equal(stored.actorUserId, USER_ID)
  assert.equal(stored.action, 'UPDATE')
  assert.equal(stored.module, 'HR')
  assert.equal(stored.entityType, 'hr_employee')
  assert.equal(stored.entityId, ENTITY_ID)
  assert.deepEqual(stored.changedFields, ['firstName', 'departmentId'])
  assert.equal(stored.reason, 'Correction after transfer approval')
  assert.equal(stored.ipAddress, '203.0.113.7')
  assert.equal(stored.userAgent, 'Mozilla/5.0 (test)')
  assert.equal(stored.requestId, REQUEST_ID)
  assert.equal(stored.aiExecutionId, AI_EXECUTION_ID)
  assert.deepEqual(stored.afterData, { firstName: 'Ada Lovelace', departmentId: 'dept-2' })

  assert.equal(result.actorUserId, USER_ID)
  assert.equal(result.entityId, ENTITY_ID)
  assert.equal(result.beforeData, undefined, 'the returned row carries no payload')
  assert.equal(result.afterData, undefined, 'the returned row carries no payload')
})

test('defaults changedFields to an empty array and nullable columns to null', async () => {
  const { db, service } = serviceWith()

  await service.record(baseEvent())

  const [stored] = db.$store.auditLog
  assert.deepEqual(stored.changedFields, [])
  assert.equal(stored.reason, null)
  assert.equal(stored.ipAddress, null)
  assert.equal(stored.userAgent, null)
  assert.equal(stored.requestId, null)
  assert.equal(stored.aiExecutionId, null)
  assert.equal(stored.beforeData, null)
  assert.equal(stored.afterData, null)
  assert.equal(
    Object.hasOwn(stored, 'occurredAt'),
    false,
    'occurredAt is left to the database default and is never caller-supplied',
  )
})

test('rejects an unknown actor type', async () => {
  const { db, service } = serviceWith()

  await expectValidationError(service.record(baseEvent({ actorType: 'ROBOT' })), 'actorType')
  assert.equal(db.$store.auditLog.length, 0)
})

test('rejects an unknown action and an unknown module', async () => {
  const { db, service } = serviceWith()

  await expectValidationError(service.record(baseEvent({ action: 'PURGE' })), 'action')
  await expectValidationError(service.record(baseEvent({ module: 'PAYROLL_V2' })), 'module')
  assert.equal(db.$store.auditLog.length, 0)
})

test('rejects a missing, malformed or database-filled field', async () => {
  const { service } = serviceWith()

  await expectValidationError(service.record(baseEvent({ entityId: 'not-a-uuid' })), 'entityId')
  await expectValidationError(service.record(baseEvent({ requestId: 'trace-42' })), 'requestId')
  await expectValidationError(service.record(baseEvent({ actorUserId: undefined })), 'actorUserId')
  await expectValidationError(service.record(baseEvent({ entityType: 'x'.repeat(65) })), 'entityType')
  await expectValidationError(service.record(baseEvent({ reason: 'x'.repeat(501) })), 'reason')
  await expectValidationError(service.record(baseEvent({ userAgent: 'x'.repeat(301) })), 'userAgent')
  await expectValidationError(service.record(baseEvent({ ipAddress: 'not-an-ip' })), 'ipAddress')

  // Columns the database owns cannot be supplied, so an audit row cannot be backdated.
  await expectValidationError(service.record(baseEvent({ occurredAt: new Date() })), 'occurredAt')
  await expectValidationError(service.record(baseEvent({ id: ENTITY_ID })), 'id')
})

test('requires an actor user id for a USER actor', async () => {
  const { service } = serviceWith()

  await expectValidationError(service.record(baseEvent({ actorUserId: null })), 'actorUserId')
})

test('refuses a user principal on a non-USER actor', async () => {
  const { db, service } = serviceWith()

  await expectValidationError(
    service.record(baseEvent({ actorType: 'SYSTEM', actorUserId: USER_ID })),
    'actorUserId',
  )
  await expectValidationError(
    service.record(baseEvent({ actorType: 'AI_ASSISTANT', actorUserId: USER_ID })),
    'actorUserId',
  )
  await expectValidationError(
    service.record(baseEvent({ actorType: 'INTEGRATION', actorUserId: USER_ID })),
    'actorUserId',
  )
  assert.equal(db.$store.auditLog.length, 0)
})

test('an AI actor can record activity but can never be an approving user', async () => {
  const { db, service } = serviceWith()

  await expectValidationError(
    service.record(
      baseEvent({ actorType: 'AI_ASSISTANT', actorUserId: null, action: 'APPROVE' }),
    ),
    'action',
  )

  const result = await service.record(
    baseEvent({
      actorType: 'AI_ASSISTANT',
      actorUserId: null,
      action: 'AI_ACTION_BLOCKED',
      module: 'AI',
      entityType: 'leave_application',
      reason: 'Approval is not permitted for an AI actor',
    }),
  )

  assert.equal(result.actorUserId, null)
  assert.equal(result.actorType, 'AI_ASSISTANT')
  assert.equal(result.action, 'AI_ACTION_BLOCKED')
})

test('accepts SYSTEM and INTEGRATION actors without a user principal', async () => {
  const { db, service } = serviceWith()

  await service.record(baseEvent({ actorType: 'SYSTEM', actorUserId: null, action: 'CREATE' }))
  await service.record(baseEvent({ actorType: 'INTEGRATION', actorUserId: null, action: 'EXPORT' }))

  assert.equal(db.$store.auditLog.length, 2)
  for (const row of db.$store.auditLog) {
    assert.equal(row.actorUserId, null, 'no fake user id is created for a machine actor')
  }
})

test('stores null when before and after data are null or absent', async () => {
  const { db, service } = serviceWith()

  await service.record(baseEvent({ beforeData: null, afterData: null }))
  await service.record(baseEvent())

  for (const row of db.$store.auditLog) {
    assert.equal(row.beforeData, null)
    assert.equal(row.afterData, null)
  }
})

test('redacts nested secrets in before and after data', async () => {
  const { db, service } = serviceWith()

  await service.record(
    baseEvent({
      beforeData: {
        email: 'ada@example.com',
        security: { password: 'hunter2', passwordHash: '$argon2id$v=19$hash', mfaSecret: 'JBSWY3DP' },
        bankAccountNumber: '1234567890',
      },
      afterData: {
        email: 'ada.l@example.com',
        security: { password: 'new-secret', nested: { refreshToken: 'rt-123' } },
        apiKey: 'ak_live_123',
      },
    }),
  )

  const [stored] = db.$store.auditLog
  assert.equal(stored.beforeData.email, 'ada@example.com', 'non-secret values survive')
  assert.equal(stored.beforeData.security.password, '***')
  assert.equal(stored.beforeData.security.passwordHash, '***')
  assert.equal(stored.beforeData.security.mfaSecret, '***')
  assert.equal(stored.beforeData.bankAccountNumber, '***')
  assert.equal(stored.afterData.email, 'ada.l@example.com')
  assert.equal(stored.afterData.security.password, '***')
  assert.equal(stored.afterData.security.nested.refreshToken, '***')
  assert.equal(stored.afterData.apiKey, '***')
})

test('redacts secrets inside arrays', async () => {
  const { db, service } = serviceWith()

  await service.record(
    baseEvent({
      beforeData: [
        { label: 'primary', token: 'session-abc' },
        { label: 'backup', credentials: { secret: 'shh' } },
      ],
      afterData: [{ label: 'primary', tokenHash: 'deadbeef' }],
    }),
  )

  const [stored] = db.$store.auditLog
  assert.equal(stored.beforeData[0].label, 'primary')
  assert.equal(stored.beforeData[0].token, '***')
  assert.equal(stored.beforeData[1].credentials, '***')
  assert.equal(stored.afterData[0].tokenHash, '***')
})

test('never mutates the caller-owned payload', async () => {
  const { service } = serviceWith()

  const beforeData = {
    email: 'ada@example.com',
    security: { password: 'hunter2' },
    history: [{ token: 'session-abc' }],
  }
  const afterData = { email: 'ada.l@example.com', security: { password: 'new-secret' } }
  const event = baseEvent({ beforeData, afterData, changedFields: ['email'] })
  const snapshot = structuredClone({ beforeData, afterData })

  await service.record(event)

  assert.deepEqual({ beforeData, afterData }, snapshot)
  assert.equal(beforeData.security.password, 'hunter2')
  assert.equal(event.changedFields.length, 1)
})

test('a caller cannot disable redaction', async () => {
  const { db, service } = serviceWith()

  await expectValidationError(service.record(baseEvent({ redact: false })), 'redact')
  await expectValidationError(service.record(baseEvent({ skipRedaction: true })), 'skipRedaction')
  await expectValidationError(service.record(baseEvent({ raw: true })), 'raw')
  assert.equal(db.$store.auditLog.length, 0)
})

test('writes through a supplied transaction client without starting another one', async () => {
  const { db, service, clientRequests } = serviceWith()

  await db.$transaction(async (tx) => {
    await service.record(baseEvent(), { db: tx })
  })

  assert.equal(db.$store.auditLog.length, 1)
  assert.equal(db.transactionCount, 1, 'only the caller opened a transaction')
  assert.equal(clientRequests(), 0, 'the shared client is not consulted in transaction mode')
})

test('uses the shared client for a standalone event', async () => {
  const { db, service, clientRequests } = serviceWith()

  await service.record(baseEvent())

  assert.equal(db.$store.auditLog.length, 1)
  assert.equal(clientRequests(), 1)
  assert.equal(db.transactionCount, 0, 'a standalone insert opens no transaction')
})

test('propagates an audit write failure with a safe message', async () => {
  const failing = {
    auditLog: {
      async create() {
        throw new Error('insert failed: postgresql://user:secret@db:5432/systems_workforce')
      },
    },
  }
  const service = createAuditService({ getDb: () => failing })

  await assert.rejects(service.record(baseEvent()), (error) => {
    assert.ok(error instanceof AuditWriteError)
    assert.equal(error.name, 'AuditWriteError')
    assert.equal(error.statusCode, 500)
    assert.equal(error.isOperational, false)
    assert.equal(error.code, 'AUDIT_WRITE_FAILED')
    assert.equal(error.message, 'Audit write failed')
    assert.doesNotMatch(error.message, /postgresql:\/\//)
    assert.match(error.cause.message, /insert failed/, 'the cause is kept for server logs')
    return true
  })
})

test('does not attempt a second audit write when the first fails', async () => {
  let attempts = 0
  const failing = {
    auditLog: {
      async create() {
        attempts += 1
        throw new Error('insert failed')
      },
    },
  }
  const service = createAuditService({ getDb: () => failing })

  await assert.rejects(service.record(baseEvent()), AuditWriteError)

  assert.equal(attempts, 1, 'a failed audit is not itself audited')
})

test('persists no raw password, token or MFA secret', async () => {
  const { db, service } = serviceWith()
  const secrets = [
    'hunter2-correct-horse',
    '$argon2id$v=19$m=65536,t=3,p=4$abc$def',
    'reset-token-123',
    'session-token-456',
    'refresh-token-789',
    'JBSWY3DPEHPK3PXP',
    'ak_live_abcdef',
  ]

  await service.record(
    baseEvent({
      beforeData: {
        password: secrets[0],
        passwordHash: secrets[1],
        resetToken: secrets[2],
        sessionToken: secrets[3],
        refreshToken: secrets[4],
        mfaSecret: secrets[5],
        apiKey: secrets[6],
        nested: { credentials: { password: secrets[0] } },
      },
      afterData: { password: secrets[0] },
    }),
  )

  const [stored] = db.$store.auditLog
  const persisted = JSON.stringify(stored)

  for (const secret of secrets) {
    assert.equal(persisted.includes(secret), false, `persisted audit row leaked "${secret}"`)
  }
})

test('an unconfigured database surfaces as a configuration error, not an audit failure', async () => {
  const configurationError = new Error('Database access is not configured')
  configurationError.name = 'DatabaseConfigurationError'
  const service = createAuditService({
    getDb: () => {
      throw configurationError
    },
  })

  await assert.rejects(service.record(baseEvent()), (error) => {
    assert.equal(error, configurationError, 'the original error is not wrapped')
    return true
  })
})

test('rejects a payload that is not a plain object', async () => {
  const { service } = serviceWith()

  await assert.rejects(service.record(null), ValidationError)
  await assert.rejects(service.record('audit'), ValidationError)
})

test('validates changedFields entries', async () => {
  const { db, service } = serviceWith()

  await expectValidationError(service.record(baseEvent({ changedFields: 'email' })), 'changedFields')
  await expectValidationError(
    service.record(baseEvent({ changedFields: ['email', 42] })),
    'changedFields',
  )
  await expectValidationError(
    service.record(baseEvent({ changedFields: ['email', ''] })),
    'changedFields',
  )

  await service.record(baseEvent({ changedFields: [' email ', 'departmentId'] }))
  assert.deepEqual(db.$store.auditLog[0].changedFields, ['email', 'departmentId'])
})
