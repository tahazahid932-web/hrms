import assert from 'node:assert/strict'
import test from 'node:test'
import { createEssDocumentsService } from '../src/services/essDocuments.service.js'
import { EMPLOYEE, USER, attendanceApp, createAttendanceHarness, uuidFor } from './support/attendanceHarness.js'
import { TEST_SESSION_COOKIE, withServer } from './support/http.js'

/**
 * ESS-05: My Documents — the employee's own document rows, and nothing behind them.
 *
 * The API is driven for real: the session principal is the employee's linked account, the
 * `requireOwnEmployee` guard resolves the employee from it, and the service reads the fake
 * database. No storage provider is configured in this repository, so the assertions are about the
 * metadata a document centre may show — never about bytes.
 */

const API = '/api/v1'
const OTHER = EMPLOYEE.b1

const TYPE = Object.freeze({
  passport: uuidFor('document-type:passport'),
  contract: uuidFor('document-type:contract'),
  missing: uuidFor('document-type:missing'),
})

const ATTACHMENT = Object.freeze({
  passport: uuidFor('attachment:ess-05-passport'),
  contract: uuidFor('attachment:ess-05-contract'),
  withdrawn: uuidFor('attachment:ess-05-withdrawn'),
  otherEmployee: uuidFor('attachment:ess-05-other'),
})

const DOCUMENT = Object.freeze({
  passport: uuidFor('employee-document:ess-05-passport'),
  contract: uuidFor('employee-document:ess-05-contract'),
  withdrawnFile: uuidFor('employee-document:ess-05-withdrawn'),
  untyped: uuidFor('employee-document:ess-05-untyped'),
  deleted: uuidFor('employee-document:ess-05-deleted'),
  otherEmployee: uuidFor('employee-document:ess-05-other'),
})

const dateColumn = (isoDate) => new Date(`${isoDate}T00:00:00.000Z`)

function attachmentRow(overrides = {}) {
  return {
    id: ATTACHMENT.passport,
    storageProvider: 'LOCAL',
    storageKey: 'documents/2026/passport-scan.pdf',
    originalFilename: 'passport-scan.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 240_118n,
    checksumSha256: 'c'.repeat(64),
    uploadedByUserId: USER.admin,
    isConfidential: false,
    deletedAt: null,
    createdAt: new Date('2026-11-02T09:00:00.000Z'),
    ...overrides,
  }
}

function documentRow(overrides = {}) {
  return {
    id: DOCUMENT.passport,
    employeeId: EMPLOYEE.a1,
    documentTypeId: TYPE.passport,
    attachmentId: ATTACHMENT.passport,
    documentNumber: 'P1234567',
    issueDate: dateColumn('2021-04-02'),
    expiryDate: dateColumn('2031-04-01'),
    status: 'VERIFIED',
    verifiedByUserId: USER.other,
    verifiedAt: new Date('2026-11-03T10:15:00.000Z'),
    rejectionReason: null,
    isConfidential: false,
    deletedAt: null,
    createdAt: new Date('2026-11-02T09:30:00.000Z'),
    ...overrides,
  }
}

