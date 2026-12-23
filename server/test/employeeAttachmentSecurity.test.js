import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { createAuditService } from '../src/services/audit.service.js'
import { createEmployeeService } from '../src/services/employee.service.js'
import { ConflictError, NotFoundError } from '../src/utils/AppError.js'
import { DEPARTMENT, USER, uuidFor } from './support/authorizationFixtures.js'
import {
  EMPLOYEE,
  VALID_CREATE_PAYLOAD,
  createEmployeeHarness,
  employeeRow,
  scopedEmployeeAccess,
} from './support/employeeFixtures.js'
import { TEST_SESSION_COOKIE, stubAuthService, withServer } from './support/http.js'

/**
 * Employee photo attachment security (F-A5-03).
 *
 * No attachment retrieval route exists in this milestone — there is no storage provider, no
 * upload endpoint, no download endpoint and no static file serving. These tests therefore prove
 * three things that are true today: nothing serves attachment content, nothing exposes storage
 * metadata, and the reference itself is held fail-closed. The authorization contract a future
 * retrieval route must satisfy is documented in `docs/backend/EMPLOYEE_MANAGEMENT.md`.
 */

const ACTOR = { userId: USER.subject }
const API = '/api/v1'

const PHOTO = Object.freeze({
  usable: uuidFor('attachment:photo'),
  deleted: uuidFor('attachment:photo-deleted'),
  confidential: uuidFor('attachment:photo-confidential'),
  otherEmployee: uuidFor('attachment:other-employee'),
})

function attachmentRow({ id, isConfidential = false, deletedAt = null, storageKey }) {
  return {
    id,
    storageProvider: 'S3',
    storageKey: storageKey ?? `employees/${id}.jpg`,
    originalFilename: 'portrait.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: BigInt(2048),
    checksumSha256: 'a'.repeat(64),
    uploadedByUserId: USER.admin,
    isConfidential,
    deletedAt,
  }
}

function seededAttachments() {
  return [
    attachmentRow({ id: PHOTO.usable }),
    attachmentRow({ id: PHOTO.deleted, deletedAt: new Date('2026-12-01T00:00:00.000Z') }),
    attachmentRow({ id: PHOTO.confidential, isConfidential: true }),
    attachmentRow({ id: PHOTO.otherEmployee }),
  ]
}

function harnessWithAttachments(overrides = {}) {
  return createEmployeeHarness({
    ...scopedEmployeeAccess(),
    extra: { attachment: seededAttachments() },
    ...overrides,
  })
}

async function rejectionOf(run) {
  try {
    await run()
  } catch (error) {
    return error
  }
  assert.fail('expected the call to be refused')
}

function writes(db) {
  return {
    employees: db.$store.employee.length,
    history: db.$store.employmentHistory.length,
    audit: db.$store.auditLog.length,
  }
}

// --- nothing serves attachment content -------------------------------------------------

test('no attachment route exists: every plausible retrieval path is 404', async () => {
  const harness = harnessWithAttachments()
  const app = createApp({
    services: {
      auth: stubAuthService({
        principal: {
          id: USER.subject,
          email: 'principal@example.com',
          username: 'principal',
          accountType: 'EMPLOYEE',
          lastLoginAt: null,
          mustChangePassword: false,
        },
      }),
      authorization: harness.authz,
      employee: createEmployeeService({
        getDb: () => harness.db,
        audit: createAuditService({ getDb: () => harness.db }),
        authorization: harness.authz,
      }),
    },
  })

  await withServer(app, async (baseUrl) => {
    const paths = [
      `/attachments/${PHOTO.usable}`,
      `/attachments/${PHOTO.usable}/download`,
      `/employees/${EMPLOYEE.a1}/photo`,
      `/employees/${EMPLOYEE.a1}/photo/download`,
      `/files/${PHOTO.usable}`,
    ]

    for (const path of paths) {
      const response = await fetch(`${baseUrl}${API}${path}`, {
        headers: { cookie: TEST_SESSION_COOKIE },
      })
      assert.equal(response.status, 404, `${path} must not resolve to a route`)

      const body = await response.text()

      // The 404 body echoes the request path, so the assertions target storage material only.
      assert.ok(!body.includes(`employees/${PHOTO.usable}.jpg`), 'no storage key in the body')
      assert.ok(!body.includes('.jpg'), 'no storage key or filename in the body')
      assert.ok(!body.includes('portrait.jpg'), 'no filename in the body')
      assert.ok(!body.includes('checksum'), 'no checksum in the body')
    }
  })
})

