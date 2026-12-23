import { ValidationError } from '../utils/AppError.js'
import { isPlainObject } from './common.js'

/**
 * Validation for employee document uploads (ESS-07).
 *
 * Two things are validated here, and both are about *shape*: the metadata a part carries, and the
 * filename it claims. The bytes are the upload service's problem (`uploads/fileSignature.js`), and
 * the parts themselves are `uploads/multipart.js`.
 *
 * The metadata rules are an allowlist. A multipart body can carry any field name a client likes, and
 * a form that forwards what it is given would let `employeeId`, `status: 'VERIFIED'` or
 * `isConfidential` reach the record. Nothing but the three fields below is accepted, and the server
 * decides the rest.
 */

/** What an employee may say about the document they are uploading. */
export const UPLOAD_FIELD_NAMES = Object.freeze(['documentTypeId', 'documentNumber', 'issueDate', 'expiryDate'])

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * Keep the name the employee recognises, without keeping a path.
 *
 * The stored `originalFilename` is displayed back to the employee and to HR, so it must not be able
 * to look like a directory, a control sequence or an over-long column value. The stored *key* never
 * contains this name at all (`storage/localStorage.service.js`), so this is about display and about
 * the 255-character column.
 */
export function sanitiseFilename(value) {
  if (typeof value !== 'string') return null

  const base = value.split(/[\\/]/).pop() ?? ''
  const cleaned = base
    // C0 controls and DEL: a filename the screen cannot render is not a filename.
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()

  if (cleaned === '' || cleaned === '.' || cleaned === '..') return null

  // Truncate on the column, keeping the extension so the client can still show the right icon.
  if (cleaned.length <= 255) return cleaned

  const dot = cleaned.lastIndexOf('.')
  if (dot <= 0 || cleaned.length - dot > 16) return cleaned.slice(0, 255)

  const extension = cleaned.slice(dot)
  return `${cleaned.slice(0, 255 - extension.length)}${extension}`
}

function parseDate(value, field, errors, { required = false } = {}) {
  if (value === undefined || value === null || String(value).trim() === '') {
    if (required) errors.push({ field, message: 'is required' })
    return null
  }

  const raw = String(value).trim()
  const match = DATE_PATTERN.exec(raw)

  if (match === null) {
    errors.push({ field, message: 'must be a date in YYYY-MM-DD format' })
    return null
  }

  const [, year, month, day] = match.map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))

  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    errors.push({ field, message: 'is not a valid calendar date' })
    return null
  }

  return parsed
}

/**
 * Validate the text fields of an upload body.
 *
 * @param {Record<string, string>} fields the non-file parts, as strings
 * @returns {{ documentTypeId: string, documentNumber: string|null, issueDate: Date|null, expiryDate: Date|null }}
 * @throws {ValidationError} with one detail per problem
 */
export function parseUploadFields(fields) {
  if (!isPlainObject(fields)) {
    throw new ValidationError('Validation failed', [{ field: 'file', message: 'is required' }])
  }

  const errors = []

  for (const key of Object.keys(fields)) {
    if (!UPLOAD_FIELD_NAMES.includes(key)) {
      errors.push({ field: key, message: 'is not a writable field' })
    }
  }

  const documentTypeId = typeof fields.documentTypeId === 'string' ? fields.documentTypeId.trim() : ''
  if (documentTypeId === '') {
    errors.push({ field: 'documentTypeId', message: 'is required' })
  } else if (!UUID_PATTERN.test(documentTypeId)) {
    errors.push({ field: 'documentTypeId', message: 'must be a UUID' })
  }

  let documentNumber = null
  if (fields.documentNumber !== undefined) {
    const raw = String(fields.documentNumber).trim()
    if (raw.length > 64) errors.push({ field: 'documentNumber', message: 'must be at most 64 characters' })
    else if (/[\u0000-\u001f\u007f]/.test(raw)) {
      errors.push({ field: 'documentNumber', message: 'must not contain control characters' })
    } else documentNumber = raw === '' ? null : raw
  }

  const issueDate = parseDate(fields.issueDate, 'issueDate', errors)
  const expiryDate = parseDate(fields.expiryDate, 'expiryDate', errors)

  if (issueDate !== null && expiryDate !== null && expiryDate <= issueDate) {
    errors.push({ field: 'expiryDate', message: 'must be after the issue date' })
  }

  if (errors.length > 0) throw new ValidationError('Validation failed', errors)

  return { documentTypeId, documentNumber, issueDate, expiryDate }
}
