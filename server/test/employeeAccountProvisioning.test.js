import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { AuditWriteError, createAuditService } from '../src/services/audit.service.js'
import { AuthenticationError, createAuthService } from '../src/services/auth.service.js'
import { createSessionService } from '../src/services/session.service.js'
import {
  createEmployeeAccountProvisioningService,
  validateProvisioningInput,
} from '../src/provisioning/employeeAccountProvisioning.service.js'
import { verifyPassword } from '../src/utils/password.js'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../src/utils/AppError.js'
import { TEST_SESSION_COOKIE, appWithServices, withServer } from './support/http.js'
import { BRANCH, DEPARTMENT, START, USER, uuidFor } from './support/authorizationFixtures.js'
import {
  EMPLOYEE,
  EMPLOYMENT_STATUS,
  POSITION,
  VALID_CREATE_PAYLOAD,
  createEmployeeHarness,
  employeeRow,
  scopedEmployeeAccess,
} from './support/employeeFixtures.js'
import {
  validateEmployeeCreate,
  validateEmployeeUpdate,
} from '../src/validation/employee.validation.js'

// Not a credential: a throwaway value used only inside this test file.
const TEST_PASSWORD = 'correct horse battery staple'
const MISSING_EMPLOYEE = uuidFor('employee:missing')

/** The employee the fixtures call Ada: live, active, unlinked, with a work email. */
const ADA = EMPLOYEE.a1

