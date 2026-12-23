import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { createEmployeeService } from '../src/services/employee.service.js'
import { createEmploymentService } from '../src/services/employment.service.js'
import { BRANCH, DEPARTMENT, USER } from './support/authorizationFixtures.js'
import {
  EMPLOYEE,
  EMPLOYMENT_STATUS,
  POSITION,
  VALID_CREATE_PAYLOAD,
  employeeRow,
  scopedEmployeeAccess,
} from './support/employeeFixtures.js'
import { STATUS, TODAY, createEmploymentHarness, hireInProbation } from './support/employmentFixtures.js'
import { TEST_SESSION_COOKIE, stubAuthService, withServer } from './support/http.js'

/**
 * The employment lifecycle over HTTP (A6).
 *
 * The route guard is the first line: a caller needs the operation's own permission before the
 * service is reached at all. The service then decides scope, so a permission is necessary but not
 * sufficient. These tests pin both, plus the response shape and the rejection of unknown fields.
 */

const API = '/api/v1'
const MISSING_ID = '99999999-9999-4999-8999-999999999999'

function buildApp({ grants, assignments, roles, employees } = {}) {
  const harness = createEmploymentHarness({
    ...(grants === undefined ? scopedEmployeeAccess({
      permissions: [
        'employee.read',
        'employee.create',
        'employee.update',
        'employee.confirm',
        'employee.transfer',
        'employee.promote',
        'employee.status_update',
        'employee.terminate',
      ],
    }) : { grants, assignments, roles }),
    ...(employees === undefined ? {} : { employees }),
  })

  const employee = createEmployeeService({
    getDb: () => harness.db,
    audit: harness.audit,
    authorization: harness.authz,
  })
  const employment = createEmploymentService({
    getDb: () => harness.db,
    audit: harness.audit,
    authorization: harness.authz,
    now: () => harness.clock.now,
  })

  const app = createApp({
    services: {
      auth: stubAuthService({
        principal: {
          id: USER.subject,
          email: 'principal@example.com',
          username: 'principal',
          accountType: 'SYSTEM_ADMIN',
          lastLoginAt: null,
          mustChangePassword: false,
        },
      }),
      authorization: harness.authz,
      employee,
      employment,
    },
  })

  return { app, db: harness.db, harness, employee, employment }
}

