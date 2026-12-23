import { createAuditService } from '../../src/services/audit.service.js'
import { createAuthService } from '../../src/services/auth.service.js'
import { createSessionService } from '../../src/services/session.service.js'
import { hashPassword } from '../../src/utils/password.js'
import { createFakeDb } from './fakeDb.js'

/**
 * Shared fixtures for the authentication tests.
 *
 * Everything runs against the in-memory fake: no PostgreSQL, no network. The clock is injected so
 * absolute and idle expiry can be exercised without waiting.
 */

export const USER_ID = '11111111-1111-4111-8111-111111111111'
export const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222'
export const ADMIN_ID = '33333333-3333-4333-8333-333333333333'
export const MISSING_USER_ID = '99999999-9999-4999-8999-999999999999'

export const PASSWORD = 'correct horse battery staple'
export const NEW_PASSWORD = 'a much better passphrase 42'
export const START = new Date('2026-12-22T09:00:00.000Z')

let cachedHash = null

/** Hash the fixture password once; Argon2id is deliberately slow. */
export async function fixturePasswordHash() {
  if (cachedHash === null) cachedHash = await hashPassword(PASSWORD)
  return cachedHash
}

export async function fixtureUser(overrides = {}) {
  const passwordHash = await fixturePasswordHash()
  return {
    id: USER_ID,
    email: 'ada@example.com',
    username: 'ada',
    passwordHash,
    accountType: 'EMPLOYEE',
    ...overrides,
  }
}

/**
 * Build a fake database plus the real session, audit and auth services over it.
 *
 * @returns {Promise<{ db: object, auth: object, audit: object, sessions: object,
 *   clock: { now: () => Date }, advance: (ms: number) => void, setClock: (date: Date) => void }>}
 */
export async function createAuthHarness({ users = [], seed = {} } = {}) {
  const db = createFakeDb({ seed: { user: users, ...seed } })

  let current = START
  const now = () => current

  const audit = createAuditService({ getDb: () => db })
  const sessions = createSessionService({ getDb: () => db, now })
  const auth = createAuthService({ getDb: () => db, sessions, audit, now })

  return {
    db,
    audit,
    sessions,
    auth,
    now,
    advance(ms) {
      current = new Date(current.getTime() + ms)
    },
    setClock(date) {
      current = date
    },
  }
}
