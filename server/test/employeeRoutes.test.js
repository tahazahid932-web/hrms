import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { createAuditService } from '../src/services/audit.service.js'
import { createEmployeeService } from '../src/services/employee.service.js'
import { BRANCH, DEPARTMENT, USER } from './support/authorizationFixtures.js'
import {
  EMPLOYEE,
  VALID_CREATE_PAYLOAD,
  createEmployeeHarness,
  employeeRow,
  scopedEmployeeAccess,
} from './support/employeeFixtures.js'
import { TEST_SESSION_COOKIE, stubAuthService, withServer } from './support/http.js'

const API = '/api/v1'
const MISSING_ID = '99999999-9999-4999-8999-999999999999'

function principalUser(id, { mustChangePassword = false } = {}) {
  return {
    id,
    email: 'principal@example.com',
    username: 'principal',
    accountType: 'EMPLOYEE',
    lastLoginAt: null,
    mustChangePassword,
  }
}

function buildApp({ grants, assignments, roles, employees, mustChangePassword = false } = {}) {
  const harness = createEmployeeHarness({
    ...(grants === undefined ? scopedEmployeeAccess() : { grants, assignments, roles }),
    ...(employees === undefined ? {} : { employees }),
  })

  const audit = createAuditService({ getDb: () => harness.db })

  const app = createApp({
    services: {
      auth: stubAuthService({ principal: principalUser(USER.subject, { mustChangePassword }) }),
      authorization: harness.authz,
      employee: createEmployeeService({
        getDb: () => harness.db,
        audit,
        authorization: harness.authz,
      }),
    },
  })

  return { app, db: harness.db }
}

function request(baseUrl, path, { method = 'GET', body, cookie = TEST_SESSION_COOKIE } = {}) {
  return fetch(`${baseUrl}${API}${path}`, {
    method,
    headers: {
      ...(cookie === null ? {} : { cookie }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

test('every employee route refuses an anonymous caller', async () => {
  const { app } = buildApp()

  await withServer(app, async (baseUrl) => {
    const routes = [
      ['GET', '/employees'],
      ['POST', '/employees'],
      ['GET', `/employees/${EMPLOYEE.a1}`],
      ['PATCH', `/employees/${EMPLOYEE.a1}`],
    ]

    for (const [method, path] of routes) {
      const response = await request(baseUrl, path, { method, cookie: null, body: method === 'GET' ? undefined : {} })
      assert.equal(response.status, 401, `${method} ${path}`)
    }
  })
})

test('an authenticated caller without the permission is refused', async () => {
  const { app } = buildApp({
    roles: [{ id: 'role-reader', code: 'READER', name: 'Reader', priority: 100, isActive: true, isSystem: false }],
    grants: [['READER', 'branch.read']],
    assignments: [
      {
        id: 'assignment-reader',
        userId: USER.subject,
        roleId: 'role-reader',
        scopeType: 'GLOBAL',
        branchId: null,
        departmentId: null,
        locationId: null,
        effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
        effectiveTo: null,
        isActive: true,
        assignedByUserId: null,
      },
    ],
  })

  await withServer(app, async (baseUrl) => {
    const list = await request(baseUrl, '/employees')
    assert.equal(list.status, 403)

    const profile = await request(baseUrl, `/employees/${EMPLOYEE.a1}`)
    assert.equal(profile.status, 403)

    const create = await request(baseUrl, '/employees', { method: 'POST', body: VALID_CREATE_PAYLOAD })
    assert.equal(create.status, 403)
  })
})

test('a permitted caller gets the directory, a profile and a create', async () => {
  const { app, db } = buildApp()

  await withServer(app, async (baseUrl) => {
    const list = await request(baseUrl, '/employees?page=1&pageSize=10')
    assert.equal(list.status, 200)
    const listBody = await list.json()
    assert.equal(listBody.success, true)
    assert.equal(listBody.pagination.total, 1)
    assert.equal(listBody.data[0].employeeNumber, 'EMP-0001')

    const profile = await request(baseUrl, `/employees/${EMPLOYEE.a1}`)
    assert.equal(profile.status, 200)
    const profileBody = await profile.json()
    assert.equal(profileBody.data.personal.firstName, 'Ada')
    assert.equal(profileBody.data.organisationalAssignment.branch.id, BRANCH.a)

    const created = await request(baseUrl, '/employees', { method: 'POST', body: VALID_CREATE_PAYLOAD })
    assert.equal(created.status, 201)
    const createdBody = await created.json()
    assert.equal(createdBody.data.employeeNumber, 'EMP-1000')
    assert.equal(db.$store.employee.length, 2)

    const updated = await request(baseUrl, `/employees/${EMPLOYEE.a1}`, {
      method: 'PATCH',
      body: { preferredName: 'Ada' },
    })
    assert.equal(updated.status, 200)
    assert.equal((await updated.json()).data.personal.preferredName, 'Ada')
  })
})

test('a caller may not read or change an employee outside the granted scope', async () => {
  const other = employeeRow({
    id: EMPLOYEE.b1,
    employeeNumber: 'EMP-0003',
    firstName: 'Other',
    workEmail: 'other@example.com',
    branchId: BRANCH.b,
    departmentId: DEPARTMENT.b1,
  })
  const { app, db } = buildApp({
    ...scopedEmployeeAccess({ scopeType: 'BRANCH', branchId: BRANCH.a }),
    employees: [employeeRow(), other],
  })

  await withServer(app, async (baseUrl) => {
    assert.equal((await request(baseUrl, `/employees/${EMPLOYEE.b1}`)).status, 403)
    assert.equal(
      (await request(baseUrl, `/employees/${EMPLOYEE.b1}`, { method: 'PATCH', body: { firstName: 'Nope' } })).status,
      403,
    )

    const list = await request(baseUrl, '/employees')
    const body = await list.json()
    assert.equal(body.pagination.total, 1)
    assert.deepEqual(body.data.map((row) => row.employeeNumber), ['EMP-0001'])
  })

  assert.equal(db.$store.employee.find((row) => row.id === EMPLOYEE.b1).firstName, 'Other')
})

test('a client cannot set a server-controlled field', async () => {
  const { app, db } = buildApp()

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, '/employees', {
      method: 'POST',
      body: { ...VALID_CREATE_PAYLOAD, branchId: BRANCH.b, userId: USER.other },
    })

    assert.equal(response.status, 400)
    const body = await response.json()
    assert.equal(body.success, false)
    const fields = body.details.map((detail) => detail.field).sort()
    assert.deepEqual(fields, ['branchId', 'userId'])
  })

  assert.equal(db.$store.employee.length, 1)
})

test('a missing employee is a 404 for a caller who may see everything', async () => {
  const { app } = buildApp()

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, `/employees/${MISSING_ID}`)
    assert.equal(response.status, 404)
  })
})

test('there is no delete route for employees', async () => {
  const { app, db } = buildApp()

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, `/employees/${EMPLOYEE.a1}`, { method: 'DELETE' })
    assert.equal(response.status, 404)
  })

  assert.equal(db.$store.employee.length, 1)
  assert.equal(db.$store.employee[0].deletedAt, null)
})

test('a forced password change blocks every employee route', async () => {
  const { app } = buildApp({ mustChangePassword: true })

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, '/employees')
    assert.equal(response.status, 403)
    assert.equal((await response.json()).message, 'Password change required before continuing')
  })
})