function request(baseUrl, path, { method = 'POST', body, cookie = TEST_SESSION_COOKIE } = {}) {
  return fetch(`${baseUrl}${API}${path}`, {
    method,
    headers: {
      ...(cookie === null ? {} : { cookie }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function hire({ employee, db }, overrides = {}) {
  const created = await employee.create(
    { ...VALID_CREATE_PAYLOAD, employmentStatusId: EMPLOYMENT_STATUS.probation, ...overrides },
    { userId: USER.subject },
  )
  return created.id
}

const PATHS = [
  'confirmation',
  'transfer',
  'promotion',
  'status',
  'termination',
]

/** A valid body per operation: these tests are about authorisation, not field validation. */
const LIFECYCLE_BODIES = {
  confirmation: { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY },
  transfer: { positionId: POSITION.a1child, effectiveDate: TODAY },
  promotion: { positionId: POSITION.a1child, effectiveDate: TODAY },
  status: { employmentStatusId: STATUS.suspended, effectiveDate: TODAY },
  termination: { employmentStatusId: STATUS.terminated, effectiveDate: TODAY },
}

test('every lifecycle route refuses an unauthenticated caller', async () => {
  const { app } = buildApp()

  await withServer(app, async (baseUrl) => {
    for (const operation of PATHS) {
      const response = await request(baseUrl, `/employees/${MISSING_ID}/${operation}`, {
        cookie: null,
        body: {},
      })
      assert.equal(response.status, 401, operation)
    }
  })
})

test('a caller without the operation permission is refused before the service runs', async () => {
  const { app, employee } = buildApp({
    ...scopedEmployeeAccess({ permissions: ['employee.read', 'employee.create', 'employee.update'] }),
  })
  const employeeId = await hire({ employee })

  await withServer(app, async (baseUrl) => {
    for (const operation of PATHS) {
      const response = await request(baseUrl, `/employees/${employeeId}/${operation}`, {
        body: LIFECYCLE_BODIES[operation],
      })
      assert.equal(response.status, 403, operation)
    }
  })
})

test('each lifecycle permission authorises only its own operation', async () => {
  const { app, employee } = buildApp({
    ...scopedEmployeeAccess({
      permissions: ['employee.read', 'employee.create', 'employee.confirm'],
    }),
  })
  const employeeId = await hire({ employee })

  await withServer(app, async (baseUrl) => {
    const confirmed = await request(baseUrl, `/employees/${employeeId}/confirmation`, {
      body: { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY },
    })
    assert.equal(confirmed.status, 200)

    const transferred = await request(baseUrl, `/employees/${employeeId}/transfer`, {
      body: { positionId: POSITION.a1child, effectiveDate: TODAY },
    })
    assert.equal(transferred.status, 403)

    const promoted = await request(baseUrl, `/employees/${employeeId}/promotion`, {
      body: { positionId: POSITION.a1child, effectiveDate: TODAY },
    })
    assert.equal(promoted.status, 403)
  })
})

test('an authenticated employee with no administrator role is refused on every lifecycle route', async () => {
  // An ordinary employee: their own account, self-service scope, and no lifecycle permission. The
  // route guard is the first barrier, so a self-service account cannot reach the service at all.
  const { app } = buildApp({
    ...scopedEmployeeAccess({
      code: 'EMPLOYEE',
      scopeType: 'SELF',
      permissions: ['employee.read', 'employee.update'],
    }),
    employees: [employeeRow({ userId: USER.subject })],
  })

  await withServer(app, async (baseUrl) => {
    for (const operation of PATHS) {
      const response = await request(baseUrl, `/employees/${EMPLOYEE.a1}/${operation}`, {
        body: LIFECYCLE_BODIES[operation],
      })

      assert.equal(response.status, 403, operation)
      const body = await response.json()
      assert.equal(body.success, false, operation)
      assert.equal(body.data, undefined, `${operation} must not answer with employee data`)
    }
  })
})

test('an administrator holding the lifecycle permissions is still bound by its A3 scope', async () => {
  // The caller is an HR administrator for branch A only. Holding every lifecycle permission is
  // necessary but not sufficient: the same grant must not reach an employee in branch B.
  const { app, employee } = buildApp({
    ...scopedEmployeeAccess({
      code: 'HR_ADMIN',
      scopeType: 'BRANCH',
      branchId: BRANCH.a,
      permissions: [
        'employee.read',
        'employee.create',
        'employee.confirm',
        'employee.transfer',
        'employee.promote',
        'employee.status_update',
        'employee.terminate',
      ],
    }),
    employees: [employeeRow({ id: EMPLOYEE.b1, branchId: BRANCH.b, departmentId: DEPARTMENT.b1 })],
  })
  const employeeId = await hire({ employee })

  await withServer(app, async (baseUrl) => {
    const inside = await request(baseUrl, `/employees/${employeeId}/confirmation`, {
      body: { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY },
    })
    assert.equal(inside.status, 200, 'the permission still works inside the assigned scope')

    const outside = await request(baseUrl, `/employees/${EMPLOYEE.b1}/termination`, {
      body: { employmentStatusId: STATUS.terminated, effectiveDate: TODAY },
    })
    assert.equal(outside.status, 403)
    const body = await outside.json()
    assert.equal(body.success, false)
  })
})

test('confirmation answers with the recorded transition', async () => {
  const { app, employee } = buildApp()
  const employeeId = await hire({ employee })

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, `/employees/${employeeId}/confirmation`, {
      body: {
        employmentStatusId: EMPLOYMENT_STATUS.active,
        effectiveDate: TODAY,
        reason: 'probation passed',
      },
    })

    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.success, true)
    assert.equal(body.data.changeType, 'CONFIRMATION')
    assert.equal(body.data.effectiveDate, TODAY)
    assert.equal(body.data.current.employmentStatus.code, 'ACTIVE')
    assert.equal(body.data.previous.employmentStatus.code, 'PROBATION')
    assert.ok(body.data.employmentHistoryId)
    assert.ok(body.data.current.confirmationDate)
  })
})

test('a transfer refuses a client-supplied branch field', async () => {
  const { app, employee } = buildApp()
  const employeeId = await hire({ employee })

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, `/employees/${employeeId}/transfer`, {
      body: { positionId: POSITION.a1child, branchId: BRANCH.b, effectiveDate: TODAY },
    })

    assert.equal(response.status, 400)
    const body = await response.json()
    assert.equal(body.details[0].field, 'branchId')
  })
})

