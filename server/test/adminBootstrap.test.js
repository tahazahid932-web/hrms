import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createAuditService, AuditWriteError } from '../src/services/audit.service.js'
import {
  createAdminBootstrapService,
  validateBootstrapInput,
} from '../src/provisioning/adminBootstrap.service.js'
import { provisionRbac } from '../src/provisioning/rbacProvisioning.service.js'
import { createAuthorizationService } from '../src/services/authorization.service.js'
import { verifyPassword } from '../src/utils/password.js'
import { ConflictError, ValidationError } from '../src/utils/AppError.js'
import { appWithServices, withServer } from './support/http.js'
import { createFakeDb } from './support/fakeDb.js'

// Not a credential: a throwaway value used only inside this test file.
const TEST_PASSWORD = 'correct horse battery staple'
const TEST_EMAIL = 'first.administrator@example.com'
const START = new Date('2026-12-22T10:00:00.000Z')

async function harness({ provision = true } = {}) {
  const db = createFakeDb()
  const audit = createAuditService({ getDb: () => db })

  if (provision) await provisionRbac({ db, audit })

  const bootstrap = createAdminBootstrapService({ getDb: () => db, audit, now: () => START })

  return { db, audit, bootstrap }
}

async function expectRejection(promise, Type) {
  let caught = null
  try {
    await promise
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof Type, `expected ${Type.name}, got ${caught?.name}: ${caught?.message}`)
  return caught
}

test('the first administrator is created with an Argon2id hash, the system role and a forced change', async () => {
  const { db, bootstrap } = await harness()

  const result = await bootstrap.provisionFirstAdministrator({
    email: TEST_EMAIL,
    password: TEST_PASSWORD,
  })

  assert.equal(db.$store.user.length, 1)

  const user = db.$store.user[0]
  assert.equal(user.id, result.userId)
  assert.equal(user.email, TEST_EMAIL)
  assert.equal(user.username, 'first.administrator')
  assert.equal(user.accountType, 'SYSTEM_ADMIN')
  assert.equal(user.isActive, true)
  assert.equal(user.mustChangePassword, true)
  assert.match(user.passwordHash, /^\$argon2id\$v=19\$/)
  assert.equal(await verifyPassword(user.passwordHash, TEST_PASSWORD), true)

  const assignments = db.$store.userRoleAssignment
  assert.equal(assignments.length, 1)
  assert.equal(assignments[0].userId, user.id)
  assert.equal(assignments[0].scopeType, 'GLOBAL')
  assert.equal(assignments[0].isActive, true)
  assert.equal(assignments[0].assignedByUserId, null)

  const role = db.$store.role.find((row) => row.id === assignments[0].roleId)
  assert.equal(role.code, 'SYSTEM_ADMIN')
})

test('the bootstrap is audited with a SYSTEM actor and no secrets', async () => {
  const { db, bootstrap } = await harness()

  await bootstrap.provisionFirstAdministrator({ email: TEST_EMAIL, password: TEST_PASSWORD })

  const events = db.$store.auditLog.filter((event) => event.entityType !== 'auth_permission' && event.entityType !== 'auth_role' && event.entityType !== 'auth_role_permission')
  assert.equal(events.length, 2)
  assert.deepEqual(events.map((event) => event.action), ['CREATE', 'ASSIGN'])

  for (const event of events) {
    assert.equal(event.actorType, 'SYSTEM')
    assert.equal(event.actorUserId, null)
  }

  const serialised = JSON.stringify(db.$store.auditLog)
  assert.equal(serialised.includes(TEST_PASSWORD), false, 'no password in the audit log')
  assert.equal(serialised.includes('argon2'), false, 'no password hash in the audit log')
  assert.equal(serialised.includes(TEST_EMAIL), false, 'no email in the audit log')
})