function harness({ employees = [employeeRow()], access = scopedEmployeeAccess({ userId: USER.admin }) } = {}) {
  const { db, authz, audit } = createEmployeeHarness({ ...access, employees })

  const provisioning = createEmployeeAccountProvisioningService({
    getDb: () => db,
    audit,
    authorization: authz,
    now: () => START,
  })

  return { db, authz, audit, provisioning }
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

function run(provisioning, overrides = {}) {
  return provisioning.provisionEmployeeAccount({
    actorUserId: USER.admin,
    employeeId: ADA,
    password: TEST_PASSWORD,
    ...overrides,
  })
}

function eventsAbout(db, entityType) {
  return db.$store.auditLog.filter((event) => event.entityType === entityType)
}

// ---------------------------------------------------------------- input rules

test('the provisioning input accepts a minimal payload and normalises the email', () => {
  const values = validateProvisioningInput({
    employeeId: ADA,
    email: '  Ada.Lovelace@Example.COM ',
    password: TEST_PASSWORD,
  })

  assert.deepEqual(values, {
    employeeId: ADA,
    email: 'ada.lovelace@example.com',
    username: null,
    password: TEST_PASSWORD,
  })
})

test('the provisioning input enforces the A2 password policy', () => {
  const short = (() => {
    try {
      validateProvisioningInput({ employeeId: ADA, password: 'too short' })
    } catch (error) {
      return error
    }
    return null
  })()

  assert.ok(short instanceof ValidationError)
  assert.deepEqual(short.details, [{ field: 'password', message: 'must be at least 15 characters' }])

  const long = (() => {
    try {
      validateProvisioningInput({ employeeId: ADA, password: 'x'.repeat(129) })
    } catch (error) {
      return error
    }
    return null
  })()

  assert.ok(long instanceof ValidationError)
  assert.equal(long.details[0].field, 'password')
})

test('the provisioning input rejects a malformed employee id, username or unknown field', () => {
  const bad = (payload) => {
    try {
      validateProvisioningInput(payload)
    } catch (error) {
      return error
    }
    return null
  }

  assert.equal(bad({ employeeId: 'not-a-uuid', password: TEST_PASSWORD }).details[0].field, 'employeeId')
  assert.equal(
    bad({ employeeId: ADA, username: 'no spaces allowed', password: TEST_PASSWORD }).details[0].field,
    'username',
  )

  const smuggled = bad({ employeeId: ADA, password: TEST_PASSWORD, accountType: 'SYSTEM_ADMIN' })
  assert.ok(smuggled instanceof ValidationError, 'an unknown field is rejected, not ignored')
})

// ---------------------------------------------------------------- success

test('an employee account is provisioned with an Argon2id hash and a forced password change', async () => {
  const { db, provisioning } = harness()

  const result = await run(provisioning)

  const accounts = db.$store.user.filter((row) => row.id === result.userId)
  assert.equal(accounts.length, 1)

  const user = accounts[0]
  assert.equal(user.email, 'ada@example.com', "the employee's work email is the default address")
  assert.equal(user.username, 'ada', 'the username is derived from the address')
  assert.equal(user.accountType, 'EMPLOYEE')
  assert.equal(user.isActive, true)
  assert.equal(user.mustChangePassword, true)
  assert.equal(user.passwordChangedAt, null, 'the account has never chosen a password')
  assert.match(user.passwordHash, /^\$argon2id\$v=19\$/)
  assert.equal(await verifyPassword(user.passwordHash, TEST_PASSWORD), true)

  const employee = db.$store.employee.find((row) => row.id === ADA)
  assert.equal(employee.userId, user.id, 'the employee is linked to the new account')

  assert.deepEqual(result, {
    userId: user.id,
    employeeId: ADA,
    employeeNumber: 'EMP-0001',
    email: 'ada@example.com',
    username: 'ada',
    mustChangePassword: true,
  })
  assert.equal(Object.hasOwn(result, 'password'), false)
  assert.equal(Object.hasOwn(result, 'passwordHash'), false)
})

test('no role is granted and no system role is created', async () => {
  const { db, provisioning } = harness()

  const before = {
    roles: db.$store.role.map((row) => row.code).sort(),
    assignments: db.$store.userRoleAssignment.length,
  }

  const result = await run(provisioning)

  assert.deepEqual(db.$store.role.map((row) => row.code).sort(), before.roles, 'the role catalogue is untouched')
  assert.equal(db.$store.userRoleAssignment.length, before.assignments, 'no assignment is written')
  assert.equal(
    db.$store.userRoleAssignment.filter((row) => row.userId === result.userId).length,
    0,
    'the new account holds nothing',
  )
  assert.equal(db.$store.role.some((row) => row.code === 'EMPLOYEE'), false, 'there is no EMPLOYEE role')
})

test('the provisioned account authenticates through the existing authentication service', async () => {
  const { db, audit, provisioning } = harness()

  const result = await run(provisioning)

  const sessions = createSessionService({ getDb: () => db, now: () => START })
  const auth = createAuthService({ getDb: () => db, sessions, audit, now: () => START })

  const login = await auth.login({ email: result.email, password: TEST_PASSWORD })

  assert.equal(login.user.id, result.userId)
  assert.equal(login.user.accountType, 'EMPLOYEE')
  assert.equal(login.user.mustChangePassword, true, 'the A2 guard applies from the first session')
  assert.equal(typeof login.token, 'string')

  const resolved = await auth.resolveSession(login.token)
  assert.equal(resolved.user.id, result.userId)

  await expectRejection(auth.login({ email: result.email, password: 'not the password' }), AuthenticationError)
})

test('provisioning is audited for the account and for the link, with no secret', async () => {
  const { db, provisioning } = harness()

  const result = await run(provisioning)

  const accountEvents = eventsAbout(db, 'auth_user')
  assert.equal(accountEvents.length, 1)
  assert.equal(accountEvents[0].action, 'CREATE')
  assert.equal(accountEvents[0].module, 'AUTH')
  assert.equal(accountEvents[0].actorType, 'USER')
  assert.equal(accountEvents[0].actorUserId, USER.admin)
  assert.equal(accountEvents[0].entityId, result.userId)

  const linkEvents = eventsAbout(db, 'hr_employee')
  assert.equal(linkEvents.length, 1)
  assert.equal(linkEvents[0].action, 'UPDATE')
  assert.equal(linkEvents[0].module, 'HR')
  assert.equal(linkEvents[0].entityId, ADA)
  assert.deepEqual(linkEvents[0].changedFields, ['userId'])
  assert.deepEqual(linkEvents[0].beforeData, { userId: null })
  assert.deepEqual(linkEvents[0].afterData, { userId: result.userId })

  const stored = JSON.stringify(db.$store.auditLog)
  assert.equal(stored.includes(TEST_PASSWORD), false, 'the password never reaches the audit log')
  assert.equal(stored.includes('$argon2id$'), false, 'the hash never reaches the audit log')
})

// ---------------------------------------------------------------- duplicates

test('a second run for the same employee is refused and audited', async () => {
  const { db, provisioning } = harness()

  const first = await run(provisioning)
  await expectRejection(run(provisioning), ConflictError)

  assert.equal(db.$store.user.filter((row) => row.email === 'ada@example.com').length, 1)
  assert.equal(db.$store.user.length, 5, 'the four seeded accounts and one new account')
  assert.equal(db.$store.employee.find((row) => row.id === ADA).userId, first.userId)

  const refusals = db.$store.auditLog.filter((event) => event.action === 'ESCALATE')
  assert.equal(refusals.length, 1)
  assert.equal(refusals[0].actorUserId, USER.admin)
  assert.equal(refusals[0].entityType, 'hr_employee')
  assert.equal(refusals[0].entityId, ADA)
})

test('an employee already linked to another account is refused', async () => {
  const linked = employeeRow({ userId: USER.other })
  const { db, provisioning } = harness({ employees: [linked] })

  const error = await expectRejection(run(provisioning), ConflictError)

  assert.match(error.message, /already has an authentication account/)
  assert.equal(db.$store.user.filter((row) => row.email === 'ada@example.com').length, 0)
  assert.equal(eventsAbout(db, 'hr_employee')[0].action, 'ESCALATE')
})

test('an address that belongs to an account linked to another employee is refused', async () => {
  const other = employeeRow({
    id: EMPLOYEE.a1child,
    employeeNumber: 'EMP-0002',
    workEmail: 'grace@example.com',
    userId: USER.other,
  })
  const { db, provisioning } = harness({ employees: [employeeRow(), other] })

  const error = await expectRejection(run(provisioning, { email: 'other@example.com' }), ConflictError)

  assert.match(error.message, /already linked to another employee/)
  assert.equal(db.$store.user.length, 4, 'no account is created')

  const refusals = db.$store.auditLog.filter((event) => event.action === 'ESCALATE')
  assert.equal(refusals.length, 1)
  assert.equal(refusals[0].entityType, 'auth_user')
  assert.equal(refusals[0].entityId, USER.other)
  assert.deepEqual(refusals[0].afterData, { refusedField: 'email' })
})

test('an address that belongs to an unlinked account is refused rather than taken over', async () => {
  const { db, provisioning } = harness()

  const error = await expectRejection(run(provisioning, { email: 'subject@example.com' }), ConflictError)

  assert.match(error.message, /already exists/)
  assert.equal(db.$store.user.length, 4)
  assert.equal(db.$store.employee.find((row) => row.id === ADA).userId, null)
})

test('a username that is already taken is refused', async () => {
  const { db, provisioning } = harness()

  const error = await expectRejection(run(provisioning, { username: 'subject' }), ConflictError)

  assert.match(error.message, /already exists/)
  assert.equal(db.$store.user.length, 4)
})

// ---------------------------------------------------------------- eligibility

test('a missing employee is refused', async () => {
  const { db, provisioning } = harness()

  await expectRejection(run(provisioning, { employeeId: MISSING_EMPLOYEE }), NotFoundError)

  assert.equal(db.$store.user.length, 4)
  assert.equal(db.$store.auditLog.length, 0, 'nothing is audited when there is no employee to name')
})

test('a soft-deleted employee is refused', async () => {
  const deleted = employeeRow({
    id: EMPLOYEE.deleted,
    employeeNumber: 'EMP-0009',
    deletedAt: new Date('2026-11-01T00:00:00.000Z'),
  })
  const { db, provisioning } = harness({ employees: [deleted] })

  await expectRejection(run(provisioning, { employeeId: EMPLOYEE.deleted }), NotFoundError)

  assert.equal(db.$store.user.length, 4)
})

test('an inactive employee is refused', async () => {
  const inactive = employeeRow({ isActive: false })
  const { db, provisioning } = harness({ employees: [inactive] })

  const error = await expectRejection(run(provisioning), ConflictError)

  assert.match(error.message, /inactive employment record/)
  assert.equal(db.$store.user.length, 4)
})

test('an employee with a terminal employment status is refused', async () => {
  const retired = employeeRow({ employmentStatusId: EMPLOYMENT_STATUS.inactive })
  const { db, provisioning } = harness({ employees: [retired] })

  const error = await expectRejection(run(provisioning), ConflictError)

  assert.match(error.message, /terminal employment status/)
  assert.equal(db.$store.user.length, 4)
})

test('an employee on or after the termination date is refused', async () => {
  const leaver = employeeRow({ terminationDate: new Date('2026-12-01T00:00:00.000Z') })
  const { db, provisioning } = harness({ employees: [leaver] })

  const error = await expectRejection(run(provisioning), ConflictError)

  assert.match(error.message, /termination date/)
  assert.equal(db.$store.user.length, 4)
})

test('an employee with no work email and no supplied address is refused', async () => {
  const noEmail = employeeRow({ workEmail: null })
  const { db, provisioning } = harness({ employees: [noEmail] })

  const error = await expectRejection(run(provisioning), ValidationError)

  assert.equal(error.details[0].field, 'email')
  assert.equal(db.$store.user.length, 4)
})

// ---------------------------------------------------------------- authority

test('a caller without employee.create is refused', async () => {
  const { db, provisioning } = harness()

  await expectRejection(run(provisioning, { actorUserId: USER.other }), ForbiddenError)

  assert.equal(db.$store.user.length, 4)
  assert.equal(db.$store.auditLog.length, 0, 'a refusal by an unauthorised principal writes nothing')
})

test('a grant that does not reach the employee is refused', async () => {
  const branchB = employeeRow({
    id: EMPLOYEE.b1,
    employeeNumber: 'EMP-0004',
    workEmail: 'branch.b1@example.com',
    branchId: BRANCH.b,
    departmentId: DEPARTMENT.b1,
    positionId: POSITION.b1,
  })
  const { db, provisioning } = harness({
    employees: [employeeRow(), branchB],
    access: scopedEmployeeAccess({ userId: USER.admin, scopeType: 'BRANCH', branchId: BRANCH.b }),
  })

  // The employee is in branch A, the grant only reaches branch B.
  await expectRejection(run(provisioning), ForbiddenError)
  assert.equal(db.$store.user.length, 4)

  // The same caller reaches the branch B employee.
  const result = await run(provisioning, { employeeId: EMPLOYEE.b1 })
  assert.equal(result.employeeNumber, 'EMP-0004')
})

test('an inactive administrator is refused', async () => {
  const { db, provisioning } = harness()
  db.$store.user.find((row) => row.id === USER.admin).isActive = false

  await expectRejection(run(provisioning), ForbiddenError)

  assert.equal(db.$store.user.length, 4)
})

test('a missing actor is refused with an authentication error', async () => {
  const { db, provisioning } = harness()

  await expectRejection(run(provisioning, { actorUserId: '' }), AuthenticationError)
  await expectRejection(run(provisioning, { actorUserId: undefined }), AuthenticationError)

  assert.equal(db.$store.user.length, 4)
})

// ---------------------------------------------------------------- atomicity

test('a failed link rolls the account back', async () => {
  const { db, provisioning } = harness()

  const original = db.employee.updateMany
  db.employee.updateMany = async () => ({ count: 0 })

  try {
    const error = await expectRejection(run(provisioning), ConflictError)
    assert.match(error.message, /while this run was in progress/)
  } finally {
    db.employee.updateMany = original
  }

  assert.equal(db.$store.user.filter((row) => row.email === 'ada@example.com').length, 0)
  assert.equal(db.$store.employee.find((row) => row.id === ADA).userId, null)
  assert.equal(db.$store.auditLog.length, 0, 'the audit events are rolled back with the account')
})

test('a failed audit write rolls the account back', async () => {
  const { db } = harness()
  const audit = createAuditService({ getDb: () => db })

  db.auditLog.create = async () => {
    throw new Error('audit store unavailable')
  }

  const provisioning = createEmployeeAccountProvisioningService({
    getDb: () => db,
    audit,
    now: () => START,
  })

  await expectRejection(run(provisioning), AuditWriteError)

  assert.equal(db.$store.user.filter((row) => row.email === 'ada@example.com').length, 0)
  assert.equal(db.$store.employee.find((row) => row.id === ADA).userId, null)
})

// ---------------------------------------------------------------- boundaries

test('there is no HTTP provisioning or self-registration route', async () => {
  const app = appWithServices({})

  await withServer(app, async (baseUrl) => {
    for (const path of [
      '/api/v1/register',
      '/api/v1/auth/register',
      '/api/v1/provisioning/employee',
      `/api/v1/employees/${ADA}/account`,
      '/api/v1/ess/me/account',
    ]) {
      const response = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: TEST_SESSION_COOKIE },
        body: JSON.stringify({ employeeId: ADA, password: TEST_PASSWORD }),
      })
      assert.equal(response.status, 404, `${path} must not exist`)
    }
  })
})

