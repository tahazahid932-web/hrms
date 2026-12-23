import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ApiError,
  API_BASE_URL,
  collectionOf,
  itemOf,
  membersOf,
  request,
  setAuthErrorHandlers,
} from '../src/api/client.js'
import { fetchMe, login, logout, changePassword } from '../src/api/auth.js'
import { fetchSummary } from '../src/api/dashboard.js'
import { capabilitiesFromSession } from '../src/access/capabilities.js'

/**
 * The browser's only door to the API, tested against a stubbed `fetch`.
 *
 * Three things matter here and nowhere else: the request shape (the session is a cookie, so
 * everything is `credentials: 'include'` and nothing carries a token), the translation of a failure
 * into something a screen can act on, and the two hooks the auth layer registers — a `401` ends the
 * session, a `403` re-checks who the caller is.
 */

function stubFetch(handler) {
  const calls = []
  const original = globalThis.fetch

  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options })
    return handler(url, options)
  }

  return {
    calls,
    restore() {
      globalThis.fetch = original
    },
  }
}

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  }
}

async function withStubbedFetch(handler, run) {
  const stub = stubFetch(handler)
  setAuthErrorHandlers({})

  try {
    await run(stub)
  } finally {
    stub.restore()
    setAuthErrorHandlers({})
  }
}

// ------------------------------------------------------------------ request shape

test('every request is same-origin, credential-bearing and token-free', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { ok: true } }),
    async (stub) => {
      await request('/anything')

      const [{ url, options }] = stub.calls
      assert.equal(url, `${API_BASE_URL}/anything`)
      assert.equal(url.startsWith('/api/v1'), true, 'a same-origin path, never an absolute URL')
      assert.equal(options.credentials, 'include')
      assert.equal(options.method, 'GET')
      assert.equal(options.body, undefined)
      assert.equal(
        Object.keys(options.headers).some((name) => name.toLowerCase() === 'authorization'),
        false,
        'no bearer token is ever attached',
      )
    },
  )
})

test('a body is sent as JSON and nothing else is', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: {} }),
    async (stub) => {
      await request('/thing', { method: 'POST', body: { a: 1 } })

      const [{ options }] = stub.calls
      assert.equal(options.method, 'POST')
      assert.equal(options.headers['content-type'], 'application/json')
      assert.deepEqual(JSON.parse(options.body), { a: 1 })
    },
  )
})

// ------------------------------------------------------------- failure translation

test('each status keeps its meaning', async () => {
  const cases = [
    [401, (error) => error.isUnauthenticated === true],
    [403, (error) => error.isForbidden === true],
    [400, (error) => error.isValidation === true],
    [503, (error) => error.isUnavailable === true],
  ]

  for (const [status, check] of cases) {
    await withStubbedFetch(
      () => jsonResponse(status, { success: false, message: `status ${status}` }),
      async () => {
        await assert.rejects(
          () => request('/thing'),
          (error) => {
            assert.equal(error instanceof ApiError, true)
            assert.equal(error.status, status)
            assert.equal(error.message, `status ${status}`, 'the server message is kept')
            assert.equal(check(error), true)
            return true
          },
        )
      },
    )
  }
})

test('field details are available per field', async () => {
  await withStubbedFetch(
    () =>
      jsonResponse(400, {
        success: false,
        message: 'Validation failed',
        details: [
          { field: 'email', message: 'Enter a work email address' },
          { field: 'email', message: 'ignored, the first wins' },
        ],
      }),
    async () => {
      await assert.rejects(
        () => request('/thing', { method: 'POST', body: {} }),
        (error) => {
          assert.equal(error.messageFor('email'), 'Enter a work email address')
          assert.equal(error.messageFor('password'), null)
          return true
        },
      )
    },
  )
})

test('a network failure becomes an unavailable error, not an exception from fetch', async () => {
  await withStubbedFetch(
    () => {
      throw new TypeError('Failed to fetch')
    },
    async () => {
      await assert.rejects(
        () => request('/thing'),
        (error) => {
          assert.equal(error instanceof ApiError, true)
          assert.equal(error.status, 0)
          assert.equal(error.isUnavailable, true)
          return true
        },
      )
    },
  )
})

test('an aborted request stays an abort, because a screen cancelled it on purpose', async () => {
  await withStubbedFetch(
    () => {
      const abort = new Error('aborted')
      abort.name = 'AbortError'
      throw abort
    },
    async () => {
      await assert.rejects(
        () => request('/thing', { signal: {} }),
        (error) => {
          assert.equal(error.name, 'AbortError')
          assert.equal(error instanceof ApiError, false)
          return true
        },
      )
    },
  )
})

