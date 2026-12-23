import { buildPagination } from './query.js'
import { isoDateOf } from '../utils/businessDate.js'
import { getPrismaClient } from '../utils/prisma.js'
import { parseDocumentsQuery } from '../validation/ess.validation.js'

/**
 * The employee's own document centre (ESS-05).
 *
 * A document is an `EmployeeDocument` row: which type it is, when it was issued and when it
 * expires, whether HR has verified it, and the attachment that holds the file. The employee reads
 * their own rows and nothing else — `employeeId` comes from the guard, never from the request.
 *
 * What a payload may carry is a short allowlist, and it is short on purpose:
 *
 * - **No storage details.** `storageKey`, `storageProvider`, the checksum and the attachment id stay
 *   on the server. A storage key is a capability in most providers, and a checksum of a personal
 *   document is a fingerprint of it.
 * - **No verifier identity.** `verifiedAt` says when a document was checked; `verifiedByUserId` is
 *   another person's account and is not the employee's to read.
 * - **No download.** There is no attachment read route in this repository — no storage provider is
 *   configured and no signed-URL service exists — so the payload offers no URL that would not work.
 *   A file name, its media type and its size are enough to say which document is on file.
 *
 * A soft-deleted document is not shown and a soft-deleted attachment is reported as no file, which
 * is what the columns mean: the row was withdrawn.
 */

const DOCUMENT_SELECT = Object.freeze({
  id: true,
  documentTypeId: true,
  attachmentId: true,
  documentNumber: true,
  issueDate: true,
  expiryDate: true,
  status: true,
  verifiedAt: true,
  rejectionReason: true,
  isConfidential: true,
  createdAt: true,
})

const ATTACHMENT_SELECT = Object.freeze({
  id: true,
  originalFilename: true,
  mimeType: true,
  sizeBytes: true,
  isConfidential: true,
  deletedAt: true,
})

function dateOf(value) {
  return value instanceof Date ? isoDateOf(value) : null
}

function timeOf(value) {
  return value instanceof Date ? value.toISOString() : null
}

function sizeOf(value) {
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'number' && Number.isFinite(value)) return value

  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function createEssDocumentsService({ db: injectedDb } = {}) {
  const getDb = () => injectedDb ?? getPrismaClient()

  function documentItem(document, documentType, attachment) {
    const file = attachment === undefined || attachment === null || attachment.deletedAt !== null
      ? null
      : attachment

    return {
      documentType:
        documentType === null
          ? null
          : { code: documentType.code, name: documentType.name, isMandatory: documentType.isMandatory === true },
      reference: document.documentNumber,
      issueDate: dateOf(document.issueDate),
      expiryDate: dateOf(document.expiryDate),
      status: document.status,
      verifiedAt: timeOf(document.verifiedAt),
      rejectionReason: document.rejectionReason,
      isConfidential: document.isConfidential === true,
      file:
        file === null
          ? null
          : {
              name: file.originalFilename,
              mimeType: file.mimeType,
              sizeBytes: sizeOf(file.sizeBytes),
            },
    }
  }

  return {
    /** One page of the caller's documents. Types and files are read with their own statements. */
    async list({ employee, query = {} }) {
      const db = getDb()
      const parsed = parseDocumentsQuery(query)

      const where = { employeeId: employee.id, deletedAt: null }
      if (parsed.status !== null) where.status = parsed.status

      const total = await db.employeeDocument.count({ where })
      const rows = await db.employeeDocument.findMany({
        where,
        select: DOCUMENT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: parsed.skip,
        take: parsed.take,
      })

      const typeIds = [...new Set(rows.map((row) => row.documentTypeId).filter(Boolean))]
      const attachmentIds = [...new Set(rows.map((row) => row.attachmentId).filter(Boolean))]

      const types =
        typeIds.length === 0
          ? []
          : await db.documentType.findMany({
              where: { id: { in: typeIds } },
              select: { id: true, code: true, name: true, isMandatory: true, isActive: true },
            })

      const attachments =
        attachmentIds.length === 0
          ? []
          : await db.attachment.findMany({
              where: { id: { in: attachmentIds } },
              select: ATTACHMENT_SELECT,
            })

      const typeById = new Map(types.map((type) => [type.id, type]))
      const attachmentById = new Map(attachments.map((attachment) => [attachment.id, attachment]))

      return {
        documents: rows.map((row) =>
          documentItem(
            row,
            typeById.get(row.documentTypeId) ?? null,
            attachmentById.get(row.attachmentId) ?? null,
          ),
        ),
        pagination: {
          ...buildPagination({ page: parsed.page, pageSize: parsed.pageSize }, total),
          hasNextPage: parsed.page * parsed.pageSize < total,
          hasPreviousPage: parsed.page > 1,
        },
      }
    },
  }
}

export const essDocumentsService = createEssDocumentsService()

export default essDocumentsService
