import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { resolveSelfEmployee } from '../src/authorization/employeeSelf.js'
import { assertSelfServiceWriteAllowed } from '../src/authorization/selfServiceWrite.js'
import { createAuthorizationGuards } from '../src/middleware/authorize.js'
import { createAuthorizationService } from '../src/services/authorization.service.js'
import { createEssService } from '../src/services/ess.service.js'
import { PASSWORD, USER_ID, createAuthHarness, fixtureUser } from './support/authFixtures.js'
import {
  DEPARTMENT,
  START,
  organisationSeed,
  uuidFor,
} from './support/authorizationFixtures.js'
import {
  EMPLOYEE,
  EMPLOYMENT_STATUS,
  EMPLOYMENT_TYPE,
  POSITION,
  employeeRow,
} from './support/employeeFixtures.js'
import { withServer } from './support/http.js'

/**
 * ESS-02: the employee self-service context and profile.
 *
 * The API is where ownership is decided, so these tests drive the API: a real session, a real
 * `requireOwnEmployee` guard and the real service over the in-memory fake. Nothing here is a
 * PostgreSQL integration test — the fake stores rows and projects selects, and no constraint,
 * index or lock is exercised.
 */

const API = '/api/v1'
const OTHER_USER = '44444444-4444-4444-8444-444444444444'
const DESIGNATION = uuidFor('designation:a')
const TERMINATED_STATUS = uuidFor('employment-status:terminated')

/** The reference rows an employee record points at. Titles are distinctive on purpose. */
function referenceRows() {
  return {
    position: [
      {
        id: POSITION.a1,
        departmentId: DEPARTMENT.a1,
        designationId: DESIGNATION,
        code: 'POS-A1',
        titleOverride: 'Platform Engineer',
        headcount: 1,
        isApproved: true,
        isActive: true,
      },
    ],
    designation: [
      {
        id: DESIGNATION,
        code: 'DES-ENG',
        title: 'Software Engineer',
        gradeLevel: 3,
        jobFamily: 'ENGINEERING',
        isManagerial: false,
        isActive: true,
      },
    ],
    employmentType: [
      { id: EMPLOYMENT_TYPE.permanent, code: 'PERMANENT', name: 'Permanent', isActive: true },
    ],
    employmentStatus: [
      {
        id: EMPLOYMENT_STATUS.active,
        code: 'ACTIVE',
        name: 'Active',
        statusCategory: 'ACTIVE',
        isTerminal: false,
        isActive: true,
      },
      {
        id: TERMINATED_STATUS,
        code: 'TERMINATED',
        name: 'Terminated',
        statusCategory: 'TERMINAL',
        isTerminal: true,
        isActive: true,
      },
    ],
  }
}

function addressRow(overrides = {}) {
  return {
    id: uuidFor('address:1'),
    employeeId: EMPLOYEE.a1,
    addressType: 'PERMANENT',
    addressLine1: '12 Analytical Engine Way',
    addressLine2: null,
    city: 'London',
    state: null,
    postalCode: 'N1 9GU',
    country: 'United Kingdom',
    isPrimary: true,
    ...overrides,
  }
}

function contactRow(overrides = {}) {
  return {
    id: uuidFor('contact:1'),
    employeeId: EMPLOYEE.a1,
    fullName: 'Charles Babbage',
    relationship: 'Colleague',
    phone: '+44 20 7946 0000',
    alternatePhone: null,
    email: 'charles@example.com',
    isPrimary: true,
    ...overrides,
  }
}

function ownEmployee(overrides = {}) {
  return employeeRow({
    userId: USER_ID,
    workEmail: 'ada@example.com',
    personalEmail: 'ada.personal@example.com',
    personalPhone: '+44 7700 900000',
    ...overrides,
  })
}

function recordingLogger() {
  const warnings = []
  return { warnings, warn: (message) => warnings.push(message) }
}