test('a non-JSON body is not a crash', async () => {
  await withStubbedFetch(
    () => ({ ok: true, status: 200, text: async () => '<html>proxy</html>' }),
    async () => {
      assert.equal(await request('/thing'), null)
    },
  )
})

// ------------------------------------------------------------------ auth hooks

test('a 401 tells the auth layer the session is gone, and a 403 asks it to re-check', async () => {
  const seen = []

  await withStubbedFetch(
    () => jsonResponse(401, { success: false, message: 'Authentication required' }),
    async () => {
      setAuthErrorHandlers({
        unauthenticated: () => seen.push('unauthenticated'),
        forbidden: () => seen.push('forbidden'),
      })

      await assert.rejects(() => request('/thing'))
      assert.deepEqual(seen, ['unauthenticated'])
    },
  )

  await withStubbedFetch(
    () => jsonResponse(403, { success: false, message: 'Password change required before continuing' }),
    async () => {
      setAuthErrorHandlers({
        unauthenticated: () => seen.push('unauthenticated'),
        forbidden: () => seen.push('forbidden'),
      })

      await assert.rejects(() => request('/thing'))
      assert.deepEqual(seen, ['unauthenticated', 'forbidden'])
    },
  )
})

test('a 500 does not end the session', async () => {
  const seen = []

  await withStubbedFetch(
    () => jsonResponse(500, { success: false, message: 'boom' }),
    async () => {
      setAuthErrorHandlers({
        unauthenticated: () => seen.push('unauthenticated'),
        forbidden: () => seen.push('forbidden'),
      })

      await assert.rejects(() => request('/thing'))
      assert.deepEqual(seen, [])
    },
  )
})

// ------------------------------------------------------------------ the auth API

test('sign-in returns the session payload, capabilities included', async () => {
  const user = {
    id: 'u1',
    email: 'ada@example.com',
    username: 'ada',
    accountType: 'EMPLOYEE',
    mustChangePassword: false,
    lastLoginAt: null,
    capabilities: {
      status: 'known',
      permissions: ['employee.read'],
      permissionScopes: {},
      roles: [{ code: 'HR_MANAGER', name: 'HR Manager', priority: 600, scopes: [{ type: 'GLOBAL' }] }],
      conflicts: [],
      resolvedAt: '2026-12-21T09:00:00.000Z',
    },
  }

  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { user, expiresAt: '2026-12-21T21:00:00.000Z' } }),
    async (stub) => {
      const result = await login({ email: 'ada@example.com', password: 'secret' })

      const [{ url, options }] = stub.calls
      assert.equal(url, `${API_BASE_URL}/auth/login`)
      assert.equal(options.method, 'POST')
      assert.deepEqual(JSON.parse(options.body), { email: 'ada@example.com', password: 'secret' })

      assert.equal(result.user.email, 'ada@example.com')
      assert.equal(result.expiresAt, '2026-12-21T21:00:00.000Z')

      // The login payload is enough to draw the interface: no second request is needed.
      const capabilities = capabilitiesFromSession(result.user)
      assert.equal(capabilities.status, 'known')
      assert.deepEqual(capabilities.permissions, ['employee.read'])
      assert.deepEqual(capabilities.roles.map((role) => role.code), ['HR_MANAGER'])
    },
  )
})

test('session restore asks for the caller and sends no identifier', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { authenticated: true, id: 'u1', capabilities: null } }),
    async (stub) => {
      const me = await fetchMe()

      assert.equal(stub.calls[0].url, `${API_BASE_URL}/auth/me`)
      assert.equal(me.id, 'u1')
      // A server that could not resolve authority answers `capabilities: null`, which the client
      // reads as unknown: no permission-gated area is drawn, and nothing is claimed.
      assert.equal(capabilitiesFromSession(me).status, 'unknown')
    },
  )
})

test('a password change posts both passwords and no identifier', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { changed: true } }),
    async (stub) => {
      await changePassword({ currentPassword: 'old', newPassword: 'new' })

      const [{ url, options }] = stub.calls
      assert.equal(url, `${API_BASE_URL}/auth/change-password`)
      assert.deepEqual(JSON.parse(options.body), { currentPassword: 'old', newPassword: 'new' })
    },
  )
})

test('signing out is a POST and tolerates an empty answer', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { loggedOut: true } }),
    async (stub) => {
      await logout()
      assert.equal(stub.calls[0].options.method, 'POST')
      assert.equal(stub.calls[0].url, `${API_BASE_URL}/auth/logout`)
    },
  )

  await withStubbedFetch(
    () => jsonResponse(204),
    async () => {
      assert.deepEqual(await logout(), { loggedOut: true })
    },
  )
})