test('the employee payloads cannot carry an account link', () => {
  assert.throws(
    () => validateEmployeeCreate({ ...VALID_CREATE_PAYLOAD, userId: USER.other }),
    ValidationError,
    'employee create rejects a userId field',
  )
  assert.throws(
    () => validateEmployeeUpdate({ userId: USER.other }),
    ValidationError,
    'employee update rejects a userId field',
  )
})

test('the provisioning CLI holds no credentials and never takes the password as an argument', () => {
  const source = readFileSync(new URL('../scripts/provision-employee-account.js', import.meta.url), 'utf8')
  const prompt = readFileSync(new URL('../scripts/support/hiddenPrompt.js', import.meta.url), 'utf8')
  const service = readFileSync(
    new URL('../src/provisioning/employeeAccountProvisioning.service.js', import.meta.url),
    'utf8',
  )

  const emailLiteral = /['"][A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}['"]/
  const passwordLiteral = /(?:\bpassword\w*\s*=\s*['"][^'"\n]{4,}['"]|\bpassword\s*:\s*['"][^'"\n]{4,}['"])/i

  for (const text of [source, service]) {
    assert.equal(emailLiteral.test(text), false, 'no hardcoded email address')
    assert.equal(passwordLiteral.test(text), false, 'no hardcoded password')
  }

  assert.match(source, /PROVISION_EMPLOYEE_PASSWORD/)
  assert.match(source, /PROVISION_ACTOR_EMAIL/)
  assert.match(source, /readSecretOnce/)
  assert.match(prompt, /delete process\.env\[environmentVariable\]/)
  assert.equal(/process\.argv[^\n]*password/i.test(source), false, 'the password is never an argument')
  assert.equal(/\$\{\s*password\s*\}/.test(source), false, 'the password is never interpolated into output')
  assert.equal(/\bresult\.password/.test(source), false, 'the result carries no password to print')
})
