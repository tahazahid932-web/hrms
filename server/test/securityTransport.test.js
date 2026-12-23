import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { env } from '../src/config/env.js'
import { sessionCookieOptions } from '../src/utils/cookies.js'
import { PASSWORD, createAuthHarness, fixtureUser } from './support/authFixtures.js'
import { withServer } from './support/http.js'

/**
 * The transport-level defences, asserted rather than assumed: cookie flags, CORS, and the headers
 * helmet adds.
 *
 * Phase 3 of the SDLC plan lists "CSRF/CORS and lockout review" as outstanding. The per-account
 * lockout and the per-address failure limit already have tests (`authService`, `loginRateLimit`);
 * what had no test at all was the cookie and CORS policy — the two settings that decide whether a
 * cross-site page can ride a session. A regression there is silent: every functional test still
 * passes while the API becomes forgeable.
 */

test('the session cookie is HttpOnly, SameSite=Lax and path-scoped, and Secure in production', () => {
  const production = sessionCookieOptions({ secure: true, maxAge: 1000 })
  assert.deepEqual(
    { httpOnly: production.httpOnly, sameSite: production.sameSite, path: production.path, secure: production.secure },
    { httpOnly: true, sameSite: 'lax', path: '/', secure: true },
    'a production session cookie is unreadable to script, not sent cross-site and only over TLS',
  )

  const development = sessionCookieOptions({ secure: false, maxAge: 1000 })
  assert.equal(development.secure, false, 'development may run over plain HTTP')
  assert.equal(development.httpOnly, true, 'but the script-readable flag never relaxes')
  assert.equal(development.sameSite, 'lax', 'and neither does SameSite')
})

test('login sets SameSite=Lax on the wire, so a cross-site form cannot carry the session', async () => {
  const harness = await createAuthHarness({ users: [await fixtureUser()] })
  const app = createApp({ services: { auth: harness.auth } })

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${env.apiPrefix}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'ada@example.com', password: PASSWORD }),
    })

    assert.equal(response.status, 200)
    const [setCookie] = response.headers.getSetCookie()
    assert.match(setCookie, /HttpOnly/i)
    assert.match(setCookie, /SameSite=Lax/i)
    assert.match(setCookie, /Path=\//i)

    const body = await response.json()
    assert.equal(
      JSON.stringify(body).includes('token'),
      false,
      'the session identifier travels in the cookie only',
    )
  })
})

test('CORS admits the configured client origin with credentials, and no other', async () => {
  const app = createApp({ services: {} })

  await withServer(app, async (baseUrl) => {
    const allowed = await fetch(`${baseUrl}${env.apiPrefix}/health`, {
      headers: { origin: env.clientUrl },
    })
    assert.equal(
      allowed.headers.get('access-control-allow-origin'),
      env.clientUrl,
      'the configured client origin is echoed back',
    )
    assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true')

    const foreign = await fetch(`${baseUrl}${env.apiPrefix}/health`, {
      headers: { origin: 'https://evil.example.test' },
    })
    // `cors` with a fixed string origin always emits that one value; the browser compares it with the
    // requesting origin, so the defence is that it never echoes the caller's origin back.
    const foreignAllow = foreign.headers.get('access-control-allow-origin')
    assert.notEqual(
      foreignAllow,
      'https://evil.example.test',
      'a foreign origin is never echoed back, so the browser withholds the response',
    )

    const preflight = await fetch(`${baseUrl}${env.apiPrefix}/auth/login`, {
      method: 'OPTIONS',
      headers: {
        origin: 'https://evil.example.test',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    })
    assert.notEqual(
      preflight.headers.get('access-control-allow-origin'),
      'https://evil.example.test',
      'and a foreign preflight is not approved either',
    )
  })
})

test('helmet sets the defensive headers and the framework banner is gone', async () => {
  const app = createApp({ services: {} })

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${env.apiPrefix}/health`)

    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(
      response.headers.get('x-powered-by'),
      null,
      'the Express banner is not advertised',
    )
    assert.ok(
      (response.headers.get('content-security-policy') ?? '').includes("default-src 'self'"),
      'a content security policy is present',
    )
    assert.equal(response.headers.get('x-frame-options'), 'SAMEORIGIN')
  })
})
