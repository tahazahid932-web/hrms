import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { createBranchService } from '../src/services/branch.service.js'
import { createDepartmentService } from '../src/services/department.service.js'
import { createDesignationService } from '../src/services/designation.service.js'
import { createLocationService } from '../src/services/location.service.js'
import {
  BRANCH,
  DEPARTMENT,
  PERMISSION,
  USER,
  assignmentRow,
  createAuthzHarness,
  roleRow,
} from './support/authorizationFixtures.js'
import { TEST_SESSION_COOKIE, stubAuthService, withServer } from './support/http.js'

const API = '/api/v1'
const MISSING_ID = '99999999-9999-4999-8999-999999999999'

/**
 * Build the real application over the fake database: real session stub, real authorization
 * service, real reference-data services.
 */
function buildApp({ roles = [], grants = [], assignments = [], principal = USER.subject, mustChangePassword = false }) {
  const harness = createAuthzHarness({ roles, grants, assignments })
  const db = harness.db

  const app = createApp({
    services: {
      auth: stubAuthService({ principal: { ...principalUser(principal), mustChangePassword } }),
      authorization: harness.authz,
      branch: createBranchService({ getDb: () => db }),
      department: createDepartmentService({ getDb: () => db }),
      location: createLocationService({ getDb: () => db }),
      designation: createDesignationService({ getDb: () => db }),
    },
  })

  return { app, db, harness }
}

function principalUser(id) {
  return {
    id,
    email: 'principal@example.com',
    username: 'principal',
    accountType: 'EMPLOYEE',
    lastLoginAt: null,
  }
}

function request(baseUrl, path, { method = 'GET', body, cookie = TEST_SESSION_COOKIE, headers = {} } = {}) {
  return fetch(`${baseUrl}${API}${path}`, {
    method,
    headers: {
      ...(cookie === null ? {} : { cookie }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

test('an anonymous caller is refused on every business route', async () => {
  const { app } = buildApp({})

  await withServer(app, async (baseUrl) => {
    const routes = [
      ['GET', '/organisation'],
      ['POST', '/organisation'],
      ['GET', '/branches'],
      ['POST', '/branches'],
      ['GET', `/branches/${BRANCH.a}`],
      ['PATCH', `/branches/${BRANCH.a}`],
      ['GET', '/locations'],
      ['POST', '/locations'],
      ['GET', '/departments'],
      ['POST', '/departments'],
      ['GET', '/designations'],
      ['POST', '/designations'],
      ['GET', '/positions'],
      ['POST', '/positions'],
    ]

    for (const [method, path] of routes) {
      const response = await request(baseUrl, path, { method, cookie: null })
      assert.equal(response.status, 401, `${method} ${path} must require a session`)
    }
  })
})

test('health and readiness stay public', async () => {
  const { app } = buildApp({})

  await withServer(app, async (baseUrl) => {
    const health = await request(baseUrl, '/health', { cookie: null })
    const ready = await request(baseUrl, '/health/ready', { cookie: null })

    assert.equal(health.status, 200)
    assert.ok([200, 503].includes(ready.status), 'readiness answers without a session')
  })
})

test('an authenticated caller without the permission is refused', async () => {
  const { app } = buildApp({})

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, '/branches')

    assert.equal(response.status, 403)
    assert.deepEqual(await response.json(), { success: false, message: 'Forbidden' })
  })
})

test('a matching grant allows the read', async () => {
  const { app } = buildApp({
    roles: [roleRow({ code: 'READER', priority: 100 })],
    grants: [['READER', PERMISSION.branchRead]],
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'GLOBAL' })],
  })

  await withServer(app, async (baseUrl) => {
    const list = await request(baseUrl, '/branches')
    const one = await request(baseUrl, `/branches/${BRANCH.a}`)

    assert.equal(list.status, 200)
    assert.equal(one.status, 200)
    assert.equal((await one.json()).data.id, BRANCH.a)
  })
})

test('holding read does not grant write', async () => {
  const { app } = buildApp({
    roles: [roleRow({ code: 'READER', priority: 100 })],
    grants: [['READER', PERMISSION.branchRead]],
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'GLOBAL' })],
  })

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, `/branches/${BRANCH.a}`, {
      method: 'PATCH',
      body: { isActive: false },
    })

    assert.equal(response.status, 403)
  })
})

test('a branch grant reaches its own branch but not another one', async () => {
  const { app } = buildApp({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.branchRead]],
    assignments: [
      assignmentRow({ roleCode: 'BRANCH_MANAGER', scopeType: 'BRANCH', branchId: BRANCH.a }),
    ],
  })

  await withServer(app, async (baseUrl) => {
    assert.equal((await request(baseUrl, `/branches/${BRANCH.a}`)).status, 200)
    assert.equal((await request(baseUrl, `/branches/${BRANCH.b}`)).status, 403)
  })
})

test('a branch grant cannot list every branch', async () => {
  const { app } = buildApp({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.branchRead]],
    assignments: [
      assignmentRow({ roleCode: 'BRANCH_MANAGER', scopeType: 'BRANCH', branchId: BRANCH.a }),
    ],
  })

  await withServer(app, async (baseUrl) => {
    assert.equal((await request(baseUrl, '/branches')).status, 403)
  })
})