test('the password exists only as a hash anywhere in the store', async () => {
  const { db, bootstrap } = await harness()

  await bootstrap.provisionFirstAdministrator({ email: TEST_EMAIL, password: TEST_PASSWORD })

  const serialised = JSON.stringify(db.$store)
  assert.equal(serialised.includes(TEST_PASSWORD), false)
  assert.equal(db.$store.user[0].passwordHash.includes(TEST_PASSWORD), false)
})

test('a second bootstrap is refused, audited and does not reset the password', async () => {
  const { db, bootstrap } = await harness()

  await bootstrap.provisionFirstAdministrator({ email: TEST_EMAIL, password: TEST_PASSWORD })
  const originalHash = db.$store.user[0].passwordHash

  const error = await expectRejection(
    bootstrap.provisionFirstAdministrator({
      email: 'second.administrator@example.com',
      password: 'a completely different passphrase',
    }),
    ConflictError,
  )

  assert.match(error.message, /already exists/)
  assert.equal(db.$store.user.length, 1)
  assert.equal(db.$store.user[0].passwordHash, originalHash)
  assert.equal(db.$store.auditLog.at(-1).action, 'ESCALATE')
  assert.equal(db.$store.auditLog.at(-1).actorType, 'SYSTEM')
})

test('a disabled administrator still blocks a second bootstrap', async () => {
  const { db, bootstrap } = await harness()

  await bootstrap.provisionFirstAdministrator({ email: TEST_EMAIL, password: TEST_PASSWORD })
  db.$store.user[0].isActive = false

  await expectRejection(
    bootstrap.provisionFirstAdministrator({ email: 'other@example.com', password: TEST_PASSWORD }),
    ConflictError,
  )

  assert.equal(db.$store.user.length, 1)
})

test('an email or username already in use is refused rather than taken over', async () => {
  const { db, bootstrap } = await harness()

  db.$store.user.push({
    id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    email: TEST_EMAIL,
    username: 'someone',
    passwordHash: '$argon2id$placeholder',
    accountType: 'EMPLOYEE',
    isActive: true,
  })

  const emailError = await expectRejection(
    bootstrap.provisionFirstAdministrator({ email: TEST_EMAIL, password: TEST_PASSWORD }),
    ConflictError,
  )
  assert.match(emailError.message, /email already exists/)

  await expectRejection(
    bootstrap.provisionFirstAdministrator({
      email: 'another@example.com',
      username: 'someone',
      password: TEST_PASSWORD,
    }),
    ConflictError,
  )
})

test('the bootstrap refuses to run without a provisioned system role', async () => {
  const { bootstrap } = await harness({ provision: false })

  const error = await expectRejection(
    bootstrap.provisionFirstAdministrator({ email: TEST_EMAIL, password: TEST_PASSWORD }),
    ConflictError,
  )

  assert.match(error.message, /SYSTEM_ADMIN role is not provisioned/)
})

test('the bootstrap refuses a role that is not a protected system role', async () => {
  const { db, bootstrap } = await harness({ provision: false })

  db.$store.role.push({
    id: '99999999-9999-4999-8999-999999999999',
    code: 'SYSTEM_ADMIN',
    name: 'Impostor',
    description: 'Not a system role',
    priority: 900,
    isSystem: false,
    isActive: true,
  })

  const error = await expectRejection(
    bootstrap.provisionFirstAdministrator({ email: TEST_EMAIL, password: TEST_PASSWORD }),
    ConflictError,
  )

  assert.match(error.message, /not a protected system role/)
  assert.equal(db.$store.user.length, 0)
})

test('invalid input is rejected before a password is hashed or a row is written', async () => {
  const { db, bootstrap } = await harness()

  await expectRejection(
    bootstrap.provisionFirstAdministrator({ email: 'not-an-email', password: TEST_PASSWORD }),
    ValidationError,
  )
  await expectRejection(
    bootstrap.provisionFirstAdministrator({ email: TEST_EMAIL, password: 'too short' }),
    ValidationError,
  )
  await expectRejection(
    bootstrap.provisionFirstAdministrator({
      email: TEST_EMAIL,
      username: 'bad username!',
      password: TEST_PASSWORD,
    }),
    ValidationError,
  )
  await expectRejection(bootstrap.provisionFirstAdministrator({}), ValidationError)

  assert.equal(db.$store.user.length, 0)
})