/**
 * The real app over the fake: session, password-change guard, self-service guard and ESS service
 * are all the production ones. Only storage is replaced.
 */
async function createHarness({ employees = [ownEmployee()], extra = {}, users = null } = {}) {
  const seededUsers = users ?? [await fixtureUser()]

  const harness = await createAuthHarness({
    users: seededUsers,
    seed: {
      ...organisationSeed(),
      ...referenceRows(),
      employee: employees,
      ...extra,
    },
  })

  const logger = recordingLogger()
  const authz = createAuthorizationService({ getDb: () => harness.db, now: () => START })
  const ess = createEssService({ getDb: () => harness.db })
  const guards = createAuthorizationGuards({
    authorization: authz,
    resolveSelf: ({ userId }) => resolveSelfEmployee({ db: harness.db, userId }),
    assertSelfWrite: ({ employeeId }) =>
      assertSelfServiceWriteAllowed({ db: harness.db, employeeId, now: START }),
    logger,
  })

  const app = createApp({
    services: { auth: harness.auth, authorization: authz, ess },
    guards,
  })

  return { ...harness, app, logger, ess, authz }
}

function cookieFrom(response) {
  const [setCookie] = response.headers.getSetCookie()
  assert.ok(setCookie, 'the response sets a session cookie')
  return setCookie.split(';')[0]
}

