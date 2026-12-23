import assert from 'node:assert/strict'
import test from 'node:test'
import { AuditWriteError, createAuditService } from '../src/services/audit.service.js'
import {
  AuthenticationError,
  LOCKOUT_DURATION_MS,
  MAX_FAILED_LOGIN_ATTEMPTS,
  createAuthService,
} from '../src/services/auth.service.js'
import { createSessionService } from '../src/services/session.service.js'
import { NotFoundError, ValidationError } from '../src/utils/AppError.js'
import {
  ADMIN_ID,
  MISSING_USER_ID,
  NEW_PASSWORD,
  OTHER_USER_ID,
  PASSWORD,
  USER_ID,
  createAuthHarness,
  fixtureUser,
} from './support/authFixtures.js'

const IP = '203.0.113.5'
const AGENT = 'node-test'

async function expectLoginFailure(promise) {
  let caught = null
  try {
    await promise
  } catch (error) {
    caught = error
  }

  assert.ok(caught instanceof AuthenticationError, `expected AuthenticationError, got ${caught?.name}`)
  return caught
}

async function expectRejection(promise, Type) {
  let caught = null
  try {
    await promise
  } catch (error) {
    caught = error
  }

  assert.ok(caught instanceof Type, `expected ${Type.name}, got ${caught?.name}`)
  return caught
}

function loginParams(overrides = {}) {
  return { email: 'ada@example.com', password: PASSWORD, ipAddress: IP, userAgent: AGENT, ...overrides }
}

test('logs in with a valid email and password', async () => {
  const { db, auth } = await createAuthHarness({ users: [await fixtureUser()] })

  const result = await auth.login(loginParams())

  assert.equal(result.user.id, USER_ID)
  assert.equal(result.user.mustChangePassword, false)
  assert.equal(result.user.passwordHash, undefined, 'the hash never leaves the service')
  assert.match(result.token, /^[A-Za-z0-9_-]{43}$/)

  const [session] = db.$store.authSession
  assert.equal(session.userId, USER_ID)
  assert.equal(JSON.stringify(session).includes(result.token), false, 'only the hash is stored')
  assert.equal(session.ipAddress, IP)
  assert.equal(session.userAgent, AGENT)

  const [attempt] = db.$store.authLoginHistory
  assert.equal(attempt.success, true)
  assert.equal(attempt.userId, USER_ID)
  assert.equal(attempt.emailAttempted, 'ada@example.com')
  assert.equal(attempt.failureReason, null)

  const [event] = db.$store.auditLog
  assert.equal(event.action, 'LOGIN')
  assert.equal(event.actorType, 'USER')
  assert.equal(event.actorUserId, USER_ID)
  assert.equal(event.module, 'AUTH')
  assert.equal(event.entityType, 'auth_user')
  assert.equal(event.entityId, USER_ID)
  assert.equal(db.$store.user[0].failedLoginCount, 0)
  assert.notEqual(db.$store.user[0].lastLoginAt, null)
})

test('answers the same 401 for a wrong password and an unknown email', async () => {
  const { auth } = await createAuthHarness({ users: [await fixtureUser()] })

  const wrongPassword = await expectLoginFailure(auth.login(loginParams({ password: 'wrong password 123' })))
  const unknownEmail = await expectLoginFailure(
    auth.login(loginParams({ email: 'nobody@example.com' })),
  )

  assert.equal(wrongPassword.message, 'Invalid email or password')
  assert.equal(unknownEmail.message, wrongPassword.message)
  assert.equal(wrongPassword.statusCode, 401)
  assert.equal(unknownEmail.statusCode, 401)
})

test('records an unknown email in login history and writes no audit row', async () => {
  const { db, auth } = await createAuthHarness({ users: [await fixtureUser()] })

  await expectLoginFailure(auth.login(loginParams({ email: 'nobody@example.com' })))

  const [attempt] = db.$store.authLoginHistory
  assert.equal(attempt.userId, null, 'no account is linked to the attempt')
  assert.equal(attempt.emailAttempted, 'nobody@example.com')
  assert.equal(attempt.failureReason, 'INVALID_CREDENTIALS')
  assert.equal(attempt.success, false)
  assert.equal(db.$store.auditLog.length, 0, 'core_audit_log.entity_id cannot be null')
})