test('the username is derived from the email when it is omitted', () => {
  const values = validateBootstrapInput({ email: '  Jane.Doe@Example.COM ', password: TEST_PASSWORD })

  assert.equal(values.email, 'jane.doe@example.com')
  assert.equal(values.username, 'jane.doe')
})

test('an audit failure rolls the administrator back', async () => {
  const db = createFakeDb()
  const audit = createAuditService({ getDb: () => db })
  await provisionRbac({ db, audit })

  const failingAudit = {
    async record() {
      throw new AuditWriteError(new Error('audit down'))
    },
  }
  const bootstrap = createAdminBootstrapService({ getDb: () => db, audit: failingAudit, now: () => START })

  await expectRejection(
    bootstrap.provisionFirstAdministrator({ email: TEST_EMAIL, password: TEST_PASSWORD }),
    AuditWriteError,
  )

  assert.equal(db.$store.user.length, 0, 'no account survives a failed audit')
  assert.equal(db.$store.userRoleAssignment.length, 0)
})

test('the bootstrapped administrator resolves against the A3 guards', async () => {
  const { db, bootstrap } = await harness()
  const result = await bootstrap.provisionFirstAdministrator({
    email: TEST_EMAIL,
    password: TEST_PASSWORD,
  })

  const authorization = createAuthorizationService({ getDb: () => db, now: () => START })

  const allowed = await authorization.authorize({
    userId: result.userId,
    permission: 'branch.read',
    scope: { type: 'GLOBAL' },
  })
  assert.equal(allowed.allowed, true)

  const notYet = await authorization.authorize({
    userId: result.userId,
    permission: 'attendance.record.read',
    scope: { type: 'GLOBAL' },
  })
  assert.equal(notYet.allowed, false, 'a planned permission grants nothing')
  assert.equal(notYet.reason, 'NO_PERMISSION')
})

test('there is no HTTP bootstrap route', async () => {
  const app = appWithServices({})

  await withServer(app, async (baseUrl) => {
    for (const path of ['/api/v1/bootstrap', '/api/v1/admin/bootstrap', '/api/v1/auth/bootstrap', '/api/v1/setup']) {
      const response = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
      })
      assert.equal(response.status, 404, `${path} must not exist`)
    }
  })
})

test('the bootstrap CLI holds no credentials and reads them from the environment or a prompt', () => {
  const source = readFileSync(new URL('../scripts/provision-admin.js', import.meta.url), 'utf8')
  const service = readFileSync(new URL('../src/provisioning/adminBootstrap.service.js', import.meta.url), 'utf8')

  const emailLiteral = /['"][A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}['"]/
  // A literal assigned to a password variable, or a literal password property on one line.
  const passwordLiteral = /(?:\bpassword\w*\s*=\s*['"][^'"\n]{4,}['"]|\bpassword\s*:\s*['"][^'"\n]{4,}['"])/i

  for (const text of [source, service]) {
    assert.equal(emailLiteral.test(text), false, 'no hardcoded email address')
    assert.equal(passwordLiteral.test(text), false, 'no hardcoded password')
  }

  assert.match(source, /BOOTSTRAP_ADMIN_EMAIL/)
  assert.match(source, /BOOTSTRAP_ADMIN_PASSWORD/)
  assert.match(source, /promptHidden/)
  assert.match(source, /delete process\.env\.BOOTSTRAP_ADMIN_PASSWORD/)
  assert.equal(/process\.argv[^\n]*password/i.test(source), false, 'the password is never a command-line argument')
})