function essSeed() {
  return {
    documentType: [
      { id: TYPE.passport, code: 'PASSPORT', name: 'Passport', requiresExpiry: true, isMandatory: true, isConfidential: false, isActive: true },
      { id: TYPE.contract, code: 'CONTRACT', name: 'Employment contract', requiresExpiry: false, isMandatory: false, isConfidential: true, isActive: true },
    ],
    attachment: [
      attachmentRow(),
      attachmentRow({
        id: ATTACHMENT.contract,
        storageKey: 'documents/2026/contract.pdf',
        originalFilename: 'contract.pdf',
        sizeBytes: 51_200n,
        isConfidential: true,
      }),
      attachmentRow({
        id: ATTACHMENT.withdrawn,
        storageKey: 'documents/2026/withdrawn.pdf',
        originalFilename: 'withdrawn.pdf',
        deletedAt: new Date('2026-11-20T09:00:00.000Z'),
      }),
      attachmentRow({
        id: ATTACHMENT.otherEmployee,
        storageKey: 'documents/2026/other.pdf',
        originalFilename: 'other.pdf',
        uploadedByUserId: USER.other,
      }),
    ],
    employeeDocument: [
      documentRow(),
      documentRow({
        id: DOCUMENT.contract,
        documentTypeId: TYPE.contract,
        attachmentId: ATTACHMENT.contract,
        documentNumber: null,
        issueDate: dateColumn('2026-01-05'),
        expiryDate: null,
        status: 'PENDING',
        verifiedByUserId: null,
        verifiedAt: null,
        isConfidential: true,
        createdAt: new Date('2026-11-04T09:30:00.000Z'),
      }),
      // The file was withdrawn: the document stays, without a file.
      documentRow({
        id: DOCUMENT.withdrawnFile,
        attachmentId: ATTACHMENT.withdrawn,
        documentNumber: 'D4455667',
        status: 'EXPIRED',
        verifiedAt: null,
        verifiedByUserId: null,
        expiryDate: dateColumn('2026-11-19'),
        createdAt: new Date('2026-11-05T09:30:00.000Z'),
      }),
      // A type that cannot be resolved: the row is real, the catalogue entry is not.
      documentRow({
        id: DOCUMENT.untyped,
        documentTypeId: TYPE.missing,
        attachmentId: ATTACHMENT.passport,
        documentNumber: null,
        status: 'REJECTED',
        rejectionReason: 'The scan is unreadable',
        verifiedAt: null,
        verifiedByUserId: null,
        createdAt: new Date('2026-11-06T09:30:00.000Z'),
      }),
      // Soft-deleted documents are not part of the centre.
      documentRow({
        id: DOCUMENT.deleted,
        attachmentId: ATTACHMENT.contract,
        deletedAt: new Date('2026-11-21T09:00:00.000Z'),
        createdAt: new Date('2026-11-07T09:30:00.000Z'),
      }),
      // Another employee's document, which must never appear.
      documentRow({
        id: DOCUMENT.otherEmployee,
        employeeId: OTHER,
        attachmentId: ATTACHMENT.otherEmployee,
        createdAt: new Date('2026-11-08T09:30:00.000Z'),
      }),
    ],
  }
}

function createHarness({ extra = {} } = {}) {
  const harness = createAttendanceHarness({ extra: { ...essSeed(), ...extra } })
  const documents = createEssDocumentsService({ db: harness.db })
  const app = attendanceApp(harness, {
    userId: USER.subject,
    services: { essDocuments: documents },
  })

  return { ...harness, documents, app }
}

async function getJson(baseUrl, path, { cookie = TEST_SESSION_COOKIE } = {}) {
  const response = await fetch(`${baseUrl}${API}${path}`, {
    headers: cookie === null ? {} : { cookie },
  })

  return { status: response.status, body: await response.json() }
}

function uuidsIn(payload) {
  const serialised = JSON.stringify(payload)
  return [...new Set(serialised.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [])]
}

test('GET /ess/documents refuses an unauthenticated caller', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const response = await getJson(baseUrl, '/ess/documents', { cookie: null })

    assert.equal(response.status, 401)
    assert.deepEqual(response.body, { success: false, message: 'Authentication required' })
  })
})

test('the document centre lists the employee’s own documents, newest first', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const { status, body } = await getJson(baseUrl, '/ess/documents')

    assert.equal(status, 200)
    assert.deepEqual(
      body.data.documents.map((document) => document.documentType?.code ?? null),
      [null, 'PASSPORT', 'CONTRACT', 'PASSPORT'],
    )
    assert.equal(body.data.pagination.total, 4)
    assert.equal(body.data.pagination.page, 1)
    assert.equal(body.data.pagination.pageSize, 20)
  })
})

test('one employee never sees another employee’s documents', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const { body } = await getJson(baseUrl, '/ess/documents?employeeId=' + OTHER)

    assert.equal(body.data.pagination.total, 4)
    for (const document of body.data.documents) {
      assert.equal(document.reference === 'P1', false)
    }
  })
})

test('a document carries its type, dates, status and file name — and no storage detail', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const { body } = await getJson(baseUrl, '/ess/documents')
    const passport = body.data.documents.find((document) => document.status === 'VERIFIED')

    assert.deepEqual(passport.documentType, {
      code: 'PASSPORT',
      name: 'Passport',
      isMandatory: true,
    })
    assert.equal(passport.reference, 'P1234567')
    assert.equal(passport.issueDate, '2021-04-02')
    assert.equal(passport.expiryDate, '2031-04-01')
    assert.equal(passport.status, 'VERIFIED')
    assert.equal(passport.verifiedAt, '2026-11-03T10:15:00.000Z')
    assert.deepEqual(passport.file, {
      name: 'passport-scan.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 240118,
    })

    // A key, a provider, a checksum or the verifier's account are not the employee's to read, and
    // there is no download to offer: no storage provider is configured in this repository.
    assert.deepEqual(Object.keys(passport).sort(), [
      'documentType',
      'expiryDate',
      'file',
      'isConfidential',
      'issueDate',
      'reference',
      'rejectionReason',
      'status',
      'verifiedAt',
    ])
    assert.deepEqual(Object.keys(passport.file).sort(), ['mimeType', 'name', 'sizeBytes'])

    const serialised = JSON.stringify(body.data)
    assert.equal(serialised.includes('documents/2026'), false)
    assert.equal(serialised.includes('LOCAL'), false)
    assert.equal(serialised.includes('checksum'), false)
    assert.deepEqual(uuidsIn(body.data), [])
  })
})

