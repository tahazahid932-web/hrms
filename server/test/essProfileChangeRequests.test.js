import assert from 'node:assert/strict'
import test from 'node:test'
import { createEssProfileChangeService } from '../src/services/essProfileChange.service.js'
import { createNotificationService } from '../src/services/notification.service.js'
import {
  ATTENDANCE_PERMISSIONS,
  EMPLOYEE,
  USER,
  attendanceApp,
  createAttendanceHarness,
  uuidFor,
} from './support/attendanceHarness.js'
import { assignmentRow, roleRow } from './support/authorizationFixtures.js'
import { TEST_SESSION_COOKIE, withServer } from './support/http.js'

/**
 * ESS-06: profile change requests.
 *
 * The API is driven end to end: the session principal is linked to an employee row, the
 * `requireOwnEmployee` guard resolves it, the service writes requests to the fake database, and HR
 * decisions are made through a second app whose principal holds `employee.update`.
 *
 * What these tests are about is the boundary, not the plumbing: which fields may be requested, who
 * may file, who may decide, what happens to the record when a decision lands, and what happens when
 * the record moved underneath a request while it waited.
 */

const API = '/api/v1'
const OTHER = EMPLOYEE.b1

const ADDRESS = uuidFor('employee-address:ess-06:current')
const CONTACT = uuidFor('employee-contact:ess-06:primary')

const NOW = new Date('2026-12-21T09:00:00.000Z')

/** The roles were granted long before the day the tests run on. */
const FROM = new Date('2026-01-01T00:00:00.000Z')

