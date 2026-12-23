import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { createAuditService } from '../src/services/audit.service.js'
import { createAuthService } from '../src/services/auth.service.js'
import { createAuthorizationService } from '../src/services/authorization.service.js'
import { createCapabilityService } from '../src/services/capability.service.js'
import { createSessionService, SESSION_IDLE_TTL_MS } from '../src/services/session.service.js'
import { createEmployeeAccountProvisioningService } from '../src/provisioning/employeeAccountProvisioning.service.js'
import { verifyPassword } from '../src/utils/password.js'
import { createFakeDb } from './support/fakeDb.js'
import { allowAllAuthorizationService, withServer } from './support/http.js'
import {
  NEW_PASSWORD,
  OTHER_USER_ID,
  PASSWORD,
  START,
  USER_ID,
  fixturePasswordHash,
  fixtureUser,
} from './support/authFixtures.js'
import {
  EMPLOYEE,
  createEmployeeHarness,
  employeeRow,
  scopedEmployeeAccess,
} from './support/employeeFixtures.js'
import {
  DEPARTMENT,
  USER,
  assignmentRow,
  grantRow,
  permissionRow,
  roleRow,
} from './support/authorizationFixtures.js'

/**
 * ESS-01: the authentication contract the browser client depends on.
 *
 * The API, not the client, is where authentication is enforced, so this file tests the API: the
 * identity contract of `/auth/me`, session restoration, expiry, revocation, the mandatory
 * password change and the absence of any self-registration surface. The client's own routing
 * policy is tested separately in `client/test`.
 */

const API = '/api/v1'

function cookieFrom(response) {
  const [setCookie] = response.headers.getSetCookie()
  assert.ok(setCookie, 'the response sets a cookie')
  return setCookie.split(';')[0]
}