test('increments the consecutive failure counter and audits each attempt', async () => {
  const { db, auth } = await createAuthHarness({ users: [await fixtureUser()] })

  await expectLoginFailure(auth.login(loginParams({ password: 'wrong password 123' })))

  assert.equal(db.$store.user[0].failedLoginCount, 1)
  assert.equal(db.$store.user[0].isLocked, false)

  const [event] = db.$store.auditLog
  assert.equal(event.action, 'LOGIN')
  assert.equal(event.actorType, 'SYSTEM')
  assert.equal(event.actorUserId, null, 'no user authenticated, so no user actor')
  assert.equal(event.entityId, USER_ID)
  assert.match(event.reason, /incorrect password/)
})

test('locks the account after ten consecutive failures', async () => {
  const { db, auth, now } = await createAuthHarness({ users: [await fixtureUser()] })

  for (let attempt = 1; attempt <= MAX_FAILED_LOGIN_ATTEMPTS - 1; attempt += 1) {
    await expectLoginFailure(auth.login(loginParams({ password: 'wrong password 123' })))
    assert.equal(db.$store.user[0].isLocked, false, `not locked after ${attempt}`)
  }

  assert.equal(db.$store.user[0].failedLoginCount, MAX_FAILED_LOGIN_ATTEMPTS - 1)

  await expectLoginFailure(auth.login(loginParams({ password: 'wrong password 123' })))

  const [user] = db.$store.user
  assert.equal(user.failedLoginCount, MAX_FAILED_LOGIN_ATTEMPTS, 'the counter is capped')
  assert.equal(user.isLocked, true)
  assert.equal(user.lockedUntil.getTime(), now().getTime() + LOCKOUT_DURATION_MS)

  const lockEvent = db.$store.auditLog.find((row) => row.action === 'UPDATE')
  assert.notEqual(lockEvent, undefined, 'the lock transition is audited')
  assert.equal(lockEvent.actorType, 'SYSTEM')
  assert.deepEqual(lockEvent.changedFields, ['isLocked', 'lockedUntil', 'failedLoginCount'])
  assert.match(lockEvent.reason, /locked for 15 minutes/)
})

test('refuses a locked account without revealing the lock', async () => {
  const { db, auth, now } = await createAuthHarness({
    users: [await fixtureUser({ isLocked: true, lockedUntil: new Date(START_PLUS_5M) })],
  })

  const error = await expectLoginFailure(auth.login(loginParams()))

  assert.equal(error.message, 'Invalid email or password', 'the lock is not disclosed')
  assert.equal(db.$store.authSession.length, 0)
  assert.equal(db.$store.authLoginHistory[0].failureReason, 'LOCKED')
  assert.equal(db.$store.user[0].failedLoginCount, 0, 'a refused attempt does not change the counter')
  assert.equal(db.$store.user[0].isLocked, true)
  assert.ok(now() < db.$store.user[0].lockedUntil)
})

test('accepts the correct password once the lock has elapsed', async () => {
  const { db, auth, advance } = await createAuthHarness({
    users: [await fixtureUser({ isLocked: true, lockedUntil: new Date(START_PLUS_5M) })],
  })

  advance(15 * 60 * 1000 + 1)

  const result = await auth.login(loginParams())

  assert.equal(result.user.id, USER_ID)
  const [user] = db.$store.user
  assert.equal(user.isLocked, false)
  assert.equal(user.lockedUntil, null)
  assert.equal(user.failedLoginCount, 0)
})

test('a successful login clears an earlier failure count', async () => {
  const { db, auth } = await createAuthHarness({ users: [await fixtureUser({ failedLoginCount: 5 })] })

  await auth.login(loginParams())

  assert.equal(db.$store.user[0].failedLoginCount, 0)
})

test('refuses inactive, deleted and service accounts with the same message', async () => {
  const inactive = await fixtureUser({ id: USER_ID, email: 'inactive@example.com', isActive: false })
  const deleted = await fixtureUser({
    id: OTHER_USER_ID,
    email: 'deleted@example.com',
    deletedAt: new Date('2026-12-01T00:00:00.000Z'),
  })
  const service = await fixtureUser({
    id: ADMIN_ID,
    email: 'service@example.com',
    accountType: 'SERVICE_ACCOUNT',
  })

  const { db, auth } = await createAuthHarness({ users: [inactive, deleted, service] })

  for (const email of ['inactive@example.com', 'deleted@example.com', 'service@example.com']) {
    const error = await expectLoginFailure(auth.login(loginParams({ email })))
    assert.equal(error.message, 'Invalid email or password')
  }

  assert.equal(db.$store.authSession.length, 0)
  assert.deepEqual(
    db.$store.authLoginHistory.map((row) => row.failureReason),
    ['INACTIVE', 'INACTIVE', 'INACTIVE'],
  )
})

