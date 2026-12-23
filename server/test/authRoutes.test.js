import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { PASSWORD, NEW_PASSWORD, USER_ID, createAuthHarness, fixtureUser } from './support/authFixtures.js'
import { withServer } from './support/http.js'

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
  return fetch(`${baseUrl}${API}${path}`, {
    headers: cookie === null ? {} : { cookie },
  })
}

test('login sets an HttpOnly session cookie and returns no token in the body', async () => {
  const harness = await createAuthHarness({ users: [await fixtureUser()] })
  const app = createApp({ services: { auth: harness.auth } })

  await withServer(app, async (baseUrl) => {
    const response = await postJson(baseUrl, '/auth/login', {
      email: 'ada@example.com',
      password: PASSWORD,
    })

    assert.equal(response.status, 200)

    const [setCookie] = response.headers.getSetCookie()
    assert.match(setCookie, /^sw_session=[A-Za-z0-9_-]{43};/)
    assert.match(setCookie, /HttpOnly/)
    assert.match(setCookie, /SameSite=Lax/)
    assert.match(setCookie, /Path=\//)
    assert.equal(/Secure/.test(setCookie), false, 'a plain-HTTP test origin cannot use Secure')

    const body = await response.json()
    assert.equal(body.success, true)
    assert.equal(body.data.user.id, USER_ID)
    assert.equal(JSON.stringify(body).includes('sw_session'), false)
    assert.equal(JSON.stringify(body).includes(cookieFrom(response).split('=')[1]), false)
    assert.equal(body.data.user.passwordHash, undefined)
  })
})

test('login answers 401 with one message and no cookie for bad credentials', async () => {
  const harness = await createAuthHarness({ users: [await fixtureUser()] })
  const app = createApp({ services: { auth: harness.auth } })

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
  })
})

test('login rejects a malformed body before touching credentials', async () => {
  const harness = await createAuthHarness({ users: [await fixtureUser()] })
  const app = createApp({ services: { auth: harness.auth } })

  await withServer(app, async (baseUrl) => {
    const response = await postJson(baseUrl, '/auth/login', { email: 'ada@example.com' })
    const body = await response.json()

    assert.equal(response.status, 400)
    assert.equal(body.success, false)
    assert.ok(body.details.some((detail) => detail.field === 'password'))
  })
})

test('the current-user endpoint requires a session cookie', async () => {
  const harness = await createAuthHarness({ users: [await fixtureUser()] })
  const app = createApp({ services: { auth: harness.auth } })

  await withServer(app, async (baseUrl) => {
    const anonymous = await getJson(baseUrl, '/auth/me')
    assert.equal(anonymous.status, 401)
    assert.deepEqual(await anonymous.json(), { success: false, message: 'Authentication required' })

    const forged = await getJson(baseUrl, '/auth/me', 'sw_session=not-a-real-session')
    assert.equal(forged.status, 401)

    const login = await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD })
    const cookie = cookieFrom(login)

    const authenticated = await getJson(baseUrl, '/auth/me', cookie)
    assert.equal(authenticated.status, 200)
    const body = await authenticated.json()
    assert.equal(body.data.id, USER_ID)
    assert.equal(body.data.email, 'ada@example.com')
    assert.equal(JSON.stringify(body).includes('passwordHash'), false)
  })
})

test('a forced password change blocks every business route and reports itself on /me', async () => {
  const harness = await createAuthHarness({ users: [await fixtureUser({ mustChangePassword: true })] })
  const app = createApp({ services: { auth: harness.auth } })

  await withServer(app, async (baseUrl) => {
    const login = await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD })
    const cookie = cookieFrom(login)
    assert.equal((await login.json()).data.user.mustChangePassword, true)

    // `/me` answers, because the client needs the flag to choose the password-change screen.
    const self = await getJson(baseUrl, '/auth/me', cookie)
    assert.equal(self.status, 200)
    assert.equal((await self.json()).data.mustChangePassword, true)

    // Every business route refuses until the password has been changed.
    const blocked = await getJson(baseUrl, '/employees', cookie)
    assert.equal(blocked.status, 403)
    assert.deepEqual(await blocked.json(), {
      success: false,
      message: 'Password change required before continuing',
    })

    const blockedAttendance = await getJson(baseUrl, '/attendance/today', cookie)
    assert.equal(blockedAttendance.status, 403)

    const weak = await postJson(
      baseUrl,
      '/auth/change-password',
      { currentPassword: PASSWORD, newPassword: 'short' },
      cookie,
    )
    assert.equal(weak.status, 400)

    const changed = await postJson(
      baseUrl,
      '/auth/change-password',
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
      cookie,
    )
    assert.equal(changed.status, 200)
    assert.equal((await changed.json()).data.sessionsRevoked, 1)

    const cleared = changed.headers.getSetCookie().join(';')
    assert.match(cleared, /sw_session=;/)

    const after = await getJson(baseUrl, '/auth/me', cookie)
    assert.equal(after.status, 401, 'the old session was revoked by the password change')
  })
})

test('logout revokes the session and clears the cookie', async () => {
  const harness = await createAuthHarness({ users: [await fixtureUser()] })
  const app = createApp({ services: { auth: harness.auth } })

  await withServer(app, async (baseUrl) => {
    const login = await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD })
    const cookie = cookieFrom(login)

    const logout = await postJson(baseUrl, '/auth/logout', {}, cookie)
    assert.equal(logout.status, 200)
    assert.deepEqual(await logout.json(), { success: true, data: { loggedOut: true } })
    assert.match(logout.headers.getSetCookie().join(';'), /sw_session=;/)

    assert.equal((await getJson(baseUrl, '/auth/me', cookie)).status, 401)
  })
})

test('logout-all reports how many sessions were revoked', async () => {
  const harness = await createAuthHarness({ users: [await fixtureUser()] })
  const app = createApp({ services: { auth: harness.auth } })

  await withServer(app, async (baseUrl) => {
    const first = cookieFrom(
      await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD }),
    )
    const second = cookieFrom(
      await postJson(baseUrl, '/auth/login', { email: 'ada@example.com', password: PASSWORD }),
    )

    const response = await postJson(baseUrl, '/auth/logout-all', {}, first)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { success: true, data: { loggedOut: true, revoked: 2 } })

    assert.equal((await getJson(baseUrl, '/auth/me', first)).status, 401)
    assert.equal((await getJson(baseUrl, '/auth/me', second)).status, 401)
  })
})

test('the reference-data routes and health endpoint are unaffected', async () => {
  const harness = await createAuthHarness({ users: [await fixtureUser()] })
  const app = createApp({ services: { auth: harness.auth } })

  await withServer(app, async (baseUrl) => {
    const health = await getJson(baseUrl, '/health')
    assert.equal(health.status, 200)

    const missing = await getJson(baseUrl, '/does-not-exist')
    assert.equal(missing.status, 404)
  })
})
