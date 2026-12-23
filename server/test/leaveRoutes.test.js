import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { ForbiddenError } from '../src/utils/AppError.js'
import { TEST_SESSION_COOKIE, stubAuthService, withServer } from './support/http.js'

/**
 * Route wiring for `/api/v1/leave` (LM-6 RBAC).
 *
 * Guards are stubbed so the test can assert *which* permission each route demands and that the
 * literal paths are not captured by `/:id`. The session layer is real: without a cookie every route
 * is 401 before any guard runs.
 */

const SELF_EMPLOYEE = { id: '00000000-0000-4000-8000-0000000000ee', employeeCode: 'EMP-0777' }

function recordingGuards({ allow = true } = {}) {
  const calls = []
  const guards = {
    calls,
    requirePermission(permission) {
      return async (req, res, next) => {
        calls.push({ type: 'permission', permission, method: req.method, path: req.path })
        if (allow !== true) {
          next(new ForbiddenError())
          return
        }
        next()
      }
    },
    requireSelf() {
      return async (req, res, next) => next()
    },
    requireOwnEmployee() {
      return async (req, res, next) => {
        calls.push({ type: 'self', method: req.method, path: req.path })
        req.selfEmployee = SELF_EMPLOYEE
        next()
      }
    },
    requireSelfOrPermission() {
      return async (req, res, next) => next()
    },
  }

  return guards
}

function stubLeaveService(overrides = {}) {
  return {
    async listMine({ employeeId }) {
      return { applications: [{ employeeId }], total: 1 }
    },
    async create({ employeeId, input }) {
      return { application: { id: 'app-1', employeeId, totalDays: 2, leaveTypeId: input.leaveTypeId }, totalDays: 2 }
    },
    async preview() {
      return { eligible: true, workingDays: 2 }
    },
    async pendingFor() {
      return { applications: [], total: 0 }
    },
    async approve({ applicationId }) {
      return { application: { id: applicationId, status: 'APPROVED' }, outcome: 'APPROVED' }
    },
    ...overrides,
  }
}

function buildApp({ guards = recordingGuards(), service = stubLeaveService() } = {}) {
  return createApp({
    services: { auth: stubAuthService(), leave: service },
    guards,
  })
}

async function request(baseUrl, path, { method = 'GET', body = null, cookie = TEST_SESSION_COOKIE } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(cookie === null ? {} : { cookie }),
      ...(body === null ? {} : { 'content-type': 'application/json' }),
    },
    body: body === null ? undefined : JSON.stringify(body),
  })

  return { status: response.status, json: await response.json().catch(() => null) }
}

test('leave routes require a session before any guard runs', async () => {
  const app = buildApp()

  await withServer(app, async (baseUrl) => {
    const result = await request(baseUrl, '/api/v1/leave/me/requests', { cookie: null })
    assert.equal(result.status, 401)
  })
})

test('self-service routes resolve the employee from the session and never from the body', async () => {
  const guards = recordingGuards()
  const seen = []
  const app = buildApp({
    guards,
    service: stubLeaveService({
      async create({ employeeId, input }) {
        seen.push({ employeeId, input })
        return { application: { id: 'app-1' }, totalDays: input.startDate }
      },
    }),
  })

  await withServer(app, async (baseUrl) => {
    // A body that tries to name another employee is refused as an unknown field: the actor is never
    // read from the request body.
    const impersonation = await request(baseUrl, '/api/v1/leave/me/requests', {
      method: 'POST',
      body: {
        leaveTypeId: '00000000-0000-4000-8000-000000000001',
        startDate: '2026-12-21',
        endDate: '2026-12-22',
        reason: 'a family commitment abroad',
        employeeId: '00000000-0000-4000-8000-0000000000ff',
      },
    })

    assert.equal(impersonation.status, 400)
    assert.equal(seen.length, 0)

    const created = await request(baseUrl, '/api/v1/leave/me/requests', {
      method: 'POST',
      body: {
        leaveTypeId: '00000000-0000-4000-8000-000000000001',
        startDate: '2026-12-21',
        endDate: '2026-12-22',
        reason: 'a family commitment abroad',
      },
    })

    assert.equal(created.status, 201)
    assert.equal(seen[0].employeeId, SELF_EMPLOYEE.id)

    const list = await request(baseUrl, '/api/v1/leave/me/requests')
    assert.equal(list.status, 200)
    assert.equal(list.json.applications[0].employeeId, SELF_EMPLOYEE.id)
  })
})

test('the preview path is not captured by the request identifier route', async () => {
  const guards = recordingGuards()
  const app = buildApp({ guards })

  await withServer(app, async (baseUrl) => {
    const result = await request(baseUrl, '/api/v1/leave/me/requests/preview', {
      method: 'POST',
      body: {
        leaveTypeId: '00000000-0000-4000-8000-000000000001',
        startDate: '2026-12-21',
        endDate: '2026-12-22',
      },
    })

    assert.equal(result.status, 200)
    assert.equal(result.json.data.workingDays, 2)
  })
})

test('each administrative route demands the leave permission that matches its effect', async () => {
  const guards = recordingGuards()
  const app = buildApp({ guards })

  await withServer(app, async (baseUrl) => {
    await request(baseUrl, '/api/v1/leave/queue')
    await request(baseUrl, '/api/v1/leave/requests/00000000-0000-4000-8000-0000000000aa/approve', {
      method: 'POST',
      body: { decision: 'APPROVE', comment: 'ok' },
    })
    await request(baseUrl, '/api/v1/leave/accruals/run', {
      method: 'POST',
      body: { periodYear: 2026, periodMonth: 3 },
    })
    await request(baseUrl, '/api/v1/leave/balances/00000000-0000-4000-8000-0000000000bb')
    await request(baseUrl, '/api/v1/leave/requests')
  })

  const demanded = guards.calls.filter((call) => call.type === 'permission').map((call) => call.permission)

  assert.deepEqual(demanded, [
    'leave.approve',
    'leave.approve',
    'leave_accrual.execute',
    'leave_balance.read',
    'leave.read',
  ])
})

test('a refused permission is a 403, not a 500', async () => {
  const guards = recordingGuards({ allow: false })
  const app = buildApp({ guards })

  await withServer(app, async (baseUrl) => {
    const result = await request(baseUrl, '/api/v1/leave/queue')
    assert.equal(result.status, 403)
    assert.equal(result.json.success, false)
  })
})

test('an approval decision is validated before the service sees it', async () => {
  const guards = recordingGuards()
  let called = false
  const app = buildApp({
    guards,
    service: stubLeaveService({
      async approve() {
        called = true
        return { outcome: 'APPROVED' }
      },
    }),
  })

  await withServer(app, async (baseUrl) => {
    const result = await request(baseUrl, '/api/v1/leave/requests/00000000-0000-4000-8000-0000000000aa/approve', {
      method: 'POST',
      body: { decision: 'MAYBE' },
    })

    assert.equal(result.status, 400)
    assert.equal(called, false)
  })
})