test('SYSTEM_ADMIN authenticates through the normal path', async () => {
  const { auth } = await createAuthHarness({
    users: [await fixtureUser({ accountType: 'SYSTEM_ADMIN' })],
  })

  const result = await auth.login(loginParams())

  assert.equal(result.user.accountType, 'SYSTEM_ADMIN')
  assert.equal(result.user.id, USER_ID)
})

test('the session resolves to a principal and stops when the account is disabled', async () => {
  const { db, auth } = await createAuthHarness({ users: [await fixtureUser()] })

  const { token } = await auth.login(loginParams())

  const resolved = await auth.resolveSession(token)
  assert.equal(resolved.user.id, USER_ID)
  assert.equal(resolved.user.passwordHash, undefined)
  assert.equal(resolved.session.userId, USER_ID)

  db.$store.user[0].isActive = false

  assert.equal(await auth.resolveSession(token), null)
  assert.equal(db.$store.authSession[0].revokeReason, 'ACCOUNT_DISABLED')
})

test('an unknown, revoked or expired session resolves to null', async () => {
  const { auth, advance } = await createAuthHarness({ users: [await fixtureUser()] })

  assert.equal(await auth.resolveSession('not-a-session'), null)

  const { token } = await auth.login(loginParams())
  await auth.logout({ sessionId: (await auth.resolveSession(token)).session.id, userId: USER_ID })

  assert.equal(await auth.resolveSession(token), null)
  advance(31 * 60 * 1000)
  assert.equal(await auth.resolveSession(token), null)
})

test('logout revokes the session and audits the user', async () => {
  const { db, auth } = await createAuthHarness({ users: [await fixtureUser()] })

  const { token } = await auth.login(loginParams())
  const { session } = await auth.resolveSession(token)

  const result = await auth.logout({ sessionId: session.id, userId: USER_ID, ipAddress: IP })

  assert.deepEqual(result, { revoked: 1 })
  assert.equal(await auth.resolveSession(token), null)

  const event = db.$store.auditLog.at(-1)
  assert.equal(event.action, 'LOGOUT')
  assert.equal(event.actorType, 'USER')
  assert.equal(event.actorUserId, USER_ID)
  assert.equal(event.entityType, 'auth_session')
  assert.equal(event.entityId, session.id)
})

test('logout-all revokes every session of the user', async () => {
  const { db, auth } = await createAuthHarness({ users: [await fixtureUser()] })

  const first = await auth.login(loginParams())
  const second = await auth.login(loginParams({ userAgent: 'second-device' }))

  const result = await auth.logoutAll({ userId: USER_ID, ipAddress: IP })

  assert.equal(result.revoked, 2)
  assert.equal(await auth.resolveSession(first.token), null)
  assert.equal(await auth.resolveSession(second.token), null)

  const event = db.$store.auditLog.at(-1)
  assert.equal(event.action, 'LOGOUT')
  assert.equal(event.entityType, 'auth_user')
  assert.equal(event.entityId, USER_ID)
  assert.match(event.reason, /2 revoked/)
})

test('changing a password rejects a wrong current password and a weak new one', async () => {
  const { db, auth } = await createAuthHarness({ users: [await fixtureUser()] })

  const wrongCurrent = await expectRejection(
    auth.changePassword({ userId: USER_ID, currentPassword: 'nope', newPassword: NEW_PASSWORD }),
    ValidationError,
  )
  assert.equal(wrongCurrent.details[0].field, 'currentPassword')

  const weak = await expectRejection(
    auth.changePassword({ userId: USER_ID, currentPassword: PASSWORD, newPassword: 'short' }),
    ValidationError,
  )
  assert.equal(weak.details[0].field, 'newPassword')

  assert.equal(db.$store.authSession.length, 0)
})

test('changing a password stores a new hash, clears the flag and revokes every session', async () => {
  const { db, auth } = await createAuthHarness({
    users: [await fixtureUser({ mustChangePassword: true })],
  })

  const previousHash = db.$store.user[0].passwordHash
  const { token } = await auth.login(loginParams())

  const result = await auth.changePassword({
    userId: USER_ID,
    currentPassword: PASSWORD,
    newPassword: NEW_PASSWORD,
    ipAddress: IP,
  })

  assert.equal(result.sessionsRevoked, 1)
  assert.equal(await auth.resolveSession(token), null, 'the current session is revoked too')

  const [user] = db.$store.user
  assert.notEqual(user.passwordHash, previousHash)
  assert.equal(user.passwordHash.includes(NEW_PASSWORD), false)
  assert.equal(user.mustChangePassword, false)
  assert.notEqual(user.passwordChangedAt, null)
  assert.equal(db.$store.authSession[0].revokeReason, 'PASSWORD_CHANGE')

  const event = db.$store.auditLog.at(-1)
  assert.equal(event.action, 'UPDATE')
  assert.equal(event.actorUserId, USER_ID)
  assert.equal(event.entityId, USER_ID)
  assert.deepEqual(event.changedFields, ['passwordHash', 'passwordChangedAt', 'mustChangePassword'])
})