async function signIn(baseUrl, email = 'ada@example.com') {
  const response = await fetch(`${baseUrl}${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  })

  assert.equal(response.status, 200, 'the fixture account signs in')
  return cookieFrom(response)
}

async function getJson(baseUrl, path, cookie = null) {
  const response = await fetch(`${baseUrl}${API}${path}`, {
    headers: cookie === null ? {} : { cookie },
  })
  return { status: response.status, body: await response.json() }
}

/** No UUID may appear anywhere in a self-service payload. */
function assertNoIdentifiers(payload) {
  const serialised = JSON.stringify(payload)
  assert.equal(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(serialised),
    false,
    `a self-service payload carries no identifier: ${serialised}`,
  )
}

// ------------------------------------------------------------- authentication and guards

test('GET /ess/context and /ess/profile refuse a request without a session', async () => {
  const harness = await createHarness()

  await withServer(harness.app, async (baseUrl) => {
    for (const path of ['/ess/context', '/ess/profile']) {
      const response = await getJson(baseUrl, path)
      assert.equal(response.status, 401, path)
      assert.deepEqual(response.body, { success: false, message: 'Authentication required' })
    }
  })
})

test('both routes refuse an account that still owes a password change', async () => {
  const harness = await createHarness({
    users: [await fixtureUser({ mustChangePassword: true })],
  })

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)

    for (const path of ['/ess/context', '/ess/profile']) {
      const response = await getJson(baseUrl, path, cookie)
      assert.equal(response.status, 403, path)
      assert.deepEqual(response.body, {
        success: false,
        message: 'Password change required before continuing',
      })
    }
  })
})

test('an account with no employee relationship is refused, and the reason stays in the log', async () => {
  const harness = await createHarness({ employees: [] })

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)

    for (const path of ['/ess/context', '/ess/profile']) {
      const response = await getJson(baseUrl, path, cookie)
      assert.equal(response.status, 403, path)
      assert.deepEqual(response.body, { success: false, message: 'Forbidden' })
    }

    assert.deepEqual(harness.logger.warnings, [
      'Self-service authorization refused: NOT_LINKED',
      'Self-service authorization refused: NOT_LINKED',
    ])
  })
})

test('an administrator account with no employee record is refused the same way', async () => {
  const harness = await createHarness({
    users: [await fixtureUser({ accountType: 'SYSTEM_ADMIN' })],
    employees: [],
  })

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)
    const response = await getJson(baseUrl, '/ess/context', cookie)

    assert.equal(response.status, 403)
    assert.deepEqual(response.body, { success: false, message: 'Forbidden' })
  })
})

test('a duplicate live relationship fails closed instead of picking a row', async () => {
  const harness = await createHarness({
    employees: [ownEmployee(), ownEmployee({ id: uuidFor('employee:duplicate') })],
  })

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)
    const response = await getJson(baseUrl, '/ess/profile', cookie)

    assert.equal(response.status, 403)
    assert.deepEqual(harness.logger.warnings, ['Self-service authorization refused: AMBIGUOUS'])
  })
})

test('a soft-deleted relationship is refused', async () => {
  const harness = await createHarness({
    employees: [ownEmployee({ deletedAt: new Date('2026-12-01T00:00:00.000Z') })],
  })

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)
    const response = await getJson(baseUrl, '/ess/context', cookie)

    assert.equal(response.status, 403)
    assert.deepEqual(harness.logger.warnings, ['Self-service authorization refused: DELETED'])
  })
})

// ------------------------------------------------------------- context

test('GET /ess/context returns the caller context and nothing else', async () => {
  const harness = await createHarness({
    extra: { employeeAddress: [addressRow()], employeeEmergencyContact: [contactRow()] },
  })

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)
    const response = await getJson(baseUrl, '/ess/context', cookie)

    assert.equal(response.status, 200)
    assert.equal(response.body.success, true)
    assert.deepEqual(Object.keys(response.body.data).sort(), ['account', 'employee'])

    const { employee, account } = response.body.data
    assert.deepEqual(Object.keys(employee).sort(), [
      'branch',
      'department',
      'designation',
      'displayName',
      'employeeNumber',
      'employmentStartDate',
      'employmentStatus',
      'firstName',
      'isActive',
      'lastName',
      'preferredName',
      'terminationDate',
    ])

    assert.equal(employee.employeeNumber, 'EMP-0001')
    assert.equal(employee.displayName, 'Ada Lovelace')
    assert.equal(employee.firstName, 'Ada')
    assert.equal(employee.lastName, 'Lovelace')
    assert.equal(employee.preferredName, null)
    assert.equal(employee.employmentStartDate, '2026-01-05T00:00:00.000Z')
    assert.equal(employee.terminationDate, null)
    assert.equal(employee.isActive, true)

    assert.deepEqual(employee.employmentStatus, {
      code: 'ACTIVE',
      name: 'Active',
      statusCategory: 'ACTIVE',
      isTerminal: false,
    })
    assert.deepEqual(employee.branch, { code: 'A', name: 'Branch A' })
    assert.deepEqual(employee.department, { code: 'A1', name: 'A1' })
    assert.deepEqual(employee.designation, { code: 'DES-ENG', title: 'Platform Engineer' })

    assert.deepEqual(account, { accountType: 'EMPLOYEE', mustChangePassword: false })
    assertNoIdentifiers(response.body.data)
  })
})

test('the context is minimal: no address, contact or HR field is included', async () => {
  const harness = await createHarness({
    extra: {
      employeeAddress: [addressRow()],
      employeeEmergencyContact: [contactRow()],
    },
  })

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)
    const response = await getJson(baseUrl, '/ess/context', cookie)
    const serialised = JSON.stringify(response.body)

    for (const forbidden of [
      'addresses',
      'emergencyContacts',
      'personalEmail',
      'dateOfBirth',
      'managerEmployeeId',
      'terminationReason',
      'photoAttachmentId',
      'employeeCategory',
    ]) {
      assert.equal(serialised.includes(forbidden), false, `${forbidden} is not part of the context`)
    }
  })
})

test('the job title falls back to the designation when the position has no override', async () => {
  const harness = await createHarness()
  const position = harness.db.$store.position[0]
  position.titleOverride = null

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)
    const response = await getJson(baseUrl, '/ess/context', cookie)

    assert.deepEqual(response.body.data.employee.designation, {
      code: 'DES-ENG',
      title: 'Software Engineer',
    })
  })
})

test('a reference row that cannot be resolved is reported as null, not as an id', async () => {
  const harness = await createHarness()
  harness.db.$store.position.length = 0
  harness.db.$store.designation.length = 0
  harness.db.$store.branch.length = 0

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)
    const response = await getJson(baseUrl, '/ess/context', cookie)

    assert.equal(response.status, 200)
    assert.equal(response.body.data.employee.designation, null)
    assert.equal(response.body.data.employee.branch, null)
    assert.equal(response.body.data.employee.department.code, 'A1', 'the department still resolves')
    assertNoIdentifiers(response.body.data)
  })
})

// ------------------------------------------------------------- profile

test('GET /ess/profile returns the own profile with addresses and emergency contacts', async () => {
  const harness = await createHarness({
    extra: {
      employeeAddress: [
        addressRow(),
        addressRow({
          id: uuidFor('address:2'),
          employeeId: EMPLOYEE.a1,
          addressType: 'CURRENT',
          addressLine1: '9 Mill Lane',
          city: 'Cambridge',
          country: 'United Kingdom',
          isPrimary: false,
        }),
      ],
      employeeEmergencyContact: [contactRow()],
    },
  })

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)
    const response = await getJson(baseUrl, '/ess/profile', cookie)

    assert.equal(response.status, 200)
    assert.deepEqual(Object.keys(response.body.data).sort(), [
      'addresses',
      'contact',
      'emergencyContacts',
      'employment',
      'identity',
    ])

    const { identity, contact, employment, addresses, emergencyContacts } = response.body.data

    assert.deepEqual(identity, {
      employeeNumber: 'EMP-0001',
      displayName: 'Ada Lovelace',
      name: {
        firstName: 'Ada',
        middleName: null,
        lastName: 'Lovelace',
        preferredName: null,
      },
      dateOfBirth: '1990-01-01T00:00:00.000Z',
      gender: 'FEMALE',
      maritalStatus: null,
      nationality: null,
    })

    assert.deepEqual(contact, {
      workEmail: 'ada@example.com',
      workPhone: null,
      personalEmail: 'ada.personal@example.com',
      personalPhone: '+44 7700 900000',
    })

    assert.deepEqual(employment, {
      branch: { code: 'A', name: 'Branch A' },
      department: { code: 'A1', name: 'A1' },
      designation: { code: 'DES-ENG', title: 'Platform Engineer' },
      employmentType: { code: 'PERMANENT', name: 'Permanent' },
      employmentStatus: {
        code: 'ACTIVE',
        name: 'Active',
        statusCategory: 'ACTIVE',
        isTerminal: false,
      },
      employeeCategory: 'OFFICE',
      hireDate: '2026-01-05T00:00:00.000Z',
      confirmationDate: null,
      terminationDate: null,
      isActive: true,
    })

    assert.equal(addresses.length, 2)
    assert.deepEqual(addresses[0], {
      addressType: 'PERMANENT',
      addressLine1: '12 Analytical Engine Way',
      addressLine2: null,
      city: 'London',
      state: null,
      postalCode: 'N1 9GU',
      country: 'United Kingdom',
      isPrimary: true,
    })
    assert.equal(addresses[1].isPrimary, false, 'the primary address is listed first')

    assert.deepEqual(emergencyContacts, [
      {
        fullName: 'Charles Babbage',
        relationship: 'Colleague',
        phone: '+44 20 7946 0000',
        alternatePhone: null,
        email: 'charles@example.com',
        isPrimary: true,
      },
    ])

    assertNoIdentifiers(response.body.data)
  })
})

test('an employee with no address or contact gets empty lists, not invented rows', async () => {
  const harness = await createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)
    const response = await getJson(baseUrl, '/ess/profile', cookie)

    assert.equal(response.status, 200)
    assert.deepEqual(response.body.data.addresses, [])
    assert.deepEqual(response.body.data.emergencyContacts, [])
  })
})

test('the profile is allowlisted: no HR-only, internal or credential field is returned', async () => {
  const harness = await createHarness({
    employees: [
      ownEmployee({
        managerEmployeeId: uuidFor('employee:manager'),
        terminationReason: 'Resignation',
        photoAttachmentId: uuidFor('attachment:photo'),
        establishmentType: 'OFFICE',
      }),
    ],
    extra: { employeeAddress: [addressRow()], employeeEmergencyContact: [contactRow()] },
  })

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)
    const response = await getJson(baseUrl, '/ess/profile', cookie)
    const serialised = JSON.stringify(response.body)

    for (const forbidden of [
      'userId',
      'managerEmployeeId',
      'terminationReason',
      'photoAttachmentId',
      'establishmentType',
      'deletedAt',
      'createdAt',
      'updatedAt',
      'passwordHash',
      'tokenHash',
      'permissions',
      'roles',
      'employeeId',
    ]) {
      assert.equal(serialised.includes(forbidden), false, `${forbidden} is not exposed`)
    }

    assert.equal(serialised.includes('$argon2id$'), false)
    assertNoIdentifiers(response.body.data)
  })
})

// ------------------------------------------------------------- ownership

test('a client-supplied employee id cannot select another employee', async () => {
  const harness = await createHarness({
    employees: [
      ownEmployee(),
      employeeRow({
        id: EMPLOYEE.b1,
        employeeNumber: 'EMP-0002',
        firstName: 'Grace',
        lastName: 'Hopper',
        userId: OTHER_USER,
      }),
    ],
    extra: {
      employeeAddress: [
        addressRow(),
        addressRow({
          id: uuidFor('address:other'),
          employeeId: EMPLOYEE.b1,
          addressLine1: 'Other employee address',
        }),
      ],
    },
  })

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)

    for (const query of [
      `?employeeId=${EMPLOYEE.b1}`,
      `?id=${EMPLOYEE.b1}`,
      `?employee=${EMPLOYEE.b1}`,
    ]) {
      const context = await getJson(baseUrl, `/ess/context${query}`, cookie)
      assert.equal(context.body.data.employee.employeeNumber, 'EMP-0001', query)

      const profile = await getJson(baseUrl, `/ess/profile${query}`, cookie)
      assert.equal(profile.body.data.identity.employeeNumber, 'EMP-0001', query)
      assert.equal(profile.body.data.addresses.length, 1, query)
      assert.equal(
        JSON.stringify(profile.body).includes('Other employee address'),
        false,
        'another employee address never appears',
      )
    }

    // There is no parameterised route at all, so a path-based attempt is a 404.
    const byPath = await getJson(baseUrl, `/ess/profile/${EMPLOYEE.b1}`, cookie)
    assert.equal(byPath.status, 404)

    const post = await fetch(`${baseUrl}${API}/ess/profile`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ employeeId: EMPLOYEE.b1 }),
    })
    assert.equal(post.status, 404, 'ESS-02 exposes no write route')
  })
})

test('two employees see their own record and never each other', async () => {
  const harness = await createHarness({
    users: [await fixtureUser(), await fixtureUser({ id: OTHER_USER, email: 'grace@example.com' })],
    employees: [
      ownEmployee(),
      employeeRow({
        id: EMPLOYEE.b1,
        employeeNumber: 'EMP-0002',
        firstName: 'Grace',
        lastName: 'Hopper',
        userId: OTHER_USER,
      }),
    ],
    extra: {
      employeeAddress: [
        addressRow(),
        addressRow({
          id: uuidFor('address:other'),
          employeeId: EMPLOYEE.b1,
          addressLine1: 'Other employee address',
        }),
      ],
      employeeEmergencyContact: [
        contactRow(),
        contactRow({
          id: uuidFor('contact:other'),
          employeeId: EMPLOYEE.b1,
          fullName: 'Other emergency contact',
        }),
      ],
    },
  })

  await withServer(harness.app, async (baseUrl) => {
    const ada = await signIn(baseUrl, 'ada@example.com')
    const grace = await signIn(baseUrl, 'grace@example.com')

    const adaProfile = await getJson(baseUrl, '/ess/profile', ada)
    const graceProfile = await getJson(baseUrl, '/ess/profile', grace)

    assert.equal(adaProfile.body.data.identity.employeeNumber, 'EMP-0001')
    assert.equal(graceProfile.body.data.identity.employeeNumber, 'EMP-0002')
    assert.equal(graceProfile.body.data.identity.displayName, 'Grace Hopper')

    const adaSerialised = JSON.stringify(adaProfile.body)
    const graceSerialised = JSON.stringify(graceProfile.body)

    assert.equal(adaSerialised.includes('Grace'), false)
    assert.equal(adaSerialised.includes('Other emergency contact'), false)
    assert.equal(graceSerialised.includes('Ada'), false)
    assert.equal(graceSerialised.includes('Charles Babbage'), false)
    assert.equal(graceSerialised.includes('Other employee address'), true)
  })
})

// ------------------------------------------------------------- lifecycle and audit

test('a terminated employee keeps read access and gains no write capability', async () => {
  const harness = await createHarness({
    employees: [
      ownEmployee({
        employmentStatusId: TERMINATED_STATUS,
        isActive: false,
        terminationDate: new Date('2026-12-01T00:00:00.000Z'),
      }),
    ],
    extra: { employeeAddress: [addressRow()], employeeEmergencyContact: [contactRow()] },
  })

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)

    const context = await getJson(baseUrl, '/ess/context', cookie)
    assert.equal(context.status, 200)
    assert.equal(context.body.data.employee.employmentStatus.isTerminal, true)
    assert.equal(context.body.data.employee.isActive, false)
    assert.equal(context.body.data.employee.terminationDate, '2026-12-01T00:00:00.000Z')

    const profile = await getJson(baseUrl, '/ess/profile', cookie)
    assert.equal(profile.status, 200)
    assert.equal(profile.body.data.employment.terminationDate, '2026-12-01T00:00:00.000Z')

    for (const [method, path] of [
      ['POST', '/ess/profile'],
      ['PATCH', '/ess/profile'],
      ['PUT', '/ess/context'],
      ['DELETE', '/ess/addresses'],
      ['POST', '/ess/emergency-contacts'],
    ]) {
      const response = await fetch(`${baseUrl}${API}${path}`, {
        method,
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ addressLine1: 'Changed' }),
      })
      assert.equal(response.status, 404, `${method} ${path} does not exist`)
    }

    assert.equal(
      harness.db.$store.employeeAddress[0].addressLine1,
      '12 Analytical Engine Way',
      'no write route exists, so nothing was changed',
    )
  })
})

test('a deactivated account loses access entirely, which is how access is revoked today', async () => {
  const harness = await createHarness({
    users: [await fixtureUser({ isActive: false })],
  })

  await withServer(harness.app, async (baseUrl) => {
    const login = await fetch(`${baseUrl}${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'ada@example.com', password: PASSWORD }),
    })
    assert.equal(login.status, 401, 'a disabled account cannot open a session')
  })
})

test('reads write no audit row: nothing sensitive happens', async () => {
  const harness = await createHarness({
    extra: { employeeAddress: [addressRow()], employeeEmergencyContact: [contactRow()] },
  })

  await withServer(harness.app, async (baseUrl) => {
    const cookie = await signIn(baseUrl)
    const before = harness.db.$store.auditLog.length

    await getJson(baseUrl, '/ess/context', cookie)
    await getJson(baseUrl, '/ess/profile', cookie)

    assert.equal(harness.db.$store.auditLog.length, before, 'a read is not an audited operation')
  })
})