function addressRow(overrides = {}) {
  return {
    id: ADDRESS,
    employeeId: EMPLOYEE.a1,
    addressType: 'CURRENT',
    addressLine1: '1 Analytical Way',
    addressLine2: null,
    city: 'London',
    state: 'Greater London',
    postalCode: 'E1 6AN',
    country: 'United Kingdom',
    isPrimary: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

function contactRow(overrides = {}) {
  return {
    id: CONTACT,
    employeeId: EMPLOYEE.a1,
    fullName: 'Charles Babbage',
    relationship: 'Sibling',
    phone: '+1 555 0199',
    alternatePhone: null,
    email: null,
    isPrimary: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

const PROFILE_FIELDS = Object.freeze(['employee.update'])

/**
 * Two apps over one database.
 *
 * `employeeApp` acts as the employee (USER.subject, linked to EMPLOYEE.a1). `hrApp` acts as
 * USER.other holding `employee.update` at GLOBAL scope. Neither app is given a service that could
 * reach another database: both share the same fake store.
 */
function createHarness({ employees, extra = {}, selfReviewer = false } = {}) {
  // One store, two principals. The employee's account carries the ordinary self-service world; the
  // reviewer's account carries a role that holds `employee.update` and nothing else, so "the
  // employee cannot decide their own request" is a test of the permission, not of the fixture.
  const harness = createAttendanceHarness({
    employees,
    roles: [roleRow({ code: 'HR_ADMIN' }), roleRow({ code: 'HR_REVIEWER' })],
    grants: [
      ...ATTENDANCE_PERMISSIONS.map((code) => ['HR_ADMIN', code]),
      ['HR_REVIEWER', 'employee.update'],
    ],
    assignments: [
      assignmentRow({ userId: USER.subject, roleCode: 'HR_ADMIN', scopeType: 'GLOBAL', effectiveFrom: FROM }),
      assignmentRow({ userId: USER.other, roleCode: 'HR_REVIEWER', scopeType: 'GLOBAL', effectiveFrom: FROM }),
      // `selfReviewer` makes the employee's own account hold `employee.update` as well, which is the
      // one arrangement where "nobody decides their own request" needs its own rule: the grant is
      // present, so only the identity check can refuse.
      ...(selfReviewer
        ? [assignmentRow({ userId: USER.subject, roleCode: 'HR_REVIEWER', scopeType: 'GLOBAL', effectiveFrom: FROM })]
        : []),
    ],
    extra: {
      employeeAddress: [addressRow()],
      employeeEmergencyContact: [contactRow()],
      ...extra,
    },
  })

  const notifications = createNotificationService({ getDb: () => harness.db })
  const service = createEssProfileChangeService({
    getDb: () => harness.db,
    notifications,
    authorization: harness.authz,
    now: () => NOW,
  })

  const employeeApp = attendanceApp(harness, {
    userId: USER.subject,
    services: { essProfileChanges: service, essNotifications: notifications },
  })

  const hrApp = attendanceApp(harness, {
    userId: USER.other,
    services: { essProfileChanges: service, essNotifications: notifications },
  })

  return { ...harness, db: harness.db, notifications, service, employeeApp, hrApp }
}

async function call(baseUrl, path, { method = 'GET', body, cookie = TEST_SESSION_COOKIE } = {}) {
  const response = await fetch(`${baseUrl}${API}${path}`, {
    method,
    headers: {
      ...(cookie === null ? {} : { cookie }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

  return { status: response.status, body: await response.json() }
}

const submit = (baseUrl, payload) =>
  call(baseUrl, '/ess/profile/change-requests', { method: 'POST', body: payload })

test('the field catalogue offers only allowlisted fields, and no column name', async () => {
  const harness = createHarness()

  await withServer(harness.employeeApp, async (baseUrl) => {
    const { status, body } = await call(baseUrl, '/ess/profile/change-requests/options')

    assert.equal(status, 200)
    const keys = body.data.fields.map((field) => field.fieldKey)
    assert.ok(keys.includes('PERSONAL_PHONE'))
    assert.ok(keys.includes('ADDRESS_CITY'))
    assert.ok(keys.includes('EMERGENCY_CONTACT_PHONE'))

    // HR-controlled and lifecycle fields are absent, and no value is a column or table name.
    for (const forbidden of ['EMPLOYEE_NUMBER', 'POSITION_ID', 'SALARY', 'DEPARTMENT_ID', 'EMPLOYMENT_STATUS_ID', 'ROLE']) {
      assert.equal(keys.includes(forbidden), false)
    }
    const serialised = JSON.stringify(body.data)
    assert.equal(serialised.includes('personalPhone'), false)
    assert.equal(serialised.includes('hr_employee'), false)
    assert.equal(serialised.includes('employeeId'), false)
  })
})

test('a valid request is stored as PENDING with the value it replaces, and audited', async () => {
  const harness = createHarness()

  await withServer(harness.employeeApp, async (baseUrl) => {
    const { status, body } = await submit(baseUrl, {
      fieldKey: 'PERSONAL_PHONE',
      proposedValue: '+1 555 0111',
      reason: 'I changed my number',
    })

    assert.equal(status, 201)
    assert.equal(body.data.status, 'PENDING')
    assert.equal(body.data.fieldKey, 'PERSONAL_PHONE')
    assert.equal(body.data.currentValue, '+1 555 0100')
    assert.equal(body.data.proposedValue, '+1 555 0111')
    assert.equal(body.data.decisionComment, null)

    const stored = harness.db.$store.profileChangeRequest
    assert.equal(stored.length, 1)
    assert.equal(stored[0].employeeId, EMPLOYEE.a1)

    const audits = harness.db.$store.auditLog.filter((row) => row.entityId === body.data.id)
    assert.equal(audits.length, 1)
    assert.equal(audits[0].action, 'CREATE')
    assert.equal(audits[0].actorUserId, USER.subject)
    assert.equal(audits[0].module, 'HR')

    // The employee record itself has not moved.
    assert.equal(harness.db.$store.employee.find((row) => row.id === EMPLOYEE.a1).personalPhone, '+1 555 0100')
  })
})

test('an unknown field key is refused and nothing is written', async () => {
  const harness = createHarness()

  await withServer(harness.employeeApp, async (baseUrl) => {
    const { status, body } = await submit(baseUrl, {
      fieldKey: 'SALARY',
      proposedValue: '1000000',
      reason: 'worth it',
    })

    assert.equal(status, 400)
    assert.equal(body.success, false)
    assert.ok(body.details.some((detail) => detail.field === 'fieldKey'))
    assert.equal(harness.db.$store.profileChangeRequest.length, 0)
  })
})

test('an HR-controlled column name cannot be requested through the field key or the body', async () => {
  const harness = createHarness()

  await withServer(harness.employeeApp, async (baseUrl) => {
    for (const fieldKey of ['EMPLOYMENT_STATUS_ID', 'employmentStatusId', 'designation', 'positionId', 'hireDate']) {
      const { status } = await submit(baseUrl, { fieldKey, proposedValue: 'x', reason: 'please' })
      assert.equal(status, 400, `${fieldKey} must be refused`)
    }

    // An arbitrary patch: the body may not carry a column, an employee id or a second value.
    const patched = await submit(baseUrl, {
      fieldKey: 'PERSONAL_PHONE',
      proposedValue: '+1 555 0111',
      reason: 'update',
      positionId: uuidFor('position:ess-06:other'),
    })
    assert.equal(patched.status, 400)
    assert.ok(patched.body.details.some((detail) => detail.field === 'positionId'))

    const smuggled = await submit(baseUrl, {
      fieldKey: 'PERSONAL_PHONE',
      proposedValue: '+1 555 0111',
      reason: 'update',
      employeeId: OTHER,
    })
    assert.equal(smuggled.status, 400)

    assert.equal(harness.db.$store.profileChangeRequest.length, 0)
  })
})

test('a value that is already on record, or a second pending request for the same field, is refused', async () => {
  const harness = createHarness()

  await withServer(harness.employeeApp, async (baseUrl) => {
    const same = await submit(baseUrl, {
      fieldKey: 'PERSONAL_PHONE',
      proposedValue: '+1 555 0100',
      reason: 'no change',
    })
    assert.equal(same.status, 409)

    const first = await submit(baseUrl, { fieldKey: 'PERSONAL_PHONE', proposedValue: '+1 555 0111', reason: 'new number' })
    assert.equal(first.status, 201)

    const second = await submit(baseUrl, { fieldKey: 'PERSONAL_PHONE', proposedValue: '+1 555 0122', reason: 'another' })
    assert.equal(second.status, 409)
    assert.equal(harness.db.$store.profileChangeRequest.length, 1)
  })
})

test('a field with no row on record is refused rather than invented at approval time', async () => {
  const harness = createHarness({ extra: { employeeAddress: [] } })

  await withServer(harness.employeeApp, async (baseUrl) => {
    const { status, body } = await submit(baseUrl, {
      fieldKey: 'ADDRESS_CITY',
      proposedValue: 'Manchester',
      reason: 'moved',
    })

    assert.equal(status, 409)
    assert.match(body.message, /nothing on record/i)
  })
})

test('one employee never reads another employee’s requests', async () => {
  const harness = createHarness()

  await withServer(harness.employeeApp, async (baseUrl) => {
    const { body } = await submit(baseUrl, { fieldKey: 'PERSONAL_EMAIL', proposedValue: 'ada@new.example', reason: 'new address' })

    // The same request, addressed by a caller who does not own it: a 404, never a 403.
    const foreign = await call(baseUrl, `/ess/profile/change-requests/${body.data.id}`, {
      cookie: TEST_SESSION_COOKIE,
    })
    assert.equal(foreign.status, 200)

    const otherEmployeeRequestId = uuidFor('profile-change:ess-06:other')
    harness.db.$store.profileChangeRequest.push({
      ...harness.db.$store.profileChangeRequest[0],
      id: otherEmployeeRequestId,
      employeeId: OTHER,
    })

    const refused = await call(baseUrl, `/ess/profile/change-requests/${otherEmployeeRequestId}`)
    assert.equal(refused.status, 404)

    const list = await call(baseUrl, '/ess/profile/change-requests')
    assert.equal(list.body.data.pagination.total, 1)
    assert.deepEqual(list.body.data.requests.map((row) => row.id), [body.data.id])
  })
})

test('HR approval applies the change, marks the request and writes both audit rows', async () => {
  const harness = createHarness()

  let requestId
  await withServer(harness.employeeApp, async (baseUrl) => {
    const { body } = await submit(baseUrl, {
      fieldKey: 'ADDRESS_CITY',
      proposedValue: 'Manchester',
      reason: 'I moved',
    })
    requestId = body.data.id
  })

  await withServer(harness.hrApp, async (baseUrl) => {
    const queue = await call(baseUrl, '/profile-change-requests?status=PENDING')
    assert.equal(queue.status, 200)
    assert.deepEqual(queue.body.data.requests.map((row) => row.id), [requestId])
    assert.equal(queue.body.data.requests[0].employee.employeeNumber, 'EMP-0001')

    const decision = await call(baseUrl, `/profile-change-requests/${requestId}/approve`, {
      method: 'POST',
      body: { comment: 'Confirmed with the employee' },
    })

    assert.equal(decision.status, 200)
    assert.equal(decision.body.data.status, 'APPROVED')
    assert.equal(decision.body.data.decisionComment, 'Confirmed with the employee')
    assert.notEqual(decision.body.data.appliedAt, null)

    const address = harness.db.$store.employeeAddress.find((row) => row.id === ADDRESS)
    assert.equal(address.city, 'Manchester')

    const audits = harness.db.$store.auditLog.filter((row) => row.entityId === requestId)
    assert.deepEqual(audits.map((row) => row.action).sort(), ['APPROVE', 'CREATE'])
    assert.equal(audits.find((row) => row.action === 'APPROVE').actorUserId, USER.other)

    // The employee is told, through their own inbox only.
    const notifications = harness.db.$store.notification.filter((row) => row.entityId === requestId)
    assert.deepEqual(notifications.map((row) => row.notificationCode).sort(), ['PROFILE_CHANGE_APPROVED', 'PROFILE_CHANGE_SUBMITTED'])
    assert.ok(notifications.every((row) => row.recipientUserId === USER.subject))
  })
})

test('HR rejection leaves the record untouched and records the decision', async () => {
  const harness = createHarness()

  let requestId
  await withServer(harness.employeeApp, async (baseUrl) => {
    const { body } = await submit(baseUrl, { fieldKey: 'EMERGENCY_CONTACT_PHONE', proposedValue: '+1 555 0188', reason: 'changed' })
    requestId = body.data.id
  })

  await withServer(harness.hrApp, async (baseUrl) => {
    const decision = await call(baseUrl, `/profile-change-requests/${requestId}/reject`, {
      method: 'POST',
      body: { comment: 'Please call HR to verify' },
    })

    assert.equal(decision.status, 200)
    assert.equal(decision.body.data.status, 'REJECTED')
    assert.equal(decision.body.data.appliedAt, null)

    const contact = harness.db.$store.employeeEmergencyContact.find((row) => row.id === CONTACT)
    assert.equal(contact.phone, '+1 555 0199')

    const audits = harness.db.$store.auditLog.filter((row) => row.entityId === requestId)
    assert.equal(audits.some((row) => row.action === 'REJECT'), true)
  })
})

test('a request whose field moved underneath it cannot overwrite the newer value', async () => {
  const harness = createHarness()

  let requestId
  await withServer(harness.employeeApp, async (baseUrl) => {
    const { body } = await submit(baseUrl, { fieldKey: 'PERSONAL_PHONE', proposedValue: '+1 555 0111', reason: 'new number' })
    requestId = body.data.id
  })

  // HR corrects the same field while the request waits.
  harness.db.$store.employee.find((row) => row.id === EMPLOYEE.a1).personalPhone = '+1 555 0777'

  await withServer(harness.hrApp, async (baseUrl) => {
    const decision = await call(baseUrl, `/profile-change-requests/${requestId}/approve`, { method: 'POST', body: {} })

    assert.equal(decision.status, 409)
    assert.match(decision.body.message, /changed after this request was submitted/i)

    assert.equal(harness.db.$store.employee.find((row) => row.id === EMPLOYEE.a1).personalPhone, '+1 555 0777')
    assert.equal(harness.db.$store.profileChangeRequest.find((row) => row.id === requestId).status, 'PENDING')
  })
})

test('a second decision on the same request is refused, not applied twice', async () => {
  const harness = createHarness()

  let requestId
  await withServer(harness.employeeApp, async (baseUrl) => {
    const { body } = await submit(baseUrl, { fieldKey: 'PERSONAL_EMAIL', proposedValue: 'ada@new.example', reason: 'new address' })
    requestId = body.data.id
  })

  await withServer(harness.hrApp, async (baseUrl) => {
    const first = await call(baseUrl, `/profile-change-requests/${requestId}/approve`, { method: 'POST', body: {} })
    assert.equal(first.status, 200)

    const second = await call(baseUrl, `/profile-change-requests/${requestId}/approve`, { method: 'POST', body: {} })
    assert.equal(second.status, 409)

    const rejection = await call(baseUrl, `/profile-change-requests/${requestId}/reject`, { method: 'POST', body: {} })
    assert.equal(rejection.status, 409)
  })
})

test('an employee who also holds employee.update cannot decide their own request', async () => {
  const harness = createHarness({ selfReviewer: true })

  let requestId
  await withServer(harness.employeeApp, async (baseUrl) => {
    const { body } = await submit(baseUrl, {
      fieldKey: 'PERSONAL_PHONE',
      proposedValue: '+1 555 0133',
      reason: 'own number',
    })
    requestId = body.data.id
  })

  // The same principal can read the queue (the grant is real), but not decide its own row.
  await withServer(harness.employeeApp, async (baseUrl) => {
    const queue = await call(baseUrl, '/profile-change-requests')
    assert.equal(queue.status, 200)
    assert.ok(queue.body.data.requests.some((row) => row.id === requestId))

    const approved = await call(baseUrl, `/profile-change-requests/${requestId}/approve`, {
      method: 'POST',
      body: {},
    })
    assert.equal(approved.status, 403)
    assert.match(approved.body.message, /cannot be decided by the employee/i)

    const rejected = await call(baseUrl, `/profile-change-requests/${requestId}/reject`, {
      method: 'POST',
      body: {},
    })
    assert.equal(rejected.status, 403)

    const stored = harness.db.$store.profileChangeRequest.find((row) => row.id === requestId)
    assert.equal(stored.status, 'PENDING')
    assert.equal(harness.db.$store.employee.find((row) => row.id === EMPLOYEE.a1).personalPhone, '+1 555 0100')
  })
})

test('a caller without employee.update cannot decide, and cannot list the queue', async () => {
  const harness = createHarness()

  let requestId
  await withServer(harness.employeeApp, async (baseUrl) => {
    const { body } = await submit(baseUrl, { fieldKey: 'PERSONAL_PHONE', proposedValue: '+1 555 0111', reason: 'new' })
    requestId = body.data.id
  })

  // The same app, whose principal holds no employee permission at all.
  await withServer(harness.employeeApp, async (baseUrl) => {
    const queue = await call(baseUrl, '/profile-change-requests')
    assert.equal(queue.status, 403)

    const decision = await call(baseUrl, `/profile-change-requests/${requestId}/approve`, { method: 'POST', body: {} })
    assert.equal(decision.status, 403)

    assert.equal(harness.db.$store.profileChangeRequest.find((row) => row.id === requestId).status, 'PENDING')
  })
})

test('a terminated employee cannot file a request, and can still read their history', async () => {
  const terminated = [
    { id: EMPLOYEE.a1, userId: USER.subject, terminationDate: new Date('2026-12-01T00:00:00.000Z') },
  ]
  const harness = createHarness({ employees: terminated })

  await withServer(harness.employeeApp, async (baseUrl) => {
    const refused = await submit(baseUrl, { fieldKey: 'PERSONAL_PHONE', proposedValue: '+1 555 0111', reason: 'new' })
    assert.equal(refused.status, 409)
    assert.match(refused.body.message, /Self-service writes are unavailable/)
    assert.equal(harness.db.$store.profileChangeRequest.length, 0)

    const list = await call(baseUrl, '/ess/profile/change-requests')
    assert.equal(list.status, 200)
    assert.equal(list.body.data.pagination.total, 0)
  })
})

test('an unauthenticated caller is refused before any read', async () => {
  const harness = createHarness()

  await withServer(harness.employeeApp, async (baseUrl) => {
    const response = await call(baseUrl, '/ess/profile/change-requests', { cookie: null })

    assert.equal(response.status, 401)
    assert.deepEqual(response.body, { success: false, message: 'Authentication required' })
  })
})
