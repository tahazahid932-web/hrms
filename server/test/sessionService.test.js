import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import {
  SESSION_ABSOLUTE_TTL_MS,
  SESSION_IDLE_TTL_MS,
  SESSION_REVOKE_REASON,
  createSessionService,
  generateSessionToken,
  hashSessionToken,
} from '../src/services/session.service.js'
import { USER_ID } from './support/authFixtures.js'
import { createFakeDb } from './support/fakeDb.js'

function harness() {
  const db = createFakeDb()
  let current = new Date('2026-12-22T09:00:00.000Z')

  const sessions = createSessionService({ getDb: () => db, now: () => current })

  return {
    db,
    sessions,
    advance(ms) {
      current = new Date(current.getTime() + ms)
    },
  }
}

test('issues an opaque token and stores only its SHA-256 hash', async () => {
  const { db, sessions } = harness()

  const { token, session } = await sessions.issue({ userId: USER_ID, ipAddress: '203.0.113.9' })

  const [stored] = db.$store.authSession
  const expectedHash = createHash('sha256').update(token).digest('hex')

  assert.match(token, /^[A-Za-z0-9_-]{43}$/, '256-bit URL-safe identifier')
  assert.equal(stored.tokenHash, expectedHash)
  assert.equal(stored.tokenHash.length, 64, 'fits CHAR(64)')
  assert.notEqual(stored.tokenHash, token)
  assert.equal(JSON.stringify(stored).includes(token), false, 'the raw token is never persisted')
  assert.equal(session.userId, USER_ID)
  assert.equal(stored.expiresAt.getTime(), stored.issuedAt.getTime() + SESSION_ABSOLUTE_TTL_MS)
})

test('two sessions never share a token', () => {
  assert.notEqual(generateSessionToken(), generateSessionToken())
  assert.notEqual(hashSessionToken('a'), hashSessionToken('b'))
})

test('resolves a live session and slides the idle window', async () => {
  const { db, sessions, advance } = harness()
  const { token } = await sessions.issue({ userId: USER_ID })

  advance(10 * 60 * 1000)
  const resolved = await sessions.authenticate(token)

  assert.notEqual(resolved, null)
  assert.equal(resolved.userId, USER_ID)
  assert.equal(
    db.$store.authSession[0].lastSeenAt.getTime(),
    new Date('2026-12-22T09:10:00.000Z').getTime(),
  )
})

test('rejects an unknown or empty token', async () => {
  const { sessions } = harness()

  assert.equal(await sessions.authenticate('not-a-session'), null)
  assert.equal(await sessions.authenticate(''), null)
  assert.equal(await sessions.authenticate(undefined), null)
})

test('expires a session after 12 hours even while it is in active use', async () => {
  const { db, sessions, advance } = harness()
  const { token } = await sessions.issue({ userId: USER_ID })

  // Renew the idle window every 29 minutes. After 24 renewals the session is 11h36m old and
  // still valid; the 25th request is inside the idle window but past the 12-hour ceiling.
  for (let step = 1; step <= 24; step += 1) {
    advance(SESSION_IDLE_TTL_MS - 60_000)
    assert.notEqual(await sessions.authenticate(token), null, `valid after renewal ${step}`)
  }

  advance(SESSION_IDLE_TTL_MS - 60_000)
  assert.equal(await sessions.authenticate(token), null)

  const [stored] = db.$store.authSession
  assert.equal(stored.revokeReason, SESSION_REVOKE_REASON.ABSOLUTE_EXPIRY)
  assert.notEqual(stored.revokedAt, null)
})

test('expires a session after 30 idle minutes', async () => {
  const { db, sessions, advance } = harness()
  const { token } = await sessions.issue({ userId: USER_ID })

  advance(SESSION_IDLE_TTL_MS)
  assert.equal(await sessions.authenticate(token), null)
  assert.equal(db.$store.authSession[0].revokeReason, SESSION_REVOKE_REASON.IDLE_EXPIRY)
})

test('revokes one session by token and keeps the row as evidence', async () => {
  const { db, sessions } = harness()
  const { token } = await sessions.issue({ userId: USER_ID })

  await sessions.revokeByToken(token, SESSION_REVOKE_REASON.LOGOUT)
  await sessions.revokeByToken(token, SESSION_REVOKE_REASON.LOGOUT)

  assert.equal(await sessions.authenticate(token), null)
  assert.equal(db.$store.authSession.length, 1, 'the row is never deleted')
  assert.equal(db.$store.authSession[0].revokeReason, SESSION_REVOKE_REASON.LOGOUT)
})

test('revokes every live session for a user and leaves other users alone', async () => {
  const { db, sessions } = harness()
  const first = await sessions.issue({ userId: USER_ID })
  const second = await sessions.issue({ userId: USER_ID })
  const other = await sessions.issue({ userId: '22222222-2222-4222-8222-222222222222' })

  const revoked = await sessions.revokeAllForUser(USER_ID, SESSION_REVOKE_REASON.LOGOUT_ALL)

  assert.equal(revoked, 2)
  assert.equal(await sessions.authenticate(first.token), null)
  assert.equal(await sessions.authenticate(second.token), null)
  assert.notEqual(await sessions.authenticate(other.token), null)

  const otherReasons = db.$store.authSession
    .filter((row) => row.userId === USER_ID)
    .map((row) => row.revokeReason)
  assert.deepEqual(otherReasons, [SESSION_REVOKE_REASON.LOGOUT_ALL, SESSION_REVOKE_REASON.LOGOUT_ALL])
})
