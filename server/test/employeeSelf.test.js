import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import { resolveSelfEmployee, SELF_EMPLOYEE_DENIAL } from '../src/authorization/employeeSelf.js'
import { createAuthenticate } from '../src/middleware/authenticate.js'
import { createAuthorizationGuards } from '../src/middleware/authorize.js'
import { createAuditService } from '../src/services/audit.service.js'
import errorHandler from '../src/middleware/errorHandler.js'
import { createFakeDb } from './support/fakeDb.js'
import { EMPLOYEE, employeeRow } from './support/employeeFixtures.js'
import { TEST_PRINCIPAL, TEST_SESSION_COOKIE, stubAuthService, withServer } from './support/http.js'

/**
 * Employee self-service resolution and guard (Milestone A7, phase 1).
 *
 * The point of these tests is that "who am I" has exactly one answer and it comes from the
 * session. Every refusal is the same 403, and the cause exists only in the server log.
 */

const OTHER_USER = '00000000-0000-4000-8000-0000000000cc'
const SELF_EMPLOYEE_KEYS = [
  'branchId',
  'departmentId',
  'employmentStatusId',
  'id',
  'isActive',
  'terminationDate',
  'userId',
]

/** A logger that records what the guard tried to log, so no console noise and the reason is assertable. */
function recordingLogger() {
  const warnings = []
  return { warnings, warn: (message) => warnings.push(message) }
}

function linkedEmployee(overrides = {}) {
  return employeeRow({ userId: TEST_PRINCIPAL.id, ...overrides })
}

function buildApp({ employees = [], logger = recordingLogger(), principal = TEST_PRINCIPAL } = {}) {
  const db = createFakeDb({ seed: { employee: employees } })
  const audit = createAuditService({ getDb: () => db })
  const guards = createAuthorizationGuards({
    resolveSelf: ({ userId }) => resolveSelfEmployee({ db, userId }),
    logger,
  })

  const app = express()
  app.use(express.json())
  app.use(createAuthenticate({ auth: stubAuthService({ principal }) }))

  const whoAmI = (req, res) => {
    res.json({
      success: true,
      data: {
        employeeId: req.selfEmployee.id,
        employeeUserId: req.selfEmployee.userId,
        keys: Object.keys(req.selfEmployee).sort(),
        scope: req.authz.scope.type,
        permission: req.authz.permission,
        roleCode: req.authz.roleCode,
      },
    })
  }

  app.get('/self', guards.requireOwnEmployee(), whoAmI)
  app.get('/self/:employeeId', guards.requireOwnEmployee(), whoAmI)
  app.post('/self/corrections', guards.requireOwnEmployee(), whoAmI)

  app.post('/self/audited', guards.requireOwnEmployee(), async (req, res, next) => {
    try {
      const row = await audit.record(
        {
          actorType: 'USER',
          actorUserId: req.auth.user.id,
          action: 'CREATE',
          module: 'ATTENDANCE',
          entityType: 'att_attendance_record',
          entityId: req.selfEmployee.id,
          reason: 'check-in',
        },
        { db },
      )

      res.json({
        success: true,
        data: { auditActorUserId: row.actorUserId, employeeUserId: req.selfEmployee.userId },
      })
    } catch (error) {
      next(error)
    }
  })

  app.use(errorHandler)

  return { app, db, logger, audit }
}