async function postJson(baseUrl, path, body, cookie = null) {
  return fetch(`${baseUrl}${API}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(cookie === null ? {} : { cookie }),
    },
    body: JSON.stringify(body),
  })
}

async function getJson(baseUrl, path, cookie = null) {
  return fetch(`${baseUrl}${API}${path}`, { headers: cookie === null ? {} : { cookie } })
}

/**
 * A minimal business service. `GET /employees` is the representative protected route: the request
 * must pass the session guard, the password-change guard and the permission guard before this
 * stub is called at all.
 */
function stubEmployeeService() {
  return {
    calls: 0,
    async list() {
      this.calls += 1
      return { data: [], meta: { total: 0 } }
    },
  }
}

async function createHarness({ users = null, seed = {} } = {}) {
  const seeded = users ?? [await fixtureUser()]
  const db = createFakeDb({ seed: { ...seed, user: seeded } })

  let current = START
  const now = () => current

  const audit = createAuditService({ getDb: () => db })
  const sessions = createSessionService({ getDb: () => db, now })
  const auth = createAuthService({ getDb: () => db, sessions, audit, now })
  const authorization = createAuthorizationService({ getDb: () => db, now })
  const capabilities = createCapabilityService({ authorization, now })

  return {
    db,
    auth,
    audit,
    authorization,
    capabilities,
    now,
    advance(ms) {
      current = new Date(current.getTime() + ms)
    },
  }
}

function buildApp({ auth, capabilities = undefined, employees = stubEmployeeService() }) {
  return {
    app: createApp({
      services: {
        auth,
        // The guards allow everything here so this file tests the session contract, not access
        // control. Capabilities are resolved by the real service over the fake database, so the
        // payload under test is produced by the same code the product runs.
        authorization: allowAllAuthorizationService(),
        ...(capabilities === undefined ? {} : { capabilities }),
        employee: employees,
      },
    }),
    employees,
  }
}

// ------------------------------------------------------------------ GET /auth/me

test('GET /auth/me returns the caller identity and capability, and nothing else', async () => {
  const harness = await createHarness({
    users: [await fixtureUser({ accountType: 'SYSTEM_ADMIN', lastLoginAt: null })],
  })
  const { app } = buildApp({ auth: harness.auth, capabilities: harness.capabilities })

  await withServer(app, async (baseUrl) => {
    const login = await postJson(baseUrl, '/auth/login', {
      email: 'ada@example.com',
      password: PASSWORD,
    })
    const cookie = cookieFrom(login)
    const token = cookie.split('=')[1]

    const response = await getJson(baseUrl, '/auth/me', cookie)
    assert.equal(response.status, 200)

    const body = await response.json()
    assert.equal(body.success, true)
    assert.deepEqual(Object.keys(body.data).sort(), [
      'accountType',
      'authenticated',
      'capabilities',
      'email',
      'id',
      'lastLoginAt',
      'mustChangePassword',
      'username',
    ])
    assert.equal(body.data.id, USER_ID)
    assert.equal(body.data.email, 'ada@example.com')
    assert.equal(body.data.username, 'ada')
    assert.equal(body.data.accountType, 'SYSTEM_ADMIN')
    assert.equal(body.data.authenticated, true)
    assert.equal(body.data.mustChangePassword, false)
    assert.equal(typeof body.data.lastLoginAt, 'string', 'the login that opened the session is recorded')

    // D1: the payload describes authority, and this account holds none.
    assert.deepEqual(body.data.capabilities, {
      status: 'known',
      permissions: [],
      permissionScopes: {},
      roles: [],
      conflicts: [],
      resolvedAt: body.data.capabilities.resolvedAt,
    })
    assert.equal(typeof body.data.capabilities.resolvedAt, 'string')

    const serialised = JSON.stringify(body)
    assert.equal(serialised.includes(token), false, 'the session token is never echoed')
    assert.equal(serialised.includes('passwordHash'), false)
    assert.equal(serialised.includes('$argon2id$'), false)
    assert.equal(serialised.includes('passwordHash'), false)
    assert.equal('employee' in body.data, false, 'no employee record is invented')
    assert.equal('sessionId' in body.data, false, 'no session identifier is disclosed')
  })
})

test('a capability failure degrades the payload to null instead of failing the session', async () => {
  const harness = await createHarness({ users: [await fixtureUser({ accountType: 'SYSTEM_ADMIN' })] })
  const { app } = buildApp({
    auth: harness.auth,
    capabilities: {
      describeFor: async () => {
        throw new Error('permission table is unavailable')
      },
    },
  })

  await withServer(app, async (baseUrl) => {
    const login = await postJson(baseUrl, '/auth/login', {
      email: 'ada@example.com',
      password: PASSWORD,
    })
    assert.equal(login.status, 200, 'signing in still works')

    const loginBody = await login.json()
    assert.equal(loginBody.data.user.capabilities, null, 'the client reads null as unknown')

    const response = await getJson(baseUrl, '/auth/me', cookieFrom(login))
    assert.equal(response.status, 200)

    const body = await response.json()
    assert.equal(body.data.capabilities, null)
    assert.equal(body.data.email, 'ada@example.com', 'the identity is still answered')
    assert.equal(
      JSON.stringify(body).includes('permission table is unavailable'),
      false,
      'the internal failure is not disclosed to the client',
    )
  })
})

test('GET /auth/me reports the permissions the account effectively holds, with their scope', async () => {
  const harness = await createHarness({
    users: [await fixtureUser({ accountType: 'EMPLOYEE' })],
    seed: {
      role: [roleRow({ code: 'HR_MANAGER', priority: 600 })],
      permission: [permissionRow('employee.read'), permissionRow('leave.approve')],
      rolePermission: [
        grantRow('HR_MANAGER', 'employee.read'),
        grantRow('HR_MANAGER', 'leave.approve'),
      ],
      userRoleAssignment: [
        assignmentRow({
          userId: USER_ID,
          roleCode: 'HR_MANAGER',
          scopeType: 'DEPARTMENT',
          departmentId: DEPARTMENT.a1,
        }),
      ],
    },
  })
  const { app } = buildApp({ auth: harness.auth, capabilities: harness.capabilities })

  await withServer(app, async (baseUrl) => {
    const login = await postJson(baseUrl, '/auth/login', {
      email: 'ada@example.com',
      password: PASSWORD,
    })
    const cookie = cookieFrom(login)

    const me = await getJson(baseUrl, '/auth/me', cookie)
    const { capabilities } = (await me.json()).data

    assert.deepEqual(capabilities.permissions, ['employee.read', 'leave.approve'])
    assert.deepEqual(capabilities.permissionScopes, {
      'employee.read': [{ type: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }],
      'leave.approve': [{ type: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }],
    })
    assert.equal(capabilities.roles.length, 1)
    assert.equal(capabilities.roles[0].code, 'HR_MANAGER')
    assert.equal(capabilities.roles[0].priority, 600)
    assert.deepEqual(capabilities.conflicts, [])
    // Internal identifiers do not travel.
    assert.equal('roleId' in capabilities.roles[0], false)
  })
})

test('GET /auth/me refuses a missing, forged or expired session', async () => {
  const harness = await createHarness()
  const { app } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    const anonymous = await getJson(baseUrl, '/auth/me')
    assert.equal(anonymous.status, 401)
    assert.deepEqual(await anonymous.json(), {
      success: false,
      message: 'Authentication required',
    })

    const forged = await getJson(baseUrl, '/auth/me', 'sw_session=not-a-real-session')
    assert.equal(forged.status, 401)

    const cookie = cookieFrom(
      await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD }),
    )
    assert.equal((await getJson(baseUrl, '/auth/me', cookie)).status, 200)

    // The idle window closes and the session is revoked on the next request.
    harness.advance(SESSION_IDLE_TTL_MS + 1000)
    const expired = await getJson(baseUrl, '/auth/me', cookie)
    assert.equal(expired.status, 401)
    assert.deepEqual(await expired.json(), { success: false, message: 'Authentication required' })

    const revoked = harness.db.$store.authSession.filter((row) => row.revokedAt !== null)
    assert.equal(revoked.length, 1, 'the expired session is revoked, not merely ignored')
    assert.equal(revoked[0].revokeReason, 'IDLE_EXPIRY')
  })
})

test('an existing session is restored without opening a second one', async () => {
  const harness = await createHarness()
  const { app } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    const cookie = cookieFrom(
      await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD }),
    )

    const first = await (await getJson(baseUrl, '/auth/me', cookie)).json()
    const second = await (await getJson(baseUrl, '/auth/me', cookie)).json()

    assert.equal(first.data.id, USER_ID)
    assert.equal(second.data.id, USER_ID)
    assert.equal(harness.db.$store.authSession.length, 1, 'restoring a session issues no new one')
  })
})

// --------------------------------------------------------------- login security

test('invalid credentials are refused generically and open no session', async () => {
  const harness = await createHarness()
  const { app } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    const wrong = await postJson(baseUrl, '/auth/login', {
      email: 'ada@example.com',
      password: 'wrong password 123',
    })
    const unknown = await postJson(baseUrl, '/auth/login', {
      email: 'nobody@example.com',
      password: PASSWORD,
    })

    assert.equal(wrong.status, 401)
    assert.equal(unknown.status, 401)
    assert.deepEqual(await wrong.json(), { success: false, message: 'Invalid email or password' })
    assert.deepEqual(await unknown.json(), { success: false, message: 'Invalid email or password' })
    assert.deepEqual(wrong.headers.getSetCookie(), [])
    assert.equal(harness.db.$store.authSession.length, 0)
  })
})

test('a locked account cannot open a session and learns nothing from the refusal', async () => {
  const harness = await createHarness({
    users: [
      await fixtureUser({
        isLocked: true,
        lockedUntil: new Date(START.getTime() + 60 * 60 * 1000),
        failedLoginCount: 5,
      }),
    ],
  })
  const { app } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    const response = await postJson(baseUrl, '/auth/login', {
      email: 'ada@example.com',
      password: PASSWORD,
    })

    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { success: false, message: 'Invalid email or password' })
    assert.deepEqual(response.headers.getSetCookie(), [])
    assert.equal(harness.db.$store.authSession.length, 0)
  })
})

test('a service account cannot sign in to the browser application', async () => {
  const harness = await createHarness({ users: [await fixtureUser({ accountType: 'SERVICE_ACCOUNT' })] })
  const { app } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    const response = await postJson(baseUrl, '/auth/login', {
      email: 'ada@example.com',
      password: PASSWORD,
    })

    assert.equal(response.status, 401)
    assert.equal(harness.db.$store.authSession.length, 0)
  })
})

// ------------------------------------------------------------------------ logout

test('logout revokes the session, clears the cookie with matching attributes, and is repeatable', async () => {
  const harness = await createHarness()
  const { app } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    const login = await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD })
    const cookie = cookieFrom(login)

    const logout = await postJson(baseUrl, '/auth/logout', {}, cookie)
    assert.equal(logout.status, 200)
    assert.deepEqual(await logout.json(), { success: true, data: { loggedOut: true } })

    const cleared = logout.headers.getSetCookie().join(';')
    assert.match(cleared, /sw_session=;/)
    assert.match(cleared, /Path=\//)
    assert.match(cleared, /HttpOnly/)
    assert.match(cleared, /SameSite=Lax/)

    const session = harness.db.$store.authSession[0]
    assert.notEqual(session.revokedAt, null)
    assert.equal(session.revokeReason, 'LOGOUT')

    assert.equal((await getJson(baseUrl, '/auth/me', cookie)).status, 401)

    // Signing out again with the now-dead cookie still succeeds and still clears it.
    const again = await postJson(baseUrl, '/auth/logout', {}, cookie)
    assert.equal(again.status, 200)
    assert.match(again.headers.getSetCookie().join(';'), /sw_session=;/)

    // And with no cookie at all.
    const anonymous = await postJson(baseUrl, '/auth/logout', {})
    assert.equal(anonymous.status, 200)
    assert.deepEqual(await anonymous.json(), { success: true, data: { loggedOut: true } })
    assert.match(anonymous.headers.getSetCookie().join(';'), /sw_session=;/)
  })
})

test('logout does not revoke another account session', async () => {
  const harness = await createHarness({
    users: [await fixtureUser(), await fixtureUser({ id: OTHER_USER_ID, email: 'other@example.com', username: 'other' })],
  })
  const { app } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    const mine = cookieFrom(
      await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD }),
    )
    const theirs = cookieFrom(
      await postJson(baseUrl, '/auth/login', { email: 'other@example.com', password: PASSWORD }),
    )

    assert.equal((await postJson(baseUrl, '/auth/logout', {}, mine)).status, 200)

    assert.equal((await getJson(baseUrl, '/auth/me', mine)).status, 401)
    assert.equal((await getJson(baseUrl, '/auth/me', theirs)).status, 200)
  })
})

// ------------------------------------------------------------- password change

test('a successful password change replaces the hash, clears the flag, revokes sessions and audits', async () => {
  const harness = await createHarness({
    users: [await fixtureUser({ mustChangePassword: true })],
  })
  const { app } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    const login = await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD })
    const cookie = cookieFrom(login)
    assert.equal((await login.json()).data.user.mustChangePassword, true)

    const changed = await postJson(
      baseUrl,
      '/auth/change-password',
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
      cookie,
    )

    assert.equal(changed.status, 200)
    const body = await changed.json()
    assert.equal(body.success, true)
    assert.equal(body.data.sessionsRevoked, 1)
    assert.equal(JSON.stringify(body).includes(NEW_PASSWORD), false, 'the new password is never echoed')
    assert.match(changed.headers.getSetCookie().join(';'), /sw_session=;/)

    const stored = harness.db.$store.user[0]
    assert.equal(stored.mustChangePassword, false)
    assert.equal(stored.passwordChangedAt instanceof Date, true)
    assert.equal(await verifyPassword(stored.passwordHash, NEW_PASSWORD), true)
    assert.equal(await verifyPassword(stored.passwordHash, PASSWORD), false)

    assert.equal((await getJson(baseUrl, '/auth/me', cookie)).status, 401, 'the old session is gone')

    // The login that opened the session is audited too, so the change is the UPDATE.
    const auditRows = harness.db.$store.auditLog.filter(
      (row) => row.entityType === 'auth_user' && row.action === 'UPDATE',
    )
    assert.equal(auditRows.length, 1)
    assert.equal(auditRows[0].action, 'UPDATE')
    assert.deepEqual(auditRows[0].changedFields, [
      'passwordHash',
      'passwordChangedAt',
      'mustChangePassword',
    ])
    const auditText = JSON.stringify(auditRows[0])
    assert.equal(auditText.includes(NEW_PASSWORD), false)
    assert.equal(auditText.includes('$argon2id$'), false)

    // The new password works and the flag is cleared.
    const relogin = await postJson(baseUrl, '/auth/login', {
      email: 'ada@example.com',
      password: NEW_PASSWORD,
    })
    assert.equal(relogin.status, 200)
    assert.equal((await relogin.json()).data.user.mustChangePassword, false)

    const oldPassword = await postJson(baseUrl, '/auth/login', {
      email: 'ada@example.com',
      password: PASSWORD,
    })
    assert.equal(oldPassword.status, 401)
  })
})

test('a wrong current password changes nothing and keeps the session', async () => {
  const harness = await createHarness({ users: [await fixtureUser({ mustChangePassword: true })] })
  const { app } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    const cookie = cookieFrom(
      await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD }),
    )
    const before = harness.db.$store.user[0].passwordHash

    const response = await postJson(
      baseUrl,
      '/auth/change-password',
      { currentPassword: 'not my password', newPassword: NEW_PASSWORD },
      cookie,
    )

    assert.equal(response.status, 400)
    const body = await response.json()
    assert.equal(body.message, 'Current password is incorrect')
    assert.deepEqual(body.details, [{ field: 'currentPassword', message: 'is incorrect' }])

    assert.equal(harness.db.$store.user[0].passwordHash, before)
    assert.equal(harness.db.$store.user[0].mustChangePassword, true)
    assert.equal((await getJson(baseUrl, '/auth/me', cookie)).status, 200, 'the session survives')
  })
})

test('a new password outside the policy is refused before any write', async () => {
  const harness = await createHarness({ users: [await fixtureUser({ mustChangePassword: true })] })
  const { app } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    const cookie = cookieFrom(
      await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD }),
    )
    const before = harness.db.$store.user[0].passwordHash

    for (const newPassword of ['short', 'x'.repeat(129), '    ', PASSWORD]) {
      const response = await postJson(
        baseUrl,
        '/auth/change-password',
        { currentPassword: PASSWORD, newPassword },
        cookie,
      )
      assert.equal(response.status, 400, `refused: ${newPassword.slice(0, 12)}`)
      const body = await response.json()
      assert.equal(body.success, false)
      assert.ok(body.details.some((detail) => detail.field === 'newPassword'))
      if (newPassword === PASSWORD) {
        assert.equal(body.details[0].message, 'must be different from the current password')
      }
    }

    assert.equal(harness.db.$store.user[0].passwordHash, before)
  })
})

test('the password-change endpoint can only change the caller password', async () => {
  const harness = await createHarness({
    users: [
      await fixtureUser({ mustChangePassword: true }),
      await fixtureUser({ id: OTHER_USER_ID, email: 'other@example.com', username: 'other' }),
    ],
  })
  const { app } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    const cookie = cookieFrom(
      await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD }),
    )
    const otherBefore = harness.db.$store.user.find((row) => row.id === OTHER_USER_ID).passwordHash

    const response = await postJson(
      baseUrl,
      '/auth/change-password',
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD, userId: OTHER_USER_ID },
      cookie,
    )

    assert.equal(response.status, 200)
    assert.equal(
      harness.db.$store.user.find((row) => row.id === OTHER_USER_ID).passwordHash,
      otherBefore,
      'the other account is untouched',
    )
    assert.equal(
      await verifyPassword(harness.db.$store.user.find((row) => row.id === USER_ID).passwordHash, NEW_PASSWORD),
      true,
    )

    // The other account still signs in with its own password.
    const other = await postJson(baseUrl, '/auth/login', {
      email: 'other@example.com',
      password: PASSWORD,
    })
    assert.equal(other.status, 200)
  })
})

test('an unauthenticated caller cannot change a password', async () => {
  const harness = await createHarness()
  const { app } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    const response = await postJson(baseUrl, '/auth/change-password', {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    })

    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { success: false, message: 'Authentication required' })
  })
})

// ----------------------------------------------- mandatory change enforcement

test('a forced password change blocks business routes while leaving the session usable', async () => {
  const harness = await createHarness({ users: [await fixtureUser({ mustChangePassword: true })] })
  const { app, employees } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    const cookie = cookieFrom(
      await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD }),
    )

    const blocked = await getJson(baseUrl, '/employees', cookie)
    assert.equal(blocked.status, 403)
    assert.deepEqual(await blocked.json(), {
      success: false,
      message: 'Password change required before continuing',
    })
    assert.equal(employees.calls, 0, 'the business service is never reached')

    // The session itself is still valid: `/me` answers so the client can route to the change screen.
    assert.equal((await getJson(baseUrl, '/auth/me', cookie)).status, 200)

    // After the change the same account reaches the business route.
    const changed = await postJson(
      baseUrl,
      '/auth/change-password',
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
      cookie,
    )
    assert.equal(changed.status, 200)

    const relogin = cookieFrom(
      await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: NEW_PASSWORD }),
    )
    const allowed = await getJson(baseUrl, '/employees', relogin)
    assert.equal(allowed.status, 200)
    assert.equal(employees.calls, 1)
  })
})

// ------------------------------------- ESS-00 provisioned employee, end to end

test('an ESS-00 provisioned employee signs in and completes the mandatory change', async () => {
  const access = scopedEmployeeAccess({ userId: USER.admin })
  const { db, authz, audit } = createEmployeeHarness({ ...access, employees: [employeeRowForProvisioning()] })

  // The harness seeds accounts with a placeholder hash; give them a real one so login is real.
  const hash = await fixturePasswordHash()
  for (const row of db.$store.user) row.passwordHash = hash

  const now = () => START
  const sessions = createSessionService({ getDb: () => db, now })
  const auth = createAuthService({ getDb: () => db, sessions, audit, now })
  const provisioning = createEmployeeAccountProvisioningService({
    getDb: () => db,
    audit,
    authorization: authz,
    now: () => START,
  })

  const provisioned = await provisioning.provisionEmployeeAccount({
    actorUserId: USER.admin,
    employeeId: EMPLOYEE.a1,
    email: 'ada.lovelace@example.com',
    password: PASSWORD,
  })

  const { app } = buildApp({ auth })

  await withServer(app, async (baseUrl) => {
    const login = await postJson(baseUrl, '/auth/login', {
      email: 'ada.lovelace@example.com',
      password: PASSWORD,
    })
    assert.equal(login.status, 200)

    const body = await login.json()
    assert.equal(body.data.user.id, provisioned.userId)
    assert.equal(body.data.user.accountType, 'EMPLOYEE')
    assert.equal(body.data.user.mustChangePassword, true)

    const cookie = cookieFrom(login)

    const me = await getJson(baseUrl, '/auth/me', cookie)
    assert.equal(me.status, 200)
    const meBody = await me.json()
    assert.equal(meBody.data.mustChangePassword, true)
    assert.equal(meBody.data.accountType, 'EMPLOYEE')

    assert.equal((await getJson(baseUrl, '/employees', cookie)).status, 403)

    const changed = await postJson(
      baseUrl,
      '/auth/change-password',
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
      cookie,
    )
    assert.equal(changed.status, 200)

    const relogin = await postJson(baseUrl, '/auth/login', {
      email: 'ada.lovelace@example.com',
      password: NEW_PASSWORD,
    })
    assert.equal(relogin.status, 200)
    assert.equal((await relogin.json()).data.user.mustChangePassword, false)

    const after = await (await getJson(baseUrl, '/auth/me', cookieFrom(relogin))).json()
    assert.equal(after.data.mustChangePassword, false)
    assert.equal(after.data.id, provisioned.userId)

    // ESS-00 is untouched: the account still holds no role, so nothing was granted by signing in.
    assert.equal(
      db.$store.userRoleAssignment.filter((row) => row.userId === provisioned.userId).length,
      0,
    )
  })
})

/** The fixture employee, with a work email so provisioning can derive the account address. */
function employeeRowForProvisioning() {
  return { ...employeeRow(), workEmail: 'ada.lovelace@example.com' }
}

// ------------------------------------------------------ no self-service surface

test('there is no self-registration, invitation or password-reset-request route', async () => {
  const harness = await createHarness()
  const { app } = buildApp({ auth: harness.auth })

  await withServer(app, async (baseUrl) => {
    for (const path of [
      '/auth/register',
      '/auth/signup',
      '/auth/invite',
      '/auth/forgot-password',
      '/auth/reset-password',
      '/users',
    ]) {
      const response = await postJson(baseUrl, path, {
        email: 'new@example.com',
        password: NEW_PASSWORD,
      })
      assert.equal(response.status, 404, `${path} must not exist`)
    }

    assert.equal(harness.db.$store.user.length, 1, 'no account was created')
  })
})
