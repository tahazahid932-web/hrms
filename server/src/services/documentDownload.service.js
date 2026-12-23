import { canAccessEmployee } from '../authorization/employeeScope.js'
import { getPrismaClient } from '../utils/prisma.js'
import { localStorage } from '../storage/localStorage.service.js'
import { ACCEPTED_MIME_TYPES } from '../uploads/fileSignature.js'
import { ForbiddenError, NotFoundError } from '../utils/AppError.js'
import { parseIdParam } from '../validation/common.js'
import { createAuditService } from './audit.service.js'
import { authorizationService } from './authorization.service.js'

/**
 * Private document download (Phase 4).
 *
 * ### What a download may say, and what it must never say
 *
 * A document that does not exist, a document belonging to somebody else, a document whose row points
 * at a missing attachment, and a row whose file is gone all answer the *same* `404`. Distinguishing
 * them would turn the endpoint into an oracle: "403" would confirm that a document id exists and
 * belongs to someone, and a different message for "row exists, file missing" would confirm the row.
 *
 * Nothing here returns a storage key, an absolute path, or a directory name. The storage layer
 * throws `ENOENT` with a path in it; this service catches it and replaces it with a plain sentence,
 * because an error message that leaks `/srv/uploads/...` is a path disclosure even in a `500`.
 *
 * ### Confidential documents
 *
 * The employee may download their own document, including one flagged confidential: it is their
 * record, and refusing it would break the self-service purpose. The flag changes what is *audited*
 * (`VIEW_SENSITIVE` instead of `EXPORT`), so an auditor can see who opened a sensitive file. An
 * administrator downloading a confidential document is held to the same permission and branch scope
 * as any other employee read of that record.
 *
 * ### Audit
 *
 * Every successful read writes one row, in the same request, before the bytes are returned: a
 * download that cannot be audited is not served. The row records the document, the type and the
 * size — never the filename the user chose (it can contain personal data) and never the key.
 */

export const DOCUMENT_AUDIT_MODULE = 'HR'
export const DOCUMENT_AUDIT_ENTITY = 'employee_document'

/** Types this endpoint will serve as themselves; anything else becomes a binary attachment. */
const SERVABLE_MIME_TYPES = new Set([
  ...ACCEPTED_MIME_TYPES,
  'application/octet-stream',
])

const DOCUMENT_SELECT = {
  id: true,
  employeeId: true,
  status: true,
  isConfidential: true,
  deletedAt: true,
  attachmentId: true,
  documentTypeId: true,
  createdAt: true,
}

const ATTACHMENT_SELECT = {
  id: true,
  storageKey: true,
  originalFilename: true,
  mimeType: true,
  sizeBytes: true,
  checksumSha256: true,
  isConfidential: true,
  deletedAt: true,
}

/** A stored type that is not on the allowlist is served as an opaque file, never as HTML. */
export function servableMimeType(mimeType) {
  if (typeof mimeType !== 'string') return 'application/octet-stream'
  const base = mimeType.split(';')[0].trim().toLowerCase()
  return SERVABLE_MIME_TYPES.has(base) ? base : 'application/octet-stream'
}

/**
 * A filename safe for a `Content-Disposition` header.
 *
 * Anything that could end the header (CR, LF), break the quoted string (quote, backslash) or name a
 * directory (slash, backslash, control characters) is replaced. The result is what the browser saves
 * as, so it must be a name and nothing else.
 */
export function safeFilename(value, fallback = 'document') {
  const base = typeof value === 'string' ? value.split(/[\\/]/).pop() : ''
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)

  return cleaned === '' || cleaned === '.' || cleaned === '..' ? fallback : cleaned
}