function get(baseUrl, path, { cookie = TEST_SESSION_COOKIE, body } = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(cookie === null ? {} : { cookie }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

// --- resolver -------------------------------------------------------------------------------

test('the resolver returns the single live employee linked to the user', async () => {
  const db = createFakeDb({ seed: { employee: [linkedEmployee()] } })

  const { employee, reason } = await resolveSelfEmployee({ db, userId: TEST_PRINCIPAL.id })

  assert.equal(reason, null)
  assert.equal(employee.id, EMPLOYEE.a1)
  assert.equal(employee.userId, TEST_PRINCIPAL.id)
  assert.equal(employee.isActive, true)
  assert.equal(employee.terminationDate, null)
})

test('the resolver returns only the fields downstream services need', async () => {
  const db = createFakeDb({ seed: { employee: [linkedEmployee()] } })

  const { employee } = await resolveSelfEmployee({ db, userId: TEST_PRINCIPAL.id })

  assert.deepEqual(Object.keys(employee).sort(), SELF_EMPLOYEE_KEYS)
  for (const personalField of ['firstName', 'lastName', 'workEmail', 'personalEmail', 'dateOfBirth', 'employeeNumber']) {
    assert.equal(personalField in employee, false, `${personalField} must not leave the resolver`)
  }
})

test('a user with no employee record is refused with NOT_LINKED', async () => {
  const db = createFakeDb({
    seed: { employee: [employeeRow({ id: EMPLOYEE.b1, workEmail: 'other@example.com', userId: OTHER_USER })] },
  })

  assert.deepEqual(await resolveSelfEmployee({ db, userId: TEST_PRINCIPAL.id }), {
    employee: null,
    reason: SELF_EMPLOYEE_DENIAL.NOT_LINKED,
  })
})

test('a soft-deleted employee is refused, and reported as DELETED rather than unlinked', async () => {
  const db = createFakeDb({
    seed: { employee: [linkedEmployee({ deletedAt: new Date('2026-12-01T00:00:00.000Z') })] },
  })

  assert.deepEqual(await resolveSelfEmployee({ db, userId: TEST_PRINCIPAL.id }), {
    employee: null,
    reason: SELF_EMPLOYEE_DENIAL.DELETED,
  })
})

test('two live employee records for one user fail closed instead of picking one', async () => {
  const db = createFakeDb({
    seed: {
      employee: [
        linkedEmployee(),
        linkedEmployee({ id: EMPLOYEE.b1, employeeNumber: 'EMP-0003', workEmail: 'second@example.com' }),
      ],
    },
  })

  assert.deepEqual(await resolveSelfEmployee({ db, userId: TEST_PRINCIPAL.id }), {
    employee: null,
    reason: SELF_EMPLOYEE_DENIAL.AMBIGUOUS,
  })
})

test('a missing or malformed principal never reaches the database', async () => {
  const explodingDb = {
    employee: {
      findMany() {
        throw new Error('the resolver must not query without a principal')
      },
    },
  }

  for (const userId of [undefined, null, '', 42]) {
    assert.deepEqual(await resolveSelfEmployee({ db: explodingDb, userId }), {
      employee: null,
      reason: SELF_EMPLOYEE_DENIAL.INVALID_PRINCIPAL,
    })
  }
})

// --- guard over HTTP ------------------------------------------------------------------------

test('an unauthenticated request is refused with 401 before any resolution', async () => {
  const { app } = buildApp({ employees: [linkedEmployee()] })

  await withServer(app, async (baseUrl) => {
    const response = await get(baseUrl, '/self', { cookie: null })

    assert.equal(response.status, 401)
    assert.equal((await response.json()).success, false)
  })
})

test('an authenticated user with no employee record is refused with a bare 403', async () => {
  const logger = recordingLogger()
  const { app } = buildApp({ employees: [], logger })

  await withServer(app, async (baseUrl) => {
    const response = await get(baseUrl, '/self')

    assert.equal(response.status, 403)
    const body = await response.json()
    assert.equal(body.success, false)
    assert.equal(body.data, undefined)
    assert.deepEqual(logger.warnings, ['Self-service authorization refused: NOT_LINKED'])
  })
})

test('a soft-deleted employee linkage is refused with 403', async () => {
  const logger = recordingLogger()
  const { app } = buildApp({
    employees: [linkedEmployee({ deletedAt: new Date('2026-12-01T00:00:00.000Z') })],
    logger,
  })

  await withServer(app, async (baseUrl) => {
    assert.equal((await get(baseUrl, '/self')).status, 403)
    assert.deepEqual(logger.warnings, ['Self-service authorization refused: DELETED'])
  })
})

test('an ambiguous linkage fails closed with 403', async () => {
  const logger = recordingLogger()
  const { app } = buildApp({
    employees: [
      linkedEmployee(),
      linkedEmployee({ id: EMPLOYEE.b1, employeeNumber: 'EMP-0003', workEmail: 'second@example.com' }),
    ],
    logger,
  })

  await withServer(app, async (baseUrl) => {
    assert.equal((await get(baseUrl, '/self')).status, 403)
    assert.deepEqual(logger.warnings, ['Self-service authorization refused: AMBIGUOUS'])
  })
})

test('exactly one live employee is allowed, and the session fills in the identity', async () => {
  const { app } = buildApp({ employees: [linkedEmployee()] })

  await withServer(app, async (baseUrl) => {
    const response = await get(baseUrl, '/self')
    assert.equal(response.status, 200)

    const { data } = await response.json()
    assert.equal(data.employeeId, EMPLOYEE.a1)
    assert.equal(data.employeeUserId, TEST_PRINCIPAL.id)
    assert.equal(data.scope, 'SELF')
    assert.equal(data.permission, null)
    assert.equal(data.roleCode, null)
  })
})

test('a client-supplied employee id cannot override the resolved employee', async () => {
  const { app } = buildApp({ employees: [linkedEmployee()] })

  await withServer(app, async (baseUrl) => {
    const asPathParameter = await get(baseUrl, `/self/${EMPLOYEE.b1}`)
    assert.equal(asPathParameter.status, 200)
    assert.equal((await asPathParameter.json()).data.employeeId, EMPLOYEE.a1)

    const asQuery = await get(baseUrl, `/self?employeeId=${EMPLOYEE.b1}`)
    assert.equal((await asQuery.json()).data.employeeId, EMPLOYEE.a1)

    const asBody = await get(baseUrl, '/self/corrections', { body: { employeeId: EMPLOYEE.b1 } })
    assert.equal((await asBody.json()).data.employeeId, EMPLOYEE.a1)
  })
})

test('the audit actor is the session principal, and the record belongs to the same user', async () => {
  const { app, db } = buildApp({ employees: [linkedEmployee()] })

  await withServer(app, async (baseUrl) => {
    const response = await get(baseUrl, '/self/audited', { body: {} })
    assert.equal(response.status, 200)

    const { data } = await response.json()
    assert.equal(data.auditActorUserId, TEST_PRINCIPAL.id)
    assert.equal(data.employeeUserId, TEST_PRINCIPAL.id)

    const [row] = db.$store.auditLog
    assert.equal(row.actorUserId, TEST_PRINCIPAL.id)
    assert.equal(row.actorType, 'USER')
    assert.equal(row.module, 'ATTENDANCE')
  })
})

// --- regressions in the existing guards ------------------------------------------------------

function buildGuardApp(guards) {
  const app = express()
  app.use(express.json())
  app.use(createAuthenticate({ auth: stubAuthService({ principal: TEST_PRINCIPAL }) }))

  app.get('/permitted', guards.requirePermission('employee.read', { scope: { type: 'GLOBAL' } }), (req, res) =>
    res.json({ success: true, data: { permission: req.authz.permission } }),
  )
  app.get('/restricted', guards.requirePermission('employee.terminate', { scope: { type: 'GLOBAL' } }), (req, res) =>
    res.json({ success: true }),
  )
  app.get('/users/:userId', guards.requireSelf(), (req, res) => res.json({ success: true }))

  app.use(errorHandler)

  return app
}

function stubAuthorization({ allowed }) {
  return {
    async authorize({ permission }) {
      return permission === allowed
        ? { allowed: true, roleCode: 'HR_ADMIN' }
        : { allowed: false, roleCode: null, reason: 'NO_PERMISSION' }
    },
  }
}

test('requirePermission is unchanged: a grant passes, a missing grant is refused', async () => {
  const guards = createAuthorizationGuards({ authorization: stubAuthorization({ allowed: 'employee.read' }) })
  const app = buildGuardApp(guards)

  await withServer(app, async (baseUrl) => {
    const allowed = await get(baseUrl, '/permitted')
    assert.equal(allowed.status, 200)
    assert.equal((await allowed.json()).data.permission, 'employee.read')

    assert.equal((await get(baseUrl, '/restricted')).status, 403)
  })
})

test('requireSelf is unchanged: only the principal’s own user id passes', async () => {
  const guards = createAuthorizationGuards({ authorization: stubAuthorization({ allowed: null }) })
  const app = buildGuardApp(guards)

  await withServer(app, async (baseUrl) => {
    assert.equal((await get(baseUrl, `/users/${TEST_PRINCIPAL.id}`)).status, 200)
    assert.equal((await get(baseUrl, `/users/${OTHER_USER}`)).status, 403)
  })
})
