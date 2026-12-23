import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createEssDocumentUploadService } from '../src/services/essDocumentUpload.service.js'
import { createLocalStorage } from '../src/storage/localStorage.service.js'
import { createNotificationService } from '../src/services/notification.service.js'
import { parseMultipart } from '../src/uploads/multipart.js'
import { EMPLOYEE, USER, attendanceApp, createAttendanceHarness, uuidFor } from './support/attendanceHarness.js'
import { TEST_SESSION_COOKIE, withServer } from './support/http.js'

/**
 * ESS-07: secure employee document uploads.
 *
 * Every test writes to a directory of its own, so a passing assertion about "a file is on disk" can
 * never be satisfied by another test's file, and a refused upload can be shown to have left the
 * directory untouched.
 *
 * The files are built here rather than checked in: a three-byte JPEG header is enough for a
 * signature check, and a fixture binary in the repository would be one more thing to trust.
 */

const API = '/api/v1'
const BOUNDARY = 'systems-workforce-test-boundary'

const TYPE = Object.freeze({
  passport: uuidFor('document-type:ess-07:passport'),
  contract: uuidFor('document-type:ess-07:contract'),
  retired: uuidFor('document-type:ess-07:retired'),
})

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'latin1')
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
])
const HTML = Buffer.from('<html><script>alert(1)</script></html>', 'utf8')

function typeRow(overrides = {}) {
  return {
    id: TYPE.passport,
    code: 'PASSPORT',
    name: 'Passport',
    requiresExpiry: true,
    isMandatory: true,
    isConfidential: false,
    isActive: true,
    ...overrides,
  }
}

