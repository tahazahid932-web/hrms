import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { AuthenticationError } from '../src/services/auth.service.js'
import { createFakeDb } from './support/fakeDb.js'
import {
  ADMIN_ID,
  OTHER_USER_ID,
  PASSWORD,
  USER_ID,
  createAuthHarness,
  fixtureUser,
} from './support/authFixtures.js'

/**
 * A2 correction: the login lookup must use a selector Prisma accepts.
 *
 * `auth_user.email` is unique only through the partial index `uq_auth_user_email_live`
 * (`WHERE deleted_at IS NULL`), which the Prisma schema does not model. `findUnique({ where: { email } })`
 * is therefore rejected by a real client before any query is sent, and the fake used to accept it,
 * hiding the defect. These tests cover the correction and the fake's new strictness.
 */

const IP = '203.0.113.5'
const AGENT = 'node-test'

function loginParams(overrides = {}) {
  return { email: 'ada@example.com', password: PASSWORD, ipAddress: IP, userAgent: AGENT, ...overrides }
}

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

function spyOnUserDelegate(db) {
  const calls = { findFirst: [], findUnique: [] }

  const originalFindFirst = db.user.findFirst.bind(db.user)
  const originalFindUnique = db.user.findUnique.bind(db.user)

  db.user.findFirst = async (args) => {
    calls.findFirst.push(args)
    return originalFindFirst(args)
  }

  db.user.findUnique = async (args) => {
    calls.findUnique.push(args)
    return originalFindUnique(args)
  }

  return calls
}

function collectSources(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return collectSources(path)
    return entry.isFile() && entry.name.endsWith('.js') ? [path] : []
  })
}

test('the fake rejects findUnique on a non-unique selector, like Prisma does', async () => {
  const db = createFakeDb()

  await assert.rejects(
    () => db.user.findUnique({ where: { email: 'ada@example.com' } }),
    /user\.findUnique\(\) received where \{email\}/,
  )

  // The unique selectors the schema does declare still work.
  const user = await db.user.create({
    data: { email: 'ada@example.com', username: 'ada', passwordHash: 'x', accountType: 'EMPLOYEE' },
  })
  assert.equal((await db.user.findUnique({ where: { id: user.id } })).id, user.id)

  const byEmail = await db.user.findFirst({ where: { email: 'ada@example.com' } })
  assert.equal(byEmail.id, user.id, 'findFirst is the supported email lookup')

  const role = await db.role.create({ data: { code: 'AUDITOR', name: 'Auditor', description: 'x', priority: 300 } })
  assert.equal((await db.role.findUnique({ where: { code: 'AUDITOR' } })).id, role.id)
})

test('login performs the email lookup with findFirst and never with findUnique', async () => {
  const { db, auth } = await createAuthHarness({ users: [await fixtureUser()] })
  const calls = spyOnUserDelegate(db)

  await auth.login(loginParams())

  const emailLookups = calls.findFirst.filter((args) => args?.where?.email !== undefined)
  assert.equal(emailLookups.length, 1, 'one email lookup through findFirst')
  assert.equal(emailLookups[0].where.email, 'ada@example.com')
  assert.equal(
    calls.findUnique.filter((args) => args?.where?.email !== undefined).length,
    0,
    'no email selector reaches findUnique',
  )
})

test('correct credentials still authenticate through the corrected lookup', async () => {
  const { db, auth } = await createAuthHarness({ users: [await fixtureUser()] })

  const result = await auth.login(loginParams())

  assert.match(result.token, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(result.user.id, USER_ID)
  assert.equal(db.$store.authSession.length, 1)
})

test('email matching keeps the existing case handling', async () => {
  const { db, auth } = await createAuthHarness({ users: [await fixtureUser()] })

  const result = await auth.login(loginParams({ email: '  ADA@Example.COM ' }))

  assert.equal(result.user.id, USER_ID)
  assert.equal(db.$store.user[0].email, 'ada@example.com', 'the stored address is untouched')
})

test('incorrect credentials keep the generic failure', async () => {
  const { db, auth } = await createAuthHarness({ users: [await fixtureUser()] })

  const wrongPassword = await expectLoginFailure(auth.login(loginParams({ password: 'not the password' })))
  const unknownEmail = await expectLoginFailure(auth.login(loginParams({ email: 'nobody@example.com' })))

  assert.equal(wrongPassword.message, 'Invalid email or password')
  assert.equal(unknownEmail.message, 'Invalid email or password')
  assert.equal(wrongPassword.statusCode, 401)
  assert.equal(unknownEmail.statusCode, 401)
  assert.equal(db.$store.authSession.length, 0)
  assert.deepEqual(
    db.$store.authLoginHistory.map((row) => row.emailAttempted),
    ['ada@example.com', 'nobody@example.com'],
  )
})

test('inactive, deleted, locked and service accounts keep their existing behaviour', async () => {
  const inactive = await fixtureUser({ id: USER_ID, email: 'inactive@example.com', isActive: false })
  const deleted = await fixtureUser({
    id: OTHER_USER_ID,
    email: 'deleted@example.com',
    deletedAt: new Date('2026-12-01T00:00:00.000Z'),
  })
  const service = await fixtureUser({ id: ADMIN_ID, email: 'service@example.com', accountType: 'SERVICE_ACCOUNT' })
  const locked = await fixtureUser({
    id: '44444444-4444-4444-8444-444444444444',
    email: 'locked@example.com',
    isLocked: true,
    lockedUntil: new Date('2026-12-22T09:05:00.000Z'),
  })

  const { db, auth } = await createAuthHarness({ users: [inactive, deleted, service, locked] })

  for (const email of ['inactive@example.com', 'deleted@example.com', 'service@example.com', 'locked@example.com']) {
    const error = await expectLoginFailure(auth.login(loginParams({ email })))
    assert.equal(error.message, 'Invalid email or password', email)
  }

  assert.equal(db.$store.authSession.length, 0)
  assert.deepEqual(
    db.$store.authLoginHistory.map((row) => row.failureReason),
    ['INACTIVE', 'INACTIVE', 'INACTIVE', 'LOCKED'],
  )
})

test('no authentication source uses findUnique with an email selector', () => {
  const files = collectSources('src')
  assert.ok(files.length > 0)

  const offenders = []

  for (const file of files) {
    // Comments are stripped first: the corrected login carries a comment that quotes the old call.
    const text = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')

    let index = text.indexOf('findUnique(')

    while (index !== -1) {
      const window = text.slice(index, index + 240)
      if (/where:\s*\{\s*email/.test(window)) offenders.push(file)
      index = text.indexOf('findUnique(', index + 1)
    }
  }

  assert.deepEqual(offenders, [], 'email is not a Prisma unique selector; use findFirst')
})
