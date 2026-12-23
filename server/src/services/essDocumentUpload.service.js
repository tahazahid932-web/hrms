import { createHash } from 'node:crypto'
import { createAuditService } from './audit.service.js'
import { NOTIFICATION_CODES, notificationService } from './notification.service.js'
import { localStorage } from '../storage/localStorage.service.js'
import { ACCEPTED_MIME_TYPES, baseMimeType, detectFileType } from '../uploads/fileSignature.js'
import { parseUploadFields, sanitiseFilename } from '../validation/documentUpload.validation.js'
import { ConflictError, ValidationError } from '../utils/AppError.js'
import { env } from '../config/env.js'
import { getPrismaClient } from '../utils/prisma.js'

/**
 * Secure employee document upload (ESS-07).
 *
 * ### The order of the checks is the design
 *
 * 1. the metadata is an allowlist (`documentUpload.validation.js`);
 * 2. the size is bounded before a byte reaches the database or the disk;
 * 3. the type is read from the file's **bytes**, not from the part's declared type, and a mismatch
 *    between the two is refused;
 * 4. the filename is reduced to a display name — it never reaches a path;
 * 5. the document type must exist, be active, and have its expiry requirement satisfied;
 * 6. the checksum is computed, and an identical file already on the employee's record is refused;
 * 7. only then is the file written, and only then is a row created — in one transaction, with the
 *    file removed again if the transaction fails.
 *
 * ### What the employee cannot say
 *
 * `employeeId`, `status`, `isConfidential`, `verifiedByUserId`, `verifiedAt`, `storageKey`, `mimeType`
 * and `sizeBytes` are all decided by the server. The multipart parser refuses unknown field names
 * before the service sees them, and the service never reads those keys even if it did.
 *
 * ### Downloads are deliberately absent
 *
 * There is no `GET /ess/documents/:id/download` and no signed URL. This project has no document
 * authorisation model beyond "the row is yours", and a download endpoint is where an upload
 * feature actually leaks: the type checks above stop a file being stored under a lie, but nothing
 * here would stop it being served under one. Metadata (ESS-05) is safe to show; bytes are a
 * separate decision (`docs/backend/ESS_DOCUMENT_UPLOADS.md` §6).
 */

const AUDIT_ENTITY = 'employee_document'
const AUDIT_MODULE = 'HR'

/** The employee-facing projection. Storage internals stay server-side. */
function toDocument(row, type) {
  return {
    id: row.id,
    status: row.status,
    documentNumber: row.documentNumber ?? null,
    issueDate: isoOrNull(row.issueDate),
    expiryDate: isoOrNull(row.expiryDate),
    createdAt: isoOrNull(row.createdAt),
    documentType:
      type === null || type === undefined
        ? null
        : {
            code: type.code,
            name: type.name,
            requiresExpiry: type.requiresExpiry,
            isMandatory: type.isMandatory,
          },
    file: {
      originalFilename: row.attachment?.originalFilename ?? null,
      mimeType: row.attachment?.mimeType ?? null,
      sizeBytes: row.attachment?.sizeBytes === undefined || row.attachment?.sizeBytes === null
        ? null
        : Number(row.attachment.sizeBytes),
    },
  }
}

function isoOrNull(value) {
  if (value === null || value === undefined) return null
  return value instanceof Date ? value.toISOString() : value
}

/** The largest file this deployment accepts, in bytes. */
export function uploadLimit(maxBytes) {
  return maxBytes ?? env.uploads.maxBytes
}

