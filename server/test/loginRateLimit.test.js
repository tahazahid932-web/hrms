import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { createFailureRateLimiter } from '../src/middleware/loginRateLimit.js'
import { TooManyRequestsError } from '../src/utils/AppError.js'
import { PASSWORD, createAuthHarness, fixtureUser } from './support/authFixtures.js'
import { withServer } from './support/http.js'

const API = '/api/v1'

/** A minimal Express-shaped pair: enough for the middleware and its `finish` hook. */
function fakeExchange({ ip = '203.0.113.7', statusCode = 401 } = {}) {
  const listeners = new Map()
  const headers = {}

  const req = { ip }
  const res = {
    statusCode,
    setHeader: (name, value) => { headers[name] = value },
    on: (event, handler) => { listeners.set(event, handler) },
  }

  return {
    req,
    res,
    headers,
    get statusCode() { return res.statusCode },
    finish: () => listeners.get('finish')?.(),
  }
}

test('the limiter refuses nothing until the maximum number of failures is reached', () => {
  let clock = 1_000
  const limiter = createFailureRateLimiter({ max: 3, windowMs: 60_000, now: () => clock })

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const exchange = fakeExchange()
    let refused = null
    limiter(exchange.req, exchange.res, (error) => { refused = error ?? null })
    assert.equal(refused, null, `attempt ${attempt + 1} must reach the route`)
    exchange.finish()
  }

  const blocked = fakeExchange()
  let refused = null
  limiter(blocked.req, blocked.res, (error) => { refused = error ?? null })

  assert.ok(refused instanceof TooManyRequestsError)
  assert.equal(refused.statusCode, 429)
  assert.equal(blocked.headers['Retry-After'], '60')
})

test('only a 401 counts as a failure, so a busy shared address is not throttled by successes', () => {
  const limiter = createFailureRateLimiter({ max: 2, windowMs: 60_000, now: () => 1_000 })

  const success = fakeExchange({ statusCode: 200 })
  limiter(success.req, success.res, () => {})
  success.finish()

  const redirect = fakeExchange({ statusCode: 302 })
  limiter(redirect.req, redirect.res, () => {})
  redirect.finish()

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const failure = fakeExchange({ statusCode: 401 })
    limiter(failure.req, failure.res, () => {})
    failure.finish()
  }

  const blocked = fakeExchange()
  let refused = null
  limiter(blocked.req, blocked.res, (error) => { refused = error ?? null })
  assert.ok(refused instanceof TooManyRequestsError)
})

test('addresses are counted separately and the window expires', () => {
  let clock = 1_000
  const limiter = createFailureRateLimiter({ max: 1, windowMs: 1_000, now: () => clock })

  const first = fakeExchange({ ip: '198.51.100.1' })
  limiter(first.req, first.res, () => {})
  first.finish()

  let refused = null
  const sameAddress = fakeExchange({ ip: '198.51.100.1' })
  limiter(sameAddress.req, sameAddress.res, (error) => { refused = error ?? null })
  assert.ok(refused instanceof TooManyRequestsError)

  const otherAddress = fakeExchange({ ip: '198.51.100.2' })
  refused = null
  limiter(otherAddress.req, otherAddress.res, (error) => { refused = error ?? null })
  assert.equal(refused, null, 'one address must not spend another address budget')

  clock += 1_001
  refused = null
  const afterWindow = fakeExchange({ ip: '198.51.100.1' })
  limiter(afterWindow.req, afterWindow.res, (error) => { refused = error ?? null })
  assert.equal(refused, null, 'the counter resets when the window ends')
})

test('the bucket map cannot grow without bound', () => {
  const store = new Map()
  let clock = 1_000
  const limiter = createFailureRateLimiter({ max: 1, windowMs: 60_000, now: () => clock, store })

  for (let index = 0; index < 10_001; index += 1) {
    const exchange = fakeExchange({ ip: `10.0.${Math.floor(index / 256)}.${index % 256}` })
    limiter(exchange.req, exchange.res, () => {})
    exchange.finish()
  }

  assert.ok(store.size <= 1, `the store kept ${store.size} keys`)
})

test('repeated wrong passwords are refused with 429 and a Retry-After over HTTP', async () => {
  const user = await fixtureUser()
  const harness = await createAuthHarness({ users: [user] })
  const app = createApp({ services: { auth: harness.auth } })

  await withServer(app, async (baseUrl) => {
    const attempt = () =>
      fetch(`${baseUrl}${API}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: user.email, password: 'definitely-not-the-password' }),
      })

    for (let index = 0; index < 10; index += 1) {
      const response = await attempt()
      assert.equal(response.status, 401, `attempt ${index + 1} is a credential failure`)
    }

    const blocked = await attempt()
    assert.equal(blocked.status, 429)
    assert.match(blocked.headers.get('retry-after') ?? '', /^\d+$/)

    const body = await blocked.json()
    assert.equal(body.success, false)
    assert.equal(body.message, 'Too many requests. Try again later.')

    // The refusal must not become an oracle: the correct password is refused too, and says nothing
    // about whether it was correct.
    const withCorrectPassword = await fetch(`${baseUrl}${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: user.email, password: PASSWORD }),
    })
    assert.equal(withCorrectPassword.status, 429)
  })
})

test('one bad attempt followed by a good one is never throttled', async () => {
  const harness = await createAuthHarness({ users: [await fixtureUser()] })
  const app = createApp({ services: { auth: harness.auth } })

  await withServer(app, async (baseUrl) => {
    const failed = await fetch(`${baseUrl}${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong-password-value' }),
    })
    assert.equal(failed.status, 401)

    const signedIn = await fetch(`${baseUrl}${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: (await fixtureUser()).email, password: PASSWORD }),
    })
    assert.equal(signedIn.status, 200)
  })
})