test('an administrator reset forces a change, revokes sessions and audits the administrator', async () => {
  const { db, auth } = await createAuthHarness({
    users: [
      await fixtureUser(),
      await fixtureUser({ id: ADMIN_ID, email: 'admin@example.com', accountType: 'SYSTEM_ADMIN' }),
    ],
  })

  const { token } = await auth.login(loginParams())

  const result = await auth.resetPasswordByAdministrator({
    actorUserId: ADMIN_ID,
    targetUserId: USER_ID,
    newPassword: NEW_PASSWORD,
    ipAddress: IP,
  })

  assert.deepEqual(result, { userId: USER_ID, sessionsRevoked: 1 })
  assert.equal(await auth.resolveSession(token), null)
  assert.equal(db.$store.authSession[0].revokeReason, 'ADMIN_RESET')

  const [user] = db.$store.user
  assert.equal(user.mustChangePassword, true)
  assert.equal(user.isLocked, false)

  const event = db.$store.auditLog.at(-1)
  assert.equal(event.actorType, 'USER')
  assert.equal(event.actorUserId, ADMIN_ID, 'the administrator is the actor')
  assert.equal(event.entityId, USER_ID, 'the target account is the entity')
  assert.match(event.reason, /administrator/)
})

test('an administrator reset rejects an unknown target and a weak password', async () => {
  const { auth } = await createAuthHarness({ users: [await fixtureUser()] })

  await expectRejection(
    auth.resetPasswordByAdministrator({
      actorUserId: ADMIN_ID,
      targetUserId: MISSING_USER_ID,
      newPassword: NEW_PASSWORD,
    }),
    NotFoundError,
  )

  await expectRejection(
    auth.resetPasswordByAdministrator({
      actorUserId: ADMIN_ID,
      targetUserId: USER_ID,
      newPassword: 'too-short',
    }),
    ValidationError,
  )
})

test('an audit failure fails the login and leaves no session behind', async () => {
  const { db, auth: baseAuth } = await createAuthHarness({ users: [await fixtureUser()] })

  const failingAudit = {
    async record() {
      throw new AuditWriteError(new Error('audit insert failed'))
    },
  }
  const auth = createAuthService({
    getDb: () => db,
    sessions: createSessionService({ getDb: () => db }),
    audit: failingAudit,
    now: () => new Date(),
  })

  await expectRejection(auth.login(loginParams()), AuditWriteError)

  assert.equal(db.$store.authSession.length, 0, 'the transaction rolled back')
  assert.equal(db.$store.auditLog.length, 0)

  // The same service with a working audit writer still works, proving the failure is isolated.
  const result = await baseAuth.login(loginParams())
  assert.match(result.token, /^[A-Za-z0-9_-]{43}$/)
})

test('no password, hash or session token reaches an audit row or a login history row', async () => {
  const { db, auth } = await createAuthHarness({ users: [await fixtureUser()] })

  const { token } = await auth.login(loginParams())
  await expectLoginFailure(auth.login(loginParams({ password: 'wrong password 123' })))
  await auth.changePassword({ userId: USER_ID, currentPassword: PASSWORD, newPassword: NEW_PASSWORD })

  const hash = db.$store.user[0].passwordHash
  const persisted = JSON.stringify([db.$store.auditLog, db.$store.authLoginHistory, db.$store.authSession])

  for (const secret of [PASSWORD, NEW_PASSWORD, hash, token]) {
    assert.equal(persisted.includes(secret), false, `leaked ${secret.slice(0, 12)}`)
  }
})

test('the authenticated principal never carries security internals', async () => {
  const { auth } = await createAuthHarness({ users: [await fixtureUser()] })

  const result = await auth.login(loginParams())
  const serialised = JSON.stringify(result.user)

  for (const field of ['passwordHash', 'failedLoginCount', 'isLocked', 'lockedUntil', 'deletedAt']) {
    assert.equal(serialised.includes(field), false, `${field} must not be exposed`)
  }
})

const START_PLUS_5M = '2026-12-22T09:05:00.000Z'
