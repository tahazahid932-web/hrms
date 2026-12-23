import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before } from 'node:test'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { createAuditService } from '../../src/services/audit.service.js'
import { createDocumentDownloadService } from '../../src/services/documentDownload.service.js'
import { createAuthorizationService } from '../../src/services/authorization.service.js'
import { createLocalStorage } from '../../src/storage/localStorage.service.js'
import { count, lockDatabase, one, seedGraph, unlockDatabase } from './harness.js'
import { connectionString, integrationEnabled, integrationTest } from './support.js'

/**
 * Phase 4: private document download, against the real schema and a real filesystem.
 *
 * The bytes live in a temporary directory created for this file and removed afterwards. Nothing is
 * mocked: the attachment row is real, the file is real, the containment checks run against real
 * `realpath` results, and the audit row is read back from `core_audit_log`.
 *
 * The cases that matter are the refusals. A download endpoint that works is easy; one that answers
 * "not found" for a document belonging to somebody else, for a deleted row, for a row whose file was
 * removed outside the application, and for a symlink pointing out of the storage root is the thing
 * worth proving.
 */

let sql
let prisma
let download
let storage
let root
let graph
let documentTypeId
let confidentialTypeId

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF\n')
const PDF_SHA = createHash('sha256').update(PDF).digest('hex')

before(async () => {
  if (!integrationEnabled) return

  sql = new pg.Client({ connectionString: connectionString() })
  await sql.connect()
  await lockDatabase(sql)
  graph = await seedGraph(sql)

  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: connectionString() }) })
  root = await mkdtemp(path.join(tmpdir(), 'sw-download-'))
  storage = createLocalStorage({ dir: root })

  download = createDocumentDownloadService({
    db: prisma,
    storage,
    auditService: createAuditService({ getDb: () => prisma }),
    authorization: createAuthorizationService({ getDb: () => prisma }),
  })

  const type = await one(
    sql,
    `INSERT INTO hr_document_type (id, code, name, updated_at)
     VALUES ($1, 'CONTRACT_PHASE4', 'Contract', now()) RETURNING id`,
    [randomUUID()],
  )
  documentTypeId = type.id

  const confidential = await one(
    sql,
    `INSERT INTO hr_document_type (id, code, name, is_confidential, updated_at)
     VALUES ($1, 'MEDICAL_PHASE4', 'Medical certificate', true, now()) RETURNING id`,
    [randomUUID()],
  )
  confidentialTypeId = confidential.id

  await grantEmployeeRead(graph.userId)
})

/**
 * `employee.read` at GLOBAL scope for the administrator cases. The authorization service is the real
 * one; only the role that grants the permission is written here, because provisioning is M-10.
 */
async function grantEmployeeRead(userId) {
  const role = await one(
    sql,
    `INSERT INTO auth_role (id, code, name, updated_at)
     VALUES (gen_random_uuid(), $1, $1, now()) RETURNING id`,
    [`DOC_READ_${userId.slice(0, 8).toUpperCase()}`],
  )
  const permission = await one(
    sql,
    `INSERT INTO auth_permission (id, code, module, resource, action, updated_at)
     VALUES (gen_random_uuid(), 'employee.read', 'HR', 'employee', 'READ', now()) RETURNING id`,
  )
  await sql.query(
    `INSERT INTO auth_role_permission (id, role_id, permission_id) VALUES (gen_random_uuid(), $1, $2)`,
    [role.id, permission.id],
  )
  await sql.query(
    `INSERT INTO auth_user_role_assignment (id, user_id, role_id, scope_type, effective_from, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'GLOBAL', now(), now())`,
    [userId, role.id],
  )
}

after(async () => {
  if (prisma) await prisma.$disconnect()

  if (root) await rm(root, { recursive: true, force: true })

  if (sql) {
    await unlockDatabase(sql).catch(() => {})
    await sql.end()
  }
})