test('a withdrawn file is reported as no file, and the document stays', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const { body } = await getJson(baseUrl, '/ess/documents')
    const withdrawn = body.data.documents.find((document) => document.status === 'EXPIRED')

    assert.equal(withdrawn.file, null)
    assert.equal(withdrawn.expiryDate, '2026-11-19')
  })
})

test('a document whose type cannot be resolved reports no type rather than an identifier', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const { body } = await getJson(baseUrl, '/ess/documents')
    const untyped = body.data.documents.find((document) => document.status === 'REJECTED')

    assert.equal(untyped.documentType, null)
    assert.equal(untyped.rejectionReason, 'The scan is unreadable')
  })
})

test('the status filter selects only the statuses it names', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const verified = await getJson(baseUrl, '/ess/documents?status=VERIFIED')

    assert.equal(verified.body.data.pagination.total, 1)
    assert.equal(verified.body.data.documents[0].status, 'VERIFIED')

    const invalid = await getJson(baseUrl, '/ess/documents?status=ARCHIVED')
    assert.equal(invalid.status, 400)
  })
})

test('the document centre pages in the database, not in memory', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    const first = await getJson(baseUrl, '/ess/documents?pageSize=1&page=1')
    const second = await getJson(baseUrl, '/ess/documents?pageSize=1&page=2')

    assert.equal(first.body.data.pagination.total, 4)
    assert.equal(first.body.data.pagination.totalPages, 4)
    assert.equal(first.body.data.pagination.hasNextPage, true)
    assert.equal(second.body.data.pagination.hasPreviousPage, true)
    assert.notEqual(
      first.body.data.documents[0].documentType?.code,
      second.body.data.documents[0].documentType?.code,
    )
  })
})

test('the document centre reads metadata only: a JSON write is refused before anything is stored', async () => {
  const harness = createHarness()

  await withServer(harness.app, async (baseUrl) => {
    // ESS-07 adds `POST /ess/documents` for multipart uploads. A JSON body is not one, so the route
    // refuses it rather than creating a document from client-supplied metadata.
    const post = await fetch(`${baseUrl}${API}/ess/documents`, {
      method: 'POST',
      headers: { cookie: TEST_SESSION_COOKIE, 'content-type': 'application/json' },
      body: JSON.stringify({ documentTypeId: TYPE.passport, status: 'VERIFIED' }),
    })

    assert.equal(post.status, 400)

    // No other write verb exists on an individual document.
    for (const method of ['PATCH', 'PUT', 'DELETE']) {
      const response = await fetch(`${baseUrl}${API}/ess/documents/${DOCUMENT.passport}`, { method, headers: { cookie: TEST_SESSION_COOKIE } })
      assert.equal(response.status, 404, `${method} must not be routed`)
    }

    await getJson(baseUrl, '/ess/documents')
  })

  assert.deepEqual(harness.db.$store.auditLog, [])
  assert.deepEqual(harness.db.$store.employeeDocument.length, 6)
})

test('an employee can read their documents after termination', async () => {
  const harness = createAttendanceHarness({
    employees: [
      {
        id: EMPLOYEE.a1,
        employmentStatusId: uuidFor('employment-status:terminal'),
        terminationDate: dateColumn('2026-12-01'),
      },
    ],
    extra: essSeed(),
  })
  const documents = createEssDocumentsService({ db: harness.db })
  const app = attendanceApp(harness, { userId: USER.subject, services: { essDocuments: documents } })

  await withServer(app, async (baseUrl) => {
    const { status, body } = await getJson(baseUrl, '/ess/documents')

    assert.equal(status, 200)
    assert.equal(body.data.pagination.total, 4)
  })
})

test('a caller with no employee record is refused before any document is read', async () => {
  const harness = createHarness()
  const app = attendanceApp(harness, {
    userId: uuidFor('user:not-an-employee'),
    services: { essDocuments: createEssDocumentsService({ db: harness.db }) },
  })

  await withServer(app, async (baseUrl) => {
    const { status } = await getJson(baseUrl, '/ess/documents')

    assert.equal(status, 403)
  })
})