export function createEssDocumentUploadService({
  getDb = getPrismaClient,
  storage = localStorage,
  auditService = createAuditService(),
  notifications = notificationService,
  maxBytes = env.uploads.maxBytes,
  now = () => new Date(),
} = {}) {
  /** The catalogue a screen needs to offer the right type and the right fields. */
  async function types() {
    const db = getDb()

    const rows = await db.documentType.findMany({
      where: { isActive: true },
      select: {
        id: true,
        code: true,
        name: true,
        requiresExpiry: true,
        isMandatory: true,
        isConfidential: true,
      },
      orderBy: [{ name: 'asc' }],
    })

    return {
      types: rows.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        requiresExpiry: row.requiresExpiry,
        isMandatory: row.isMandatory,
        accepts: ACCEPTED_MIME_TYPES,
      })),
      limits: { maxBytes, acceptedMimeTypes: ACCEPTED_MIME_TYPES },
    }
  }

  async function loadLiveDocumentType(db, documentTypeId) {
    const type = await db.documentType.findFirst({
      where: { id: documentTypeId, isActive: true },
      select: {
        id: true,
        code: true,
        name: true,
        requiresExpiry: true,
        isMandatory: true,
        isConfidential: true,
      },
    })

    if (type === null || type === undefined) {
      throw new ValidationError('Validation failed', [
        { field: 'documentTypeId', message: 'is not an active document type' },
      ])
    }

    return type
  }

  /**
   * Refuse a byte-for-byte duplicate on the same employee's record.
   *
   * Not a content-addressed store: two different employees may hold the same scan of a shared
   * certificate, and a re-upload after a rejection is legitimate. What is refused is the same
   * employee filing the same bytes twice while the first row is still live, which is the accidental
   * double-submit this endpoint sees in practice.
   */
  async function assertNotDuplicate(db, { employeeId, checksumSha256 }) {
    // Every attachment with these bytes, not just the first: the same scan may already be on file
    // for another employee, and a single `findFirst` would then miss this employee's own copy.
    const attachments = await db.attachment.findMany({
      where: { checksumSha256 },
      select: { id: true },
    })

    if (attachments.length === 0) return

    const document = await db.employeeDocument.findFirst({
      // A soft-deleted document is not a copy on file: re-uploading after HR removed one is
      // legitimate, and refusing it would leave the employee with no way to file the document.
      where: { employeeId, attachmentId: { in: attachments.map((row) => row.id) }, deletedAt: null },
      select: { id: true },
    })

    if (document !== null && document !== undefined) {
      throw new ConflictError('This file is already on your record', { documentId: document.id })
    }
  }

  /**
   * Upload one document for the caller's own employee record.
   *
   * @param {object} input
   * @param {{ id: string }} input.employee the employee `requireOwnEmployee` resolved
   * @param {{ id: string }} input.user the session principal
   * @param {Record<string, string>} input.fields the non-file parts
   * @param {{ filename: string, contentType: string, data: Buffer }|null} input.file the file part
   */
  async function upload({ employee, user, fields, file, ipAddress = null, userAgent = null }) {
    const values = parseUploadFields(fields ?? {})

    if (file === null || file === undefined) {
      throw new ValidationError('Validation failed', [{ field: 'file', message: 'is required' }])
    }

    const data = file.data

    if (!Buffer.isBuffer(data) || data.length === 0) {
      throw new ValidationError('Validation failed', [{ field: 'file', message: 'is empty' }])
    }

    if (data.length > maxBytes) {
      throw new ValidationError('Validation failed', [
        { field: 'file', message: `must be at most ${maxBytes} bytes` },
      ])
    }

    const detected = detectFileType(data)

    if (detected === null) {
      throw new ValidationError('Validation failed', [
        { field: 'file', message: `must be one of: ${ACCEPTED_MIME_TYPES.join(', ')}` },
      ])
    }

    const declared = baseMimeType(file.contentType)
    if (declared !== '' && declared !== 'application/octet-stream' && declared !== detected.mimeType) {
      throw new ValidationError('Validation failed', [
        { field: 'file', message: 'declared type does not match the file contents' },
      ])
    }

    const originalFilename = sanitiseFilename(file.filename)
    if (originalFilename === null) {
      throw new ValidationError('Validation failed', [{ field: 'file', message: 'must have a usable filename' }])
    }

    const db = getDb()
    const type = await loadLiveDocumentType(db, values.documentTypeId)

    if (type.requiresExpiry && values.expiryDate === null) {
      throw new ValidationError('Validation failed', [
        { field: 'expiryDate', message: `is required for ${type.name}` },
      ])
    }

    const checksumSha256 = createHash('sha256').update(data).digest('hex')
    await assertNotDuplicate(db, { employeeId: employee.id, checksumSha256 })

    const stored = await storage.save({ buffer: data, extension: detected.extension, clock: now() })

    try {
      return await db.$transaction(async (tx) => {
        const attachment = await tx.attachment.create({
          data: {
            storageProvider: 'LOCAL',
            storageKey: stored.storageKey,
            originalFilename,
            mimeType: detected.mimeType,
            sizeBytes: BigInt(data.length),
            checksumSha256,
            uploadedByUserId: user?.id ?? null,
            isConfidential: type.isConfidential === true,
          },
          select: {
            id: true,
            storageKey: true,
            originalFilename: true,
            mimeType: true,
            sizeBytes: true,
            checksumSha256: true,
          },
        })

        const document = await tx.employeeDocument.create({
          data: {
            employeeId: employee.id,
            documentTypeId: type.id,
            attachmentId: attachment.id,
            documentNumber: values.documentNumber,
            issueDate: values.issueDate,
            expiryDate: values.expiryDate,
            // A self-service upload is never verified: verification is HR's decision, and an
            // employee who could set it would be approving their own document.
            status: 'PENDING',
          },
          select: {
            id: true,
            status: true,
            documentNumber: true,
            issueDate: true,
            expiryDate: true,
            createdAt: true,
          },
        })

        await auditService.record(
          {
            actorType: 'USER',
            actorUserId: user?.id ?? null,
            action: 'CREATE',
            module: AUDIT_MODULE,
            entityType: AUDIT_ENTITY,
            entityId: document.id,
            afterData: {
              documentTypeCode: type.code,
              status: document.status,
              originalFilename,
              mimeType: detected.mimeType,
              sizeBytes: data.length,
              checksumSha256,
            },
            changedFields: ['documentTypeId', 'attachmentId', 'status'],
            reason: 'Employee uploaded a document',
            ipAddress,
            userAgent,
          },
          { db: tx },
        )

        if (typeof user?.id === 'string') {
          await notifications.safeRecord(tx, {
            recipientUserId: user.id,
            code: NOTIFICATION_CODES.DOCUMENT_UPLOADED,
            title: 'Document uploaded',
            body: `${originalFilename} was uploaded and is awaiting review.`,
            entityId: document.id,
            target: '/employee/documents',
          })
        }

        return toDocument({ ...document, attachment }, type)
      })
    } catch (error) {
      // The row is the record; the file is only its payload. A failed transaction must not leave an
      // orphan behind, so the write is undone before the error reaches the client.
      await storage.remove(stored.storageKey)
      throw error
    }
  }

  return { types, upload }
}

export const essDocumentUploadService = createEssDocumentUploadService()

export default essDocumentUploadService