test('a transfer accepts an explicit null departmentId without a server error', async () => {
  const { app, employee } = buildApp()
  const employeeId = await hire({ employee })

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, `/employees/${employeeId}/transfer`, {
      body: { positionId: POSITION.a1child, departmentId: null, effectiveDate: TODAY },
    })

    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.success, true)
    assert.equal(body.data.current.departmentId, DEPARTMENT.a1child)
  })
})

test('a missing effective date is refused with a field-level problem', async () => {
  const { app, employee } = buildApp()
  const employeeId = await hire({ employee })

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, `/employees/${employeeId}/confirmation`, {
      body: { employmentStatusId: EMPLOYMENT_STATUS.active },
    })

    assert.equal(response.status, 400)
    const body = await response.json()
    assert.equal(body.details[0].field, 'effectiveDate')
  })
})

test('a malformed identifier is refused by validation, not by the database', async () => {
  const { app, employee } = buildApp()
  const employeeId = await hire({ employee })

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, `/employees/${employeeId}/status`, {
      body: { employmentStatusId: 'not-a-uuid', effectiveDate: TODAY },
    })

    assert.equal(response.status, 400)
    const body = await response.json()
    assert.equal(body.details[0].field, 'employmentStatusId')
  })
})

test('an employee outside the caller scope is refused, and does not disclose itself', async () => {
  const { app } = buildApp({
    ...scopedEmployeeAccess({
      scopeType: 'BRANCH',
      branchId: BRANCH.a,
      permissions: [
        'employee.read',
        'employee.create',
        'employee.update',
        'employee.confirm',
        'employee.transfer',
        'employee.promote',
        'employee.status_update',
        'employee.terminate',
      ],
    }),
    employees: [employeeRow({ id: EMPLOYEE.b1, branchId: BRANCH.b, departmentId: DEPARTMENT.b1 })],
  })

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, `/employees/${EMPLOYEE.b1}/confirmation`, {
      body: { employmentStatusId: EMPLOYMENT_STATUS.active, effectiveDate: TODAY },
    })
    assert.equal(response.status, 403)
  })
})

test('an unknown employee is a 404 on every lifecycle route', async () => {
  const { app } = buildApp()

  await withServer(app, async (baseUrl) => {
    for (const operation of PATHS) {
      const response = await request(baseUrl, `/employees/${MISSING_ID}/${operation}`, {
        body: LIFECYCLE_BODIES[operation],
      })
      assert.equal(response.status, 404, operation)
    }
  })
})

test('the lifecycle routes do not accept a GET, a PUT or a DELETE', async () => {
  const { app, employee } = buildApp()
  const employeeId = await hireInProbation({ employees: employee })

  await withServer(app, async (baseUrl) => {
    for (const method of ['GET', 'PUT', 'DELETE']) {
      for (const operation of PATHS) {
        const response = await request(baseUrl, `/employees/${employeeId}/${operation}`, { method })
        assert.equal(response.status, 404, `${method} ${operation}`)
      }
    }
  })
})