test('a creation is scoped by the branch named in the body', async () => {
  const { app } = buildApp({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.departmentCreate]],
    assignments: [
      assignmentRow({ roleCode: 'BRANCH_MANAGER', scopeType: 'BRANCH', branchId: BRANCH.a }),
    ],
  })

  const payload = { code: 'NEW', name: 'New department', departmentType: 'FUNCTIONAL' }

  await withServer(app, async (baseUrl) => {
    const inside = await request(baseUrl, '/departments', {
      method: 'POST',
      body: { ...payload, branchId: BRANCH.a },
    })
    const outside = await request(baseUrl, '/departments', {
      method: 'POST',
      body: { ...payload, branchId: BRANCH.b },
    })

    assert.equal(inside.status, 201)
    assert.equal(outside.status, 403, 'a branch the caller does not hold is refused')
  })
})

test('a department-scoped grant reads that department but not its sibling', async () => {
  const { app } = buildApp({
    roles: [roleRow({ code: 'DEPT_READER', priority: 200 })],
    grants: [['DEPT_READER', PERMISSION.departmentRead]],
    assignments: [
      assignmentRow({ roleCode: 'DEPT_READER', scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
    ],
  })

  await withServer(app, async (baseUrl) => {
    assert.equal((await request(baseUrl, `/departments/${DEPARTMENT.a1}`)).status, 200)
    assert.equal((await request(baseUrl, `/departments/${DEPARTMENT.a1child}`)).status, 200)
    assert.equal((await request(baseUrl, `/departments/${DEPARTMENT.b1}`)).status, 403)
    assert.equal((await request(baseUrl, `/departments/${DEPARTMENT.a1}/children`)).status, 200)
  })
})

test('designations require a global grant', async () => {
  const { app } = buildApp({
    roles: [roleRow({ code: 'BRANCH_MANAGER', priority: 200 })],
    grants: [['BRANCH_MANAGER', PERMISSION.designationRead]],
    assignments: [
      assignmentRow({ roleCode: 'BRANCH_MANAGER', scopeType: 'BRANCH', branchId: BRANCH.a }),
    ],
  })

  await withServer(app, async (baseUrl) => {
    assert.equal((await request(baseUrl, '/designations')).status, 403)
  })
})

test('a pending password change blocks business routes even with a permission', async () => {
  const { app } = buildApp({
    roles: [roleRow({ code: 'READER', priority: 100 })],
    grants: [['READER', PERMISSION.branchRead]],
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'GLOBAL' })],
    mustChangePassword: true,
  })

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, '/branches')

    assert.equal(response.status, 403)
    assert.equal((await response.json()).message, 'Password change required before continuing')
  })
})

test('an inactive, expired or conflicting grant is refused at the route', async () => {
  const inactive = buildApp({
    roles: [roleRow({ code: 'READER', priority: 100 })],
    grants: [['READER', PERMISSION.branchRead]],
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'GLOBAL', isActive: false })],
  })

  await withServer(inactive.app, async (baseUrl) => {
    assert.equal((await request(baseUrl, '/branches')).status, 403)
  })

  const expired = buildApp({
    roles: [roleRow({ code: 'READER', priority: 100 })],
    grants: [['READER', PERMISSION.branchRead]],
    assignments: [
      assignmentRow({
        roleCode: 'READER',
        scopeType: 'GLOBAL',
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: new Date('2026-02-01T00:00:00.000Z'),
      }),
    ],
  })

  await withServer(expired.app, async (baseUrl) => {
    assert.equal((await request(baseUrl, '/branches')).status, 403)
  })

  const conflict = buildApp({
    roles: [roleRow({ code: 'ALPHA', priority: 150 }), roleRow({ code: 'BETA', priority: 150 })],
    grants: [
      ['ALPHA', PERMISSION.branchRead],
      ['BETA', PERMISSION.branchRead],
    ],
    assignments: [assignmentRow({ roleCode: 'ALPHA' }), assignmentRow({ roleCode: 'BETA' })],
  })

  await withServer(conflict.app, async (baseUrl) => {
    assert.equal((await request(baseUrl, '/branches')).status, 403)
  })
})

test('a client cannot name its own identity, role or permission', async () => {
  const { app } = buildApp({})

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, '/branches', {
      headers: {
        'x-user-id': USER.admin,
        'x-role': 'ADMIN',
        'x-permission': 'branch.read',
        'x-scope': 'GLOBAL',
      },
    })

    assert.equal(response.status, 403, 'headers do not influence the decision')
  })
})

test('an authorised caller still receives the ordinary 404 for an unknown record', async () => {
  const { app } = buildApp({
    roles: [roleRow({ code: 'READER', priority: 100 })],
    grants: [['READER', PERMISSION.branchRead]],
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'GLOBAL' })],
  })

  await withServer(app, async (baseUrl) => {
    const response = await request(baseUrl, `/branches/${MISSING_ID}`)

    assert.equal(response.status, 404)
  })
})