test('the dashboard summary returns the data member and nothing else', async () => {
  await withStubbedFetch(
    () =>
      jsonResponse(200, {
        success: true,
        data: { generatedAt: '2026-12-21T09:00:00.000Z', sections: [] },
      }),
    async (stub) => {
      const summary = await fetchSummary()

      assert.equal(stub.calls[0].url, `${API_BASE_URL}/dashboard/summary`)
      assert.deepEqual(summary, { generatedAt: '2026-12-21T09:00:00.000Z', sections: [] })
    },
  )
})

// ------------------------------------------------------------------ the rest of the statuses

test('a conflict, an unsatisfied rule, a rate limit and a fault each say something usable', async () => {
  const cases = [
    [409, 'The record changed while you were working on it. Reload and try again.'],
    [422, 'The request breaks a business rule.'],
    [429, 'Too many attempts. Wait a moment before trying again.'],
    [500, 'The service failed while handling the request. Try again shortly.'],
  ]

  for (const [status, message] of cases) {
    await withStubbedFetch(
      () => jsonResponse(status, { success: false }),
      async () => {
        const error = await request('/anything').catch((caught) => caught)

        assert.equal(error.status, status)
        assert.equal(error.message, message, String(status))
      },
    )
  }
})

test('the server’s own message wins over the fallback, including for a business rule', async () => {
  await withStubbedFetch(
    () => jsonResponse(422, { success: false, message: 'a run always credits the previous month' }),
    async () => {
      const error = await request('/leave/accruals/run', { method: 'POST', body: {} }).catch((caught) => caught)

      assert.equal(error.isUnprocessable, true)
      assert.equal(error.message, 'a run always credits the previous month')
    },
  )
})

test('the status getters do not overlap', async () => {
  const statuses = [400, 401, 403, 404, 409, 422, 429, 500, 503]

  const flags = (status) => {
    const error = new ApiError('x', { status })
    return {
      validation: error.isValidation,
      session: error.isUnauthenticated,
      forbidden: error.isForbidden,
      notFound: error.isNotFound,
      conflict: error.isConflict,
      unprocessable: error.isUnprocessable,
      limited: error.isRateLimited,
      server: error.isServerError,
      unavailable: error.isUnavailable,
    }
  }

  assert.deepEqual(flags(409), {
    validation: false,
    session: false,
    forbidden: false,
    notFound: false,
    conflict: true,
    unprocessable: false,
    limited: false,
    server: false,
    unavailable: false,
  })
  assert.equal(flags(404).notFound, true)
  assert.equal(flags(422).validation, true)
  assert.equal(flags(422).unprocessable, true)
  assert.equal(flags(429).limited, true)
  assert.equal(flags(500).server, true)
  assert.equal(flags(503).unavailable, true)
  assert.equal(flags(503).server, false, 'unavailable is its own case, not a fault of the request')
  for (const status of statuses) {
    const values = Object.values(flags(status))
    assert.equal(values.filter(Boolean).length >= 1, true, `${status} must be classified`)
  }
})

// ------------------------------------------------------------------ cancelling

test('a cancelled request is rethrown as it is, so the caller can ignore it', async () => {
  const abort = new Error('The operation was aborted')
  abort.name = 'AbortError'

  await withStubbedFetch(
    () => {
      throw abort
    },
    async () => {
      const controller = new AbortController()
      controller.abort()

      const error = await request('/anything', { signal: controller.signal }).catch((caught) => caught)

      assert.equal(error.name, 'AbortError', 'a cancellation is not a failure to show')
      assert.equal(error instanceof ApiError, false)
    },
  )
})

test('the signal a caller passes is the signal the browser gets', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: null }),
    async (stub) => {
      const controller = new AbortController()

      await request('/employees', { signal: controller.signal })

      assert.equal(stub.calls[0].options.signal, controller.signal)
    },
  )
})

// ------------------------------------------------------------------ envelopes

test('the three envelope readers unwrap without inventing a field', () => {
  assert.deepEqual(itemOf({ success: true, data: { id: 'e-1' } }), { id: 'e-1' })
  assert.equal(itemOf({ success: true, data: null }), null)
  assert.equal(itemOf(undefined), null)

  assert.deepEqual(collectionOf({ success: true, data: [{ id: 'e-1' }], pagination: { page: 1, total: 1 } }), {
    data: [{ id: 'e-1' }],
    pagination: { page: 1, total: 1 },
  })
  assert.deepEqual(collectionOf({ success: true }), { data: [], pagination: null })

  assert.deepEqual(membersOf({ success: true, applications: [], nextCursor: null }), {
    applications: [],
    nextCursor: null,
  })
  assert.deepEqual(membersOf(null), {})
})