export function createDocumentDownloadService({
  db: injectedDb,
  storage = localStorage,
  auditService = createAuditService(),
  authorization = authorizationService,
} = {}) {
  const getDb = () => injectedDb ?? getPrismaClient()

  async function load({ employeeId, documentId }) {
    // Neither identifier is trusted: both reach a UUID column, and an unvalidated one makes the
    // driver raise, turning a caller mistake into a 500 that names an internal error class.
    parseIdParam(employeeId, 'employeeId')
    parseIdParam(documentId, 'documentId')
    const db = getDb()

    const document = await db.employeeDocument.findFirst({
      where: { id: documentId, employeeId, deletedAt: null },
      select: DOCUMENT_SELECT,
    })

    if (document === null || document === undefined) throw new NotFoundError('Document not found')

    const attachment =
      document.attachmentId === null || document.attachmentId === undefined
        ? null
        : await db.attachment.findFirst({
            where: { id: document.attachmentId, deletedAt: null },
            select: ATTACHMENT_SELECT,
          })

    if (attachment === null || typeof attachment.storageKey !== 'string' || attachment.storageKey === '') {
      throw new NotFoundError('Document not found')
    }

    return { document, attachment }
  }

  async function readBytes(attachment) {
    try {
      const stored = await storage.read(attachment.storageKey)

      return {
        buffer: stored.buffer,
        sizeBytes: Number(stored.sizeBytes),
      }
    } catch (error) {
      // The row exists but the bytes do not, or the key is not one this provider can serve. Both are
      // the caller's `404`, and neither may carry the path the storage layer had in mind.
      throw new NotFoundError('Document not found')
    }
  }

  function toDownload({ document, attachment, stored }) {
    return {
      buffer: stored.buffer,
      sizeBytes: stored.sizeBytes,
      mimeType: servableMimeType(attachment.mimeType),
      filename: safeFilename(attachment.originalFilename, `document-${document.id}`),
      checksumSha256: attachment.checksumSha256 ?? null,
      documentStatus: document.status,
      isConfidential: document.isConfidential === true || attachment.isConfidential === true,
    }
  }

  async function record(event, { db } = {}) {
    await auditService.record(
      {
        actorType: 'USER',
        actorUserId: event.actorUserId ?? null,
        action: event.isConfidential === true ? 'VIEW_SENSITIVE' : 'EXPORT',
        module: DOCUMENT_AUDIT_MODULE,
        entityType: DOCUMENT_AUDIT_ENTITY,
        entityId: event.documentId,
        afterData: {
          mimeType: event.mimeType,
          sizeBytes: event.sizeBytes,
          documentStatus: event.documentStatus,
          via: event.via,
        },
        changedFields: [],
        reason: event.reason,
        ipAddress: event.ipAddress ?? null,
        userAgent: event.userAgent ?? null,
      },
      { db },
    )
  }

  return {
    /** The caller's own document. Ownership is part of the query, not a comparison afterwards. */
    async openForEmployee({ employeeId, documentId, actorUserId, ipAddress = null, userAgent = null }) {
      const { document, attachment } = await load({ employeeId, documentId })
      const stored = await readBytes(attachment)
      const download = toDownload({ document, attachment, stored })

      await record(
        {
          actorUserId: actorUserId ?? null,
          documentId: document.id,
          isConfidential: download.isConfidential,
          mimeType: download.mimeType,
          sizeBytes: download.sizeBytes,
          documentStatus: document.status,
          via: 'ESS',
          reason: 'Employee downloaded their own document',
          ipAddress,
          userAgent,
        },
        { db: getDb() },
      )

      return download
    },

    /**
     * An administrator reading somebody else's document. The permission is checked by the route; the
     * *scope* is checked here, against the employee row the document belongs to, because scope is a
     * property of the record and not of the URL.
     */
    async openForAdministrator({
      employeeId,
      documentId,
      userId,
      ipAddress = null,
      userAgent = null,
    }) {
      parseIdParam(employeeId, 'employeeId')
      const db = getDb()

      const employee = await db.employee.findFirst({
        where: { id: employeeId, deletedAt: null },
        select: { id: true, branchId: true, departmentId: true, employmentStatusId: true },
      })

      if (employee === null || employee === undefined) throw new NotFoundError('Document not found')

      const allowed = await canAccessEmployee(authorization, {
        userId,
        permission: 'employee.read',
        employee,
        db,
      })

      if (allowed !== true) throw new ForbiddenError()

      const { document, attachment } = await load({ employeeId, documentId })
      const stored = await readBytes(attachment)
      const download = toDownload({ document, attachment, stored })

      await record(
        {
          actorUserId: userId ?? null,
          documentId: document.id,
          isConfidential: download.isConfidential,
          mimeType: download.mimeType,
          sizeBytes: download.sizeBytes,
          documentStatus: document.status,
          via: 'ADMIN',
          reason: 'Administrator downloaded a document',
          ipAddress,
          userAgent,
        },
        { db },
      )

      return download
    },
  }
}

export const documentDownloadService = createDocumentDownloadService()

export default documentDownloadService
