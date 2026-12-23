import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequestContext } from '../src/middleware/requestContext.js'
import { appWithServices } from './support/http.js'

/**
 * Correlation identifiers.
 *
 * Two things are being pinned here: every response carries one, and a caller cannot choose what
 * lands in the header or the log. The second is the security half — an unvalidated inbound value is
 * a header-injection and log-injection primitive.
 */

function run(middleware, { inbound } = {}) {
  const headers = {}
  const res = { setHeader: (name, value) => { headers[name] = value } }
  const req = { get: (name) => (name === 'x-request-id' ? inbound : undefined) }

  let called = false
  middleware(req, res, () => { called = true })

  return { req, headers, called }
}

test('an absent identifier is generated and echoed', () => {
  const { req, headers, called } = run(createRequestContext({ generate: () => 'generated-id-0001' }))

  assert.equal(called, true)
  assert.equal(req.id, 'generated-id-0001')
  assert.equal(headers['X-Request-Id'], 'generated-id-0001')
})

test('a well-formed inbound identifier is kept, so a proxy can own the value', () => {
  const { req } = run(createRequestContext(), { inbound: 'proxy-7f3a9c21-01' })

  assert.equal(req.id, 'proxy-7f3a9c21-01')
})

test('a malformed inbound identifier is replaced rather than trusted', () => {
  const attempts = [
    'short',
    'has space and more',
    'line\nbreak-injected',
    'quote"injected',
    'x'.repeat(129),
  ]

  for (const inbound of attempts) {
    const { req } = run(createRequestContext({ generate: () => 'safe-generated-1' }), { inbound })
    assert.equal(req.id, 'safe-generated-1', `inbound value ${JSON.stringify(inbound)} must not be used`)
  }
})

test('every response of a built app carries an identifier, including an error response', async () => {
  const app = appWithServices({})
  const server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))

  try {
    const { port } = server.address()

    const ok = await fetch(`http://127.0.0.1:${port}/api/v1/health`)
    assert.equal(typeof ok.headers.get('x-request-id'), 'string')
    assert.match(ok.headers.get('x-request-id'), /^[A-Za-z0-9._:-]{8,128}$/)

    const missing = await fetch(`http://127.0.0.1:${port}/api/v1/does-not-exist`)
    assert.equal(missing.status, 404)
    assert.equal(typeof missing.headers.get('x-request-id'), 'string')

    const echoed = await fetch(`http://127.0.0.1:${port}/api/v1/health`, {
      headers: { 'x-request-id': 'caller-supplied-0001' },
    })
    assert.equal(echoed.headers.get('x-request-id'), 'caller-supplied-0001')
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