/** Write a real file under the storage root and return the row it belongs to. */
async function createDocument({
  employeeId = graph.employeeId,
  typeId = documentTypeId,
  mimeType = 'application/pdf',
  filename = 'contract.pdf',
  bytes = PDF,
  isConfidential = false,
  keySuffix = randomUUID(),
  writeFileToDisk = true,
} = {}) {
  const storageKey = `employee-documents/2026/12/${keySuffix}.pdf`

  if (writeFileToDisk) {
    const absolute = path.join(root, storageKey)
    await mkdir(path.dirname(absolute), { recursive: true })
    await writeFile(absolute, bytes, { mode: 0o600 })
  }

  const attachment = await one(
    sql,
    `INSERT INTO core_attachment
       (id, storage_provider, storage_key, original_filename, mime_type, size_bytes, checksum_sha256, is_confidential, updated_at)
     VALUES ($1, 'LOCAL', $2, $3, $4, $5, $6, $7, now()) RETURNING id`,
    [
      randomUUID(),
      storageKey,
      filename,
      mimeType,
      String(bytes.length),
      createHash('sha256').update(bytes).digest('hex'),
      isConfidential,
    ],
  )

  const document = await one(
    sql,
    `INSERT INTO hr_employee_document
       (id, employee_id, document_type_id, attachment_id, status, is_confidential, updated_at)
     VALUES ($1, $2, $3, $4, 'PENDING', $5, now()) RETURNING id`,
    [randomUUID(), employeeId, typeId, attachment.id, isConfidential],
  )

  return { documentId: document.id, attachmentId: attachment.id, storageKey }
}

integrationTest('a document owner downloads the stored bytes and receives the metadata', async () => {
  const { documentId } = await createDocument()

  const result = await download.openForEmployee({
    employeeId: graph.employeeId,
    documentId,
    actorUserId: graph.userId,
  })

  assert.deepEqual(result.buffer, PDF, 'the bytes are the ones on disk')
  assert.equal(result.sizeBytes, PDF.length)
  assert.equal(result.mimeType, 'application/pdf')
  assert.equal(result.filename, 'contract.pdf')
  assert.equal(result.checksumSha256, PDF_SHA)
})

integrationTest('a download is audited with the document, the size and the route', async () => {
  const { documentId } = await createDocument()

  await download.openForEmployee({ employeeId: graph.employeeId, documentId, actorUserId: graph.userId })

  const row = await one(
    sql,
    `SELECT action, entity_type, entity_id, after_data
       FROM core_audit_log
      WHERE entity_id = $1 AND entity_type = 'employee_document'
      ORDER BY created_at DESC LIMIT 1`,
    [documentId],
  )

  assert.equal(row.action, 'EXPORT')
  assert.equal(row.after_data.via, 'ESS')
  assert.equal(row.after_data.sizeBytes, PDF.length)
  assert.equal(
    JSON.stringify(row.after_data).includes('employee-documents/'),
    false,
    'the audit row does not carry the storage key',
  )
})