/** A `multipart/form-data` body with whatever parts the test needs. */
function multipart({ fields = {}, file = null } = {}) {
  const chunks = []

  for (const [name, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        'utf8',
      ),
    )
  }

  if (file !== null) {
    chunks.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename}"\r\n` +
          `Content-Type: ${file.contentType}\r\n\r\n`,
        'utf8',
      ),
    )
    chunks.push(file.data)
    chunks.push(Buffer.from('\r\n', 'utf8'))
  }

  chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`, 'utf8'))

  return Buffer.concat(chunks)
}

async function withStorage() {
  const dir = await mkdtemp(path.join(tmpdir(), 'ess-07-'))
  return { dir, storage: createLocalStorage({ dir, now: () => new Date('2026-12-21T09:00:00.000Z') }) }
}

/** Every file currently under the storage root, as relative keys. */
async function storedKeys(dir) {
  const keys = []

  async function walk(relative) {
    const entries = await readdir(path.join(dir, relative), { withFileTypes: true }).catch(() => [])

    for (const entry of entries) {
      const child = relative === '' ? entry.name : `${relative}/${entry.name}`
      if (entry.isDirectory()) await walk(child)
      else keys.push(child)
    }
  }

  await walk('')
  return keys.sort()
}

function createHarness(storage, { employees, extra = {}, serviceOverrides = {} } = {}) {
  const harness = createAttendanceHarness({
    employees,
    extra: {
      documentType: [typeRow(), typeRow({ id: TYPE.contract, code: 'CONTRACT', name: 'Employment contract', requiresExpiry: false, isMandatory: false }), typeRow({ id: TYPE.retired, code: 'OLD', name: 'Retired', isActive: false })],
      attachment: [],
      employeeDocument: [],
      ...extra,
    },
  })

  const notifications = createNotificationService({ getDb: () => harness.db })
  const service =
    serviceOverrides.upload ??
    createEssDocumentUploadService({
      getDb: () => harness.db,
      storage,
      notifications,
      maxBytes: 64 * 1024,
      now: () => new Date('2026-12-21T09:00:00.000Z'),
    })

  const app = attendanceApp(harness, {
    userId: USER.subject,
    services: { essDocumentUploads: service, essNotifications: notifications },
  })

  return { ...harness, notifications, service, app }
}

async function upload(baseUrl, body, { cookie = TEST_SESSION_COOKIE } = {}) {
  const response = await fetch(`${baseUrl}${API}/ess/documents`, {
    method: 'POST',
    headers: {
      ...(cookie === null ? {} : { cookie }),
      'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
    },
    body,
  })

  return { status: response.status, body: await response.json() }
}

function validPayload({ overrides = {}, file = {}, fields = {} } = {}) {
  return multipart({
    fields: {
      documentTypeId: TYPE.passport,
      documentNumber: 'P1234567',
      issueDate: '2021-04-02',
      expiryDate: '2031-04-01',
      ...fields,
      ...overrides,
    },
    file: { filename: 'passport.pdf', contentType: 'application/pdf', data: PDF, ...file },
  })
}

test('the catalogue offers the active types and the limits, and no storage path', async () => {
  const { dir, storage } = await withStorage()
  const harness = createHarness(storage)

  try {
    await withServer(harness.app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}${API}/ess/documents/types`, {
        headers: { cookie: TEST_SESSION_COOKIE },
      })
      const body = await response.json()

      assert.equal(response.status, 200)
      assert.deepEqual(body.data.types.map((type) => type.code), ['CONTRACT', 'PASSPORT'])
      assert.deepEqual(body.data.limits.acceptedMimeTypes, ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])
      assert.equal(body.data.limits.maxBytes, 64 * 1024)

      const serialised = JSON.stringify(body.data)
      assert.equal(serialised.includes(dir), false)
      assert.equal(serialised.includes('storageKey'), false)
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a valid PDF is stored under a generated key and recorded as a PENDING document', async () => {
  const { dir, storage } = await withStorage()
  const harness = createHarness(storage)

  try {
    await withServer(harness.app, async (baseUrl) => {
      const response = await upload(baseUrl, validPayload())

      assert.equal(response.status, 201)
      assert.equal(response.body.data.status, 'PENDING')
      assert.equal(response.body.data.documentType.code, 'PASSPORT')
      assert.equal(response.body.data.file.mimeType, 'application/pdf')
      assert.equal(response.body.data.file.sizeBytes, PDF.length)
      assert.equal(response.body.data.file.originalFilename, 'passport.pdf')

      // The file exists, under a key the server chose.
      const keys = await storedKeys(dir)
      assert.equal(keys.length, 1)
      assert.match(keys[0], /^employee-documents\/2026\/12\/[0-9a-f-]{36}\.pdf$/)
      assert.deepEqual(await readFile(path.join(dir, keys[0])), PDF)

      // The rows agree with the bytes.
      const attachment = harness.db.$store.attachment[0]
      assert.equal(attachment.storageKey, keys[0])
      assert.equal(attachment.storageProvider, 'LOCAL')
      assert.equal(attachment.checksumSha256, createHash('sha256').update(PDF).digest('hex'))
      assert.equal(attachment.sizeBytes, BigInt(PDF.length))
      assert.equal(attachment.uploadedByUserId, USER.subject)

      const document = harness.db.$store.employeeDocument[0]
      assert.equal(document.employeeId, EMPLOYEE.a1)
      assert.equal(document.status, 'PENDING')

      // Audited, and announced in the employee's own inbox.
      const audits = harness.db.$store.auditLog.filter((row) => row.entityId === document.id)
      assert.deepEqual(audits.map((row) => row.action), ['CREATE'])
      assert.equal(JSON.stringify(audits[0].afterData).includes('passport.pdf'), true)

      const notifications = harness.db.$store.notification.filter((row) => row.entityId === document.id)
      assert.deepEqual(notifications.map((row) => row.notificationCode), ['DOCUMENT_UPLOADED'])
      assert.equal(notifications[0].recipientUserId, USER.subject)
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a file whose bytes disagree with its declared type is refused, and nothing is written', async () => {
  const { dir, storage } = await withStorage()
  const harness = createHarness(storage)

  try {
    await withServer(harness.app, async (baseUrl) => {
      // PNG bytes announced as a PDF.
      const response = await upload(
        baseUrl,
        validPayload({ file: { filename: 'passport.pdf', contentType: 'application/pdf', data: PNG } }),
      )

      assert.equal(response.status, 400)
      assert.equal(response.body.details[0].field, 'file')
      assert.equal(response.body.details[0].message, 'declared type does not match the file contents')

      assert.deepEqual(await storedKeys(dir), [])
      assert.equal(harness.db.$store.attachment.length, 0)
      assert.equal(harness.db.$store.employeeDocument.length, 0)
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a file that is not an accepted type at all is refused, even when it claims to be', async () => {
  const { dir, storage } = await withStorage()
  const harness = createHarness(storage)

  try {
    await withServer(harness.app, async (baseUrl) => {
      const response = await upload(
        baseUrl,
        validPayload({ file: { filename: 'scan.pdf', contentType: 'application/pdf', data: HTML } }),
      )

      assert.equal(response.status, 400)
      assert.match(response.body.details[0].message, /must be one of/)
      assert.deepEqual(await storedKeys(dir), [])
      assert.equal(harness.db.$store.employeeDocument.length, 0)
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a file larger than the configured limit is refused before it is stored', async () => {
  const { dir, storage } = await withStorage()
  const harness = createHarness(storage)

  try {
    await withServer(harness.app, async (baseUrl) => {
      const big = Buffer.concat([PDF, Buffer.alloc(64 * 1024, 0x20)])
      const response = await upload(baseUrl, validPayload({ file: { data: big } }))

      assert.equal(response.status, 400)
      assert.match(response.body.details[0].message, /must be at most 65536 bytes/)
      assert.deepEqual(await storedKeys(dir), [])
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the same bytes cannot be filed twice by the same employee', async () => {
  const { dir, storage } = await withStorage()
  const harness = createHarness(storage)

  try {
    await withServer(harness.app, async (baseUrl) => {
      const first = await upload(baseUrl, validPayload())
      assert.equal(first.status, 201)

      const second = await upload(baseUrl, validPayload({ file: { filename: 'passport-copy.pdf' } }))
      assert.equal(second.status, 409)
      assert.match(second.body.message, /already on your record/i)

      assert.equal(harness.db.$store.employeeDocument.length, 1)
      assert.equal((await storedKeys(dir)).length, 1)
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/**
 * The duplicate check has to look at *this* employee's copies of those bytes, not at the first
 * attachment that happens to carry them. Another employee filing the same scan is legitimate (one
 * shared certificate, two records), so the naive `findFirst` on the checksum answered "not yours"
 * for a file the employee had already filed — and let the duplicate through.
 */
test('a duplicate is refused even when another employee filed the same scan first', async () => {
  const { dir, storage } = await withStorage()
  const checksum = createHash('sha256').update(PDF).digest('hex')

  const harness = createHarness(storage, {
    extra: {
      attachment: [
        { id: uuidFor('attachment:ess-07:other'), storageProvider: 'LOCAL', storageKey: 'other/shared.pdf', originalFilename: 'shared.pdf', mimeType: 'application/pdf', sizeBytes: BigInt(PDF.length), checksumSha256: checksum, uploadedByUserId: USER.other, isConfidential: false, createdAt: new Date(), updatedAt: new Date(), deletedAt: null },
        { id: uuidFor('attachment:ess-07:mine'), storageProvider: 'LOCAL', storageKey: 'mine/shared.pdf', originalFilename: 'shared.pdf', mimeType: 'application/pdf', sizeBytes: BigInt(PDF.length), checksumSha256: checksum, uploadedByUserId: USER.subject, isConfidential: false, createdAt: new Date(), updatedAt: new Date(), deletedAt: null },
      ],
      employeeDocument: [
        { id: uuidFor('employee-document:ess-07:mine'), employeeId: EMPLOYEE.a1, documentTypeId: TYPE.passport, attachmentId: uuidFor('attachment:ess-07:mine'), status: 'PENDING', createdAt: new Date(), updatedAt: new Date(), deletedAt: null },
      ],
    },
  })

  try {
    await withServer(harness.app, async (baseUrl) => {
      const response = await upload(baseUrl, validPayload())

      assert.equal(response.status, 409)
      assert.match(response.body.message, /already on your record/i)
      assert.equal(harness.db.$store.employeeDocument.length, 1)
      assert.deepEqual(await storedKeys(dir), [])
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a soft-deleted document does not stop the same file being filed again', async () => {
  const { dir, storage } = await withStorage()
  const checksum = createHash('sha256').update(PDF).digest('hex')

  const harness = createHarness(storage, {
    extra: {
      attachment: [
        { id: uuidFor('attachment:ess-07:removed'), storageProvider: 'LOCAL', storageKey: 'removed/passport.pdf', originalFilename: 'passport.pdf', mimeType: 'application/pdf', sizeBytes: BigInt(PDF.length), checksumSha256: checksum, uploadedByUserId: USER.subject, isConfidential: false, createdAt: new Date(), updatedAt: new Date(), deletedAt: null },
      ],
      employeeDocument: [
        { id: uuidFor('employee-document:ess-07:removed'), employeeId: EMPLOYEE.a1, documentTypeId: TYPE.passport, attachmentId: uuidFor('attachment:ess-07:removed'), status: 'REJECTED', createdAt: new Date(), updatedAt: new Date(), deletedAt: new Date('2026-12-20T00:00:00.000Z') },
      ],
    },
  })

  try {
    await withServer(harness.app, async (baseUrl) => {
      const response = await upload(baseUrl, validPayload())

      assert.equal(response.status, 201)
      assert.equal((await storedKeys(dir)).length, 1)
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('metadata outside the allowlist is refused, including the fields the server decides', async () => {
  const { dir, storage } = await withStorage()
  const harness = createHarness(storage)

  try {
    await withServer(harness.app, async (baseUrl) => {
      for (const extra of [
        { employeeId: EMPLOYEE.b1 },
        { status: 'VERIFIED' },
        { isConfidential: 'false' },
        { verifiedByUserId: USER.admin },
      ]) {
        const response = await upload(baseUrl, validPayload({ overrides: extra }))
        assert.equal(response.status, 400, `${Object.keys(extra)[0]} must be refused`)
        assert.ok(response.body.details.some((detail) => detail.field === Object.keys(extra)[0]))
      }

      assert.equal(harness.db.$store.employeeDocument.length, 0)
      assert.deepEqual(await storedKeys(dir), [])
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('an expiry date is required for a type that needs one, and must follow the issue date', async () => {
  const { dir, storage } = await withStorage()
  const harness = createHarness(storage)

  try {
    await withServer(harness.app, async (baseUrl) => {
      const missing = await upload(baseUrl, validPayload({ fields: { expiryDate: '' } }))
      assert.equal(missing.status, 400)
      assert.ok(missing.body.details.some((detail) => detail.field === 'expiryDate'))

      const backwards = await upload(
        baseUrl,
        validPayload({ fields: { issueDate: '2031-04-02', expiryDate: '2021-04-01' } }),
      )
      assert.equal(backwards.status, 400)
      assert.ok(backwards.body.details.some((detail) => detail.field === 'expiryDate'))

      // The same upload without an expiry succeeds for a type that does not require one.
      const contract = await upload(
        baseUrl,
        validPayload({
          fields: { documentTypeId: TYPE.contract, documentNumber: '', issueDate: '', expiryDate: '' },
        }),
      )
      assert.equal(contract.status, 201)
      assert.equal(contract.body.data.documentType.code, 'CONTRACT')
      assert.equal(contract.body.data.expiryDate, null)
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a filename cannot reach the path, and a retired type cannot be chosen', async () => {
  const { dir, storage } = await withStorage()
  const harness = createHarness(storage)

  try {
    await withServer(harness.app, async (baseUrl) => {
      const traversal = await upload(
        baseUrl,
        validPayload({ file: { filename: '../../etc/passwd.pdf' } }),
      )

      assert.equal(traversal.status, 201)
      assert.equal(traversal.body.data.file.originalFilename, 'passwd.pdf')

      const keys = await storedKeys(dir)
      assert.equal(keys.length, 1)
      assert.equal(keys[0].includes('..'), false)
      assert.equal(keys[0].includes('passwd'), false)

      const retired = await upload(baseUrl, validPayload({ fields: { documentTypeId: TYPE.retired } }))
      assert.equal(retired.status, 400)
      assert.ok(retired.body.details.some((detail) => detail.field === 'documentTypeId'))
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a terminated employee keeps their documents and loses the ability to upload', async () => {
  const { dir, storage } = await withStorage()
  const harness = createHarness(storage, {
    employees: [{ id: EMPLOYEE.a1, userId: USER.subject, terminationDate: new Date('2026-12-01T00:00:00.000Z') }],
  })

  try {
    await withServer(harness.app, async (baseUrl) => {
      const response = await upload(baseUrl, validPayload())

      assert.equal(response.status, 409)
      assert.match(response.body.message, /Self-service writes are unavailable/)
      assert.deepEqual(await storedKeys(dir), [])
      assert.equal(harness.db.$store.employeeDocument.length, 0)
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('an unauthenticated upload is refused before a byte is read', async () => {
  const { dir, storage } = await withStorage()
  const harness = createHarness(storage)

  try {
    await withServer(harness.app, async (baseUrl) => {
      const response = await upload(baseUrl, validPayload(), { cookie: null })

      assert.equal(response.status, 401)
      assert.deepEqual(response.body, { success: false, message: 'Authentication required' })
      assert.deepEqual(await storedKeys(dir), [])
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a failed database write removes the file it had already stored', async () => {
  const { dir, storage } = await withStorage()
  const removed = []

  const failingStorage = {
    provider: 'LOCAL',
    root: storage.root,
    save: storage.save,
    resolve: storage.resolve,
    async remove(key) {
      removed.push(key)
      await storage.remove(key)
    },
  }

  const harness = createHarness(storage)
  const service = createEssDocumentUploadService({
    getDb: () => ({
      ...harness.db,
      documentType: harness.db.documentType,
      attachment: harness.db.attachment,
      employeeDocument: harness.db.employeeDocument,
      $transaction: async () => {
        throw new Error('transaction refused')
      },
    }),
    storage: failingStorage,
    notifications: createNotificationService({ getDb: () => harness.db }),
    maxBytes: 64 * 1024,
  })

  const app = attendanceApp(harness, { userId: USER.subject, services: { essDocumentUploads: service } })

  try {
    await withServer(app, async (baseUrl) => {
      const response = await upload(baseUrl, validPayload())

      assert.equal(response.status, 500)
      assert.equal(removed.length, 1)
      assert.deepEqual(await storedKeys(dir), [])
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the multipart reader refuses a body that is not multipart, a second file, and a truncated part', () => {
  const refusal = (pattern) => (error) =>
    error.details?.[0]?.message !== undefined && pattern.test(error.details[0].message)

  assert.throws(
    () => parseMultipart(Buffer.from('not multipart'), 'application/json'),
    refusal(/multipart\/form-data/),
  )
  assert.throws(
    () => parseMultipart(Buffer.alloc(0), `multipart/form-data; boundary=${BOUNDARY}`),
    refusal(/required/),
  )

  const twoFiles = multipart({
    fields: {},
    file: { filename: 'a.pdf', contentType: 'application/pdf', data: PDF },
  }).toString('latin1')

  const duplicated = Buffer.from(
    twoFiles.replace(
      `--${BOUNDARY}--`,
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="b.pdf"\r\nContent-Type: application/pdf\r\n\r\n${PDF.toString('latin1')}\r\n--${BOUNDARY}--`,
    ),
    'latin1',
  )

  assert.throws(
    () => parseMultipart(duplicated, `multipart/form-data; boundary=${BOUNDARY}`),
    refusal(/exactly one file/),
  )

  const truncated = multipart({ file: { filename: 'a.pdf', contentType: 'application/pdf', data: PDF } })
  assert.throws(
    () => parseMultipart(truncated.subarray(0, truncated.length - 12), `multipart/form-data; boundary=${BOUNDARY}`),
    refusal(/truncated/),
  )
})