test('an unauthenticated caller cannot read an employee profile, so it cannot reach a photo id either', async () => {
  const harness = harnessWithAttachments()
  const app = createApp({
    services: {
      auth: stubAuthService({
        principal: {
          id: USER.subject,
          email: 'principal@example.com',
          username: 'principal',
          accountType: 'EMPLOYEE',
          lastLoginAt: null,
          mustChangePassword: false,
        },
      }),
      authorization: harness.authz,
      employee: createEmployeeService({
        getDb: () => harness.db,
        audit: createAuditService({ getDb: () => harness.db }),
        authorization: harness.authz,
      }),
    },
  })

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${API}/employees/${EMPLOYEE.a1}`)
    assert.equal(response.status, 401)

    const body = await response.text()
    assert.ok(!body.includes(PHOTO.usable), 'no attachment id for an anonymous caller')
  })
})

// --- the DTO exposes an opaque reference only ------------------------------------------

test('an employee response carries the attachment id and never its storage metadata', async () => {
  const harness = harnessWithAttachments()

  const created = await harness.employees.create(
    { ...VALID_CREATE_PAYLOAD, photoAttachmentId: PHOTO.usable },
    ACTOR,
  )
  const profile = await harness.employees.getById(created.id, ACTOR)
  const page = await harness.employees.list({}, ACTOR)
  const updated = await harness.employees.update(created.id, { firstName: 'Gracee' }, ACTOR)

  for (const [label, payload] of [
    ['create', created],
    ['profile', profile],
    ['update', updated],
  ]) {
    const serialised = JSON.stringify(payload)

    assert.equal(payload.employment.photoAttachmentId, PHOTO.usable)
    for (const forbidden of [
      'storageKey',
      'storageProvider',
      'originalFilename',
      'mimeType',
      'sizeBytes',
      'checksumSha256',
      'uploadedByUserId',
      'isConfidential',
      'employees/',
      'portrait.jpg',
    ]) {
      assert.ok(!serialised.includes(forbidden), `${label} must not expose ${forbidden}`)
    }
  }

  // The directory is asserted separately: it does not carry the attachment id at all.
  assert.ok(!JSON.stringify(page).includes('storageKey'))
  assert.ok(!JSON.stringify(page).includes('portrait.jpg'))
})

test('the directory omits the attachment id, keeping the identifier on the profile only', async () => {
  const harness = harnessWithAttachments()

  await harness.employees.create({ ...VALID_CREATE_PAYLOAD, photoAttachmentId: PHOTO.usable }, ACTOR)
  const page = await harness.employees.list({}, ACTOR)

  const entry = page.data.find((row) => row.employeeNumber === 'EMP-1000')
  assert.equal(entry.employment.photoAttachmentId, undefined)
  assert.ok(!JSON.stringify(page).includes(PHOTO.usable))
})

// --- the reference is fail-closed -------------------------------------------------------

test('a soft-deleted attachment cannot be used as a photo', async () => {
  const harness = harnessWithAttachments()
  const before = writes(harness.db)

  const createError = await rejectionOf(() =>
    harness.employees.create({ ...VALID_CREATE_PAYLOAD, photoAttachmentId: PHOTO.deleted }, ACTOR),
  )
  assert.ok(createError instanceof NotFoundError)
  assert.equal(createError.message, 'Photo attachment not found')
  assert.deepEqual(writes(harness.db), before)

  const updateError = await rejectionOf(() =>
    harness.employees.update(EMPLOYEE.a1, { photoAttachmentId: PHOTO.deleted }, ACTOR),
  )
  assert.ok(updateError instanceof NotFoundError)
  assert.deepEqual(writes(harness.db), before)
})

test('an unknown attachment cannot be used as a photo', async () => {
  const harness = harnessWithAttachments()
  const before = writes(harness.db)

  const createError = await rejectionOf(() =>
    harness.employees.create(
      { ...VALID_CREATE_PAYLOAD, photoAttachmentId: uuidFor('attachment:missing') },
      ACTOR,
    ),
  )
  assert.ok(createError instanceof NotFoundError)
  assert.deepEqual(writes(harness.db), before)

  const updateError = await rejectionOf(() =>
    harness.employees.update(EMPLOYEE.a1, {
      photoAttachmentId: uuidFor('attachment:missing'),
    }, ACTOR),
  )
  assert.ok(updateError instanceof NotFoundError)
  assert.deepEqual(writes(harness.db), before)
})

test('a confidential attachment cannot be linked as an employee photo', async () => {
  const harness = harnessWithAttachments()
  const before = writes(harness.db)

  const createError = await rejectionOf(() =>
    harness.employees.create(
      { ...VALID_CREATE_PAYLOAD, photoAttachmentId: PHOTO.confidential },
      ACTOR,
    ),
  )
  assert.ok(createError instanceof ConflictError)
  assert.match(createError.message, /confidential/)
  assert.deepEqual(writes(harness.db), before)

  const updateError = await rejectionOf(() =>
    harness.employees.update(EMPLOYEE.a1, { photoAttachmentId: PHOTO.confidential }, ACTOR),
  )
  assert.ok(updateError instanceof ConflictError)
  assert.deepEqual(writes(harness.db), before)
})

test('an update cannot store an attachment reference it never validated', async () => {
  const harness = harnessWithAttachments()
  const before = writes(harness.db)

  await rejectionOf(() =>
    harness.employees.update(EMPLOYEE.a1, { photoAttachmentId: uuidFor('attachment:ghost') }, ACTOR),
  )

  const stored = harness.db.$store.employee.find((row) => row.id === EMPLOYEE.a1)
  assert.equal(stored.photoAttachmentId, null, 'the reference was not written')
  assert.deepEqual(writes(harness.db), before, 'no audit row for a rejected update')
})

test('clearing the photo is allowed and needs no attachment', async () => {
  const harness = harnessWithAttachments({
    employees: [employeeRow({ photoAttachmentId: PHOTO.usable })],
  })

  const updated = await harness.employees.update(EMPLOYEE.a1, { photoAttachmentId: null }, ACTOR)
  assert.equal(updated.employment.photoAttachmentId, null)
})

test('a usable attachment is stored as the opaque id and survives a read', async () => {
  const harness = harnessWithAttachments()

  const created = await harness.employees.create(
    { ...VALID_CREATE_PAYLOAD, photoAttachmentId: PHOTO.usable },
    ACTOR,
  )
  const profile = await harness.employees.getById(created.id, ACTOR)

  assert.equal(profile.employment.photoAttachmentId, PHOTO.usable)
  assert.equal(
    harness.db.$store.employee.find((row) => row.id === created.id).photoAttachmentId,
    PHOTO.usable,
  )
})

test('an attachment is not a way to reach another employee: the link grants no read access', async () => {
  const harness = createEmployeeHarness({
    ...scopedEmployeeAccess({ scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
    employees: [
      employeeRow(),
      employeeRow({
        id: EMPLOYEE.b1,
        employeeNumber: 'EMP-0003',
        workEmail: 'branch.b@example.com',
        branchId: uuidFor('branch:b'),
        departmentId: uuidFor('department:b1'),
        photoAttachmentId: PHOTO.otherEmployee,
      }),
    ],
    extra: { attachment: seededAttachments() },
  })

  // The photo id of an out-of-scope employee is not reachable through the directory, the profile
  // or the attachment itself, because no attachment endpoint exists.
  const page = await harness.employees.list({}, ACTOR)
  assert.ok(!JSON.stringify(page).includes(PHOTO.otherEmployee))

  const error = await rejectionOf(() => harness.employees.getById(EMPLOYEE.b1, ACTOR))
  assert.equal(error.statusCode, 403)
})
