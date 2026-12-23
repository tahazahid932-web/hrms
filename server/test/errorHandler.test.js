import assert from 'node:assert/strict'
import test from 'node:test'
import { createErrorHandler } from '../src/middleware/errorHandler.js'
import { ForbiddenError, ValidationError } from '../src/utils/AppError.js'

/**
 * What the error handler writes, and what it refuses to write.
 *
 * A production process that logs nothing about its own faults cannot be operated; a process that
 * logs the wrong thing leaks credentials. Both halves are asserted here.
 */

function capture() {
  const entries = { error: [], warn: [] }

  return {
    entries,
    log: {
      error: (message, line) => entries.error.push({ message, line }),
      warn: (message, line) => entries.warn.push({ message, line }),
      log: () => {},
    },
  }
}

function run({ error, isProduction = true, requestId = 'request-0001' }) {
  const { entries, log } = capture()
  const handler = createErrorHandler({ isProduction, log })

  const response = {
    headersSent: false,
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
  }

  const req = {
    id: requestId,
    method: 'POST',
    originalUrl: '/api/v1/leave/applications',
    headers: { cookie: 'sw_session=secret-token', authorization: 'Bearer secret' },
    body: { password: 'secret-password' },
  }

  handler(error, req, response, () => {})
  return { entries, response }
}

test('an unexpected fault is logged in production with its request id and stack', () => {
  const error = new Error('connection reset by peer')
  const { entries, response } = run({ error })

  assert.equal(response.statusCode, 500)
  assert.deepEqual(response.body, { success: false, message: 'Internal server error' })

  assert.equal(entries.error.length, 1)
  const [{ message, line }] = entries.error
  assert.equal(message, '[api] unexpected error')
  assert.equal(line.level, 'error')
  assert.equal(line.requestId, 'request-0001')
  assert.equal(line.statusCode, 500)
  assert.equal(line.message, 'connection reset by peer')
  assert.match(line.stack, /connection reset by peer/)

  const serialised = JSON.stringify(line)
  for (const secret of ['secret-token', 'secret-password', 'Bearer secret']) {
    assert.equal(serialised.includes(secret), false, `${secret} must not reach a log line`)
  }
})

test('a client error is not logged in production, and the client learns nothing extra', () => {
  const { entries, response } = run({
    error: new ValidationError('Validation failed', [{ field: 'email', message: 'is required' }]),
  })

  assert.equal(response.statusCode, 400)
  assert.deepEqual(response.body.details, [{ field: 'email', message: 'is required' }])
  assert.equal(entries.error.length, 0)
  assert.equal(entries.warn.length, 0)
})

test('a refusal is logged outside production so a developer can see it', () => {
  const { entries } = run({ error: new ForbiddenError(), isProduction: false })

  assert.equal(entries.warn.length, 1)
  assert.equal(entries.warn[0].line.requestId, 'request-0001')
})

test('a non-operational AppError is not echoed to the client even though it is logged', () => {
  const error = new ValidationError('boom')
  error.isOperational = false

  const { entries, response } = run({ error })

  assert.equal(response.statusCode, 400)
  assert.equal(response.body.message, 'Internal server error')
  assert.equal(entries.error.length, 1)
})

test('a response that has already started is handed back to Express', () => {
  const { log } = capture()
  const handler = createErrorHandler({ isProduction: true, log })
  const response = { headersSent: true, status: () => response, json: () => response }

  let forwarded = null
  handler(new Error('late'), { id: 'r', method: 'GET', originalUrl: '/' }, response, (error) => {
    forwarded = error
  })

  assert.equal(forwarded.message, 'late')
})
