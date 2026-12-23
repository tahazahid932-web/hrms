import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { env } from '../src/config/env.js'
import { PASSWORD, createAuthHarness, fixtureUser } from './support/authFixtures.js'
import { withServer } from './support/http.js'

/**
 * CSRF: the origin guard on unsafe methods, exercised over HTTP against the real middleware chain.
 *
 * `SameSite=Lax` alone is not the whole defence — a sibling subdomain is the same site, so the cookie
 * still travels with a cross-origin form post. These tests are the attack cases: each one is a request
 * a hostile page could actually cause, and each must fail with a `403` that says nothing useful.
 */

const API = `${env.apiPrefix}`

/** The origin the browser would report for the app itself. */
const ALLOWED = env.clientUrl

async function withLoginServer(run) {
  const harness = await createAuthHarness({ users: [await fixtureUser()] })
  const app = createApp({ services: { auth: harness.auth } })
  await withServer(app, (baseUrl) => run(baseUrl))
}

const loginBody = JSON.stringify({ email: 'ada@example.com', password: PASSWORD })

test('a same-origin login is accepted', async () => {
  await withLoginServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ALLOWED },
      body: loginBody,
    })

    assert.equal(response.status, 200)
  })
})

test('a cross-site login is refused and issues no cookie', async () => {
  await withLoginServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example.test' },
      body: loginBody,
    })

    assert.equal(response.status, 403)
    assert.deepEqual(response.headers.getSetCookie(), [], 'no session is minted for a refused origin')

    const body = await response.json()
    assert.equal(body.success, false)
    assert.equal(body.message, 'Request origin is not allowed', 'the refusal is generic and says why')
    assert.equal(
      JSON.stringify(body).includes('evil.example.test'),
      false,
      'the refusal does not echo the caller back to itself',
    )
  })
})

test('a same-site sibling origin is refused, which is the case SameSite=Lax misses', async () => {
  await withLoginServer(async (baseUrl) => {
    const sibling = ALLOWED.replace('://', '://evil.')
    assert.notEqual(new URL(sibling).origin, new URL(ALLOWED).origin)

    const response = await fetch(`${baseUrl}${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: sibling },
      body: loginBody,
    })

    assert.equal(response.status, 403, 'same site is not same origin')
  })
})

test('every unsafe method is guarded, not only POST', async () => {
  await withLoginServer(async (baseUrl) => {
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      const response = await fetch(`${baseUrl}${API}/auth/me`, {
        method,
        headers: { 'content-type': 'application/json', origin: 'https://evil.example.test' },
      })

      assert.equal(response.status, 403, method + " from a foreign origin is refused")
    }
  })
})

test('a foreign Referer is refused when no Origin is sent', async () => {
  await withLoginServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}${API}/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        referer: 'https://evil.example.test/steal.html',
      },
      body: loginBody,
    })

    assert.equal(response.status, 403)
  })
})

test('a matching Referer is accepted when no Origin is sent', async () => {
  await withLoginServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', referer: `${ALLOWED}/login` },
      body: loginBody,
    })

    assert.equal(response.status, 200)
  })
})

test('a client that sends neither header is allowed: it cannot be a browser CSRF', async () => {
  await withLoginServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: loginBody,
    })

    assert.equal(response.status, 200, 'curl and server clients keep working')
  })
})

test('safe methods are not blocked, so a foreign page can still be answered by CORS rules', async () => {
  await withLoginServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}${API}/auth/me`, {
      headers: { origin: 'https://evil.example.test' },
    })

    assert.notEqual(response.status, 403, 'GET is governed by CORS and the session, not by this guard')
  })
})

test('a malformed Origin is refused rather than treated as absent', async () => {
  await withLoginServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'not-an-origin' },
      body: loginBody,
    })

    assert.equal(response.status, 403)
  })
})