integrationTest('a confidential document is audited as VIEW_SENSITIVE', async () => {
  const { documentId } = await createDocument({ typeId: confidentialTypeId, isConfidential: true })

  await download.openForEmployee({ employeeId: graph.employeeId, documentId, actorUserId: graph.userId })

  const row = await one(
    sql,
    `SELECT action FROM core_audit_log WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [documentId],
  )

  assert.equal(row.action, 'VIEW_SENSITIVE')
})

integrationTest("another employee's document is not found rather than forbidden", async () => {
  const { documentId } = await createDocument({ employeeId: graph.otherEmployeeId })

  await assert.rejects(
    download.openForEmployee({ employeeId: graph.employeeId, documentId, actorUserId: graph.userId }),
    (error) => {
      assert.equal(error.statusCode, 404)
      assert.equal(error.message, 'Document not found', 'the answer does not confirm that it exists')
      return true
    },
  )
})

integrationTest('a deleted document is not found', async () => {
  const { documentId } = await createDocument()
  await sql.query(`UPDATE hr_employee_document SET deleted_at = now() WHERE id = $1`, [documentId])

  await assert.rejects(
    download.openForEmployee({ employeeId: graph.employeeId, documentId, actorUserId: graph.userId }),
    { statusCode: 404 },
  )
})

integrationTest('a deleted attachment is not found', async () => {
  const { documentId, attachmentId } = await createDocument()
  await sql.query(`UPDATE core_attachment SET deleted_at = now() WHERE id = $1`, [attachmentId])

  await assert.rejects(
    download.openForEmployee({ employeeId: graph.employeeId, documentId, actorUserId: graph.userId }),
    { statusCode: 404 },
  )
})

integrationTest('a row whose file was removed outside the application is not found, and says no path', async () => {
  const { documentId, storageKey } = await createDocument({ writeFileToDisk: false })
  assert.equal(storageKey.length > 0, true)

  await assert.rejects(
    download.openForEmployee({ employeeId: graph.employeeId, documentId, actorUserId: graph.userId }),
    (error) => {
      assert.equal(error.statusCode, 404)
      assert.equal(error.message, 'Document not found')
      assert.equal(error.message.includes(root), false, 'the answer does not leak the storage root')
      assert.equal(JSON.stringify(error).includes('employee-documents'), false)
      return true
    },
  )
})

integrationTest('a file that is a symlink out of the storage root is refused', async () => {
  const outside = await mkdtemp(path.join(tmpdir(), 'sw-outside-'))
  const secretPath = path.join(outside, 'secret.pdf')
  await writeFile(secretPath, Buffer.from('%PDF-1.7 outside\n'), { mode: 0o600 })

  const keySuffix = randomUUID()
  const storageKey = `employee-documents/2026/12/${keySuffix}.pdf`
  const linkPath = path.join(root, storageKey)
  await mkdir(path.dirname(linkPath), { recursive: true })
  await symlink(secretPath, linkPath)

  const attachment = await one(
    sql,
    `INSERT INTO core_attachment
       (id, storage_provider, storage_key, original_filename, mime_type, size_bytes, checksum_sha256, updated_at)
     VALUES ($1, 'LOCAL', $2, 'link.pdf', 'application/pdf', 17, $3, now()) RETURNING id`,
    [randomUUID(), storageKey, PDF_SHA],
  )
  const document = await one(
    sql,
    `INSERT INTO hr_employee_document
       (id, employee_id, document_type_id, attachment_id, status, updated_at)
     VALUES ($1, $2, $3, $4, 'PENDING', now()) RETURNING id`,
    [randomUUID(), graph.employeeId, documentTypeId, attachment.id],
  )

  await assert.rejects(
    download.openForEmployee({ employeeId: graph.employeeId, documentId: document.id, actorUserId: graph.userId }),
    { statusCode: 404 },
    'a symlinked file is not served, even inside a legitimate directory',
  )

  await rm(outside, { recursive: true, force: true })
})

integrationTest('a storage key that escapes the root is refused by the storage layer itself', async () => {
  await assert.rejects(storage.read('../../etc/passwd'), /Invalid storage key/)
  await assert.rejects(storage.read('employee-documents/2026/12/not-a-uuid.pdf'), /Invalid storage key/)
})

integrationTest('an administrator within scope downloads another employee document', async () => {
  const { documentId } = await createDocument({ employeeId: graph.otherEmployeeId })

  const result = await download.openForAdministrator({
    employeeId: graph.otherEmployeeId,
    documentId,
    userId: graph.userId,
  })

  assert.deepEqual(result.buffer, PDF)

  const row = await one(
    sql,
    `SELECT after_data FROM core_audit_log WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [documentId],
  )
  assert.equal(row.after_data.via, 'ADMIN', 'the audit row distinguishes an administrator read')
})

integrationTest('an administrator outside the branch scope is forbidden', async () => {
  const { documentId } = await createDocument({ employeeId: graph.otherEmployeeId })

  // A user with no role at all can read nothing, so the scope check refuses before any file is read.
  const stranger = await one(
    sql,
    `INSERT INTO auth_user (id, email, username, password_hash, account_type, is_active, updated_at)
     VALUES ($1, $2, $3, 'x', 'EMPLOYEE', true, now()) RETURNING id`,
    [randomUUID(), `stranger-${randomUUID()}@example.com`, `stranger-${randomUUID().slice(0, 8)}`],
  )

  await assert.rejects(
    download.openForAdministrator({
      employeeId: graph.otherEmployeeId,
      documentId,
      userId: stranger.id,
    }),
    { statusCode: 403 },
  )
})

integrationTest('a refused download writes no audit row', async () => {
  const { documentId } = await createDocument()
  await sql.query(`UPDATE hr_employee_document SET deleted_at = now() WHERE id = $1`, [documentId])

  await assert.rejects(
    download.openForEmployee({ employeeId: graph.employeeId, documentId, actorUserId: graph.userId }),
    { statusCode: 404 },
  )

  const rows = await count(sql, 'core_audit_log', 'WHERE entity_id = $1', [documentId])
  assert.equal(rows, 0)
})
