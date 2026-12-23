import { ValidationError } from '../utils/AppError.js'

/**
 * A minimal `multipart/form-data` reader for the document upload endpoint (ESS-07).
 *
 * ### Why a parser lives here at all
 *
 * The project has no multipart dependency and this milestone adds none. What an upload needs is
 * narrow — one file part and a handful of small text fields — so the endpoint accepts a raw body
 * (`express.raw`) and this module splits it. The alternative, a general-purpose uploader, would also
 * accept what this service must refuse (nested parts, many files, `Content-Transfer-Encoding`), and
 * every one of those is a decision nobody has made.
 *
 * ### What it refuses
 *
 * - anything that is not `multipart/form-data` with a boundary;
 * - more parts than the limit, or a part larger than the limit (both counted before the body is
 *   handed to the service, so a huge part is a `413`-shaped validation failure rather than memory
 *   pressure);
 * - a part without a `name`;
 * - a `filename` on more than one part (one file per submission);
 * - a nested `multipart/mixed` part: RFC 7578 deprecates it and no client here sends it.
 *
 * The parser does **not** decide anything about the file's type. That is `fileSignature.js`, which
 * reads the bytes rather than the headers.
 */

/** Kept small on purpose: the metadata an upload carries is a type, a number and a date. */
export const MULTIPART_LIMITS = Object.freeze({
  maxParts: 8,
  maxFieldBytes: 1024,
})

function parseBoundary(contentType) {
  if (typeof contentType !== 'string') return null

  const [type, ...parameters] = contentType.split(';')
  if (type.trim().toLowerCase() !== 'multipart/form-data') return null

  for (const parameter of parameters) {
    const [rawName, rawValue] = parameter.split('=')
    if (rawName === undefined || rawValue === undefined) continue
    if (rawName.trim().toLowerCase() !== 'boundary') continue

    const value = rawValue.trim().replace(/^"(.*)"$/, '$1')
    return value === '' ? null : value
  }

  return null
}

/** Read `key="value"` pairs out of a `Content-Disposition` header value. */
function parseDisposition(value) {
  const result = { name: null, filename: null }

  for (const segment of value.split(';').slice(1)) {
    const index = segment.indexOf('=')
    if (index === -1) continue

    const key = segment.slice(0, index).trim().toLowerCase()
    const raw = segment.slice(index + 1).trim()
    const unquoted = raw.replace(/^"(.*)"$/, '$1')

    if (key === 'name') result.name = unquoted
    if (key === 'filename') result.filename = unquoted
  }

  return result
}

function splitHeaders(rawHeaders) {
  const headers = {}

  for (const line of rawHeaders.toString('latin1').split('\r\n')) {
    const index = line.indexOf(':')
    if (index === -1) continue

    headers[line.slice(0, index).trim().toLowerCase()] = line.slice(index + 1).trim()
  }

  return headers
}

/**
 * Split a `multipart/form-data` body.
 *
 * @param {Buffer} body the raw request body
 * @param {string} contentType the request's `Content-Type` header
 * @returns {{ fields: Record<string, string>, file: { filename: string, contentType: string, data: Buffer } | null }}
 * @throws {ValidationError} when the body is not a well-formed, within-limits multipart payload
 */
export function parseMultipart(body, contentType) {
  const boundary = parseBoundary(contentType)

  if (boundary === null) {
    throw new ValidationError('Validation failed', [
      { field: 'file', message: 'must be sent as multipart/form-data with a boundary' },
    ])
  }

  if (!Buffer.isBuffer(body) || body.length === 0) {
    throw new ValidationError('Validation failed', [{ field: 'file', message: 'is required' }])
  }

  const delimiter = Buffer.from(`--${boundary}`, 'latin1')
  const fields = {}
  let file = null
  let partCount = 0

  let cursor = body.indexOf(delimiter)
  if (cursor === -1) {
    throw new ValidationError('Validation failed', [
      { field: 'file', message: 'does not contain the declared multipart boundary' },
    ])
  }

  while (cursor !== -1) {
    let start = cursor + delimiter.length

    // `--` after the delimiter closes the body.
    if (body[start] === 0x2d && body[start + 1] === 0x2d) break

    // A part's headers begin after CRLF and the body ends at the next delimiter.
    if (body[start] === 0x0d && body[start + 1] === 0x0a) start += 2
    else start += 1

    const next = body.indexOf(delimiter, start)
    if (next === -1) {
      throw new ValidationError('Validation failed', [
        { field: 'file', message: 'is truncated: the closing boundary is missing' },
      ])
    }

    // The CRLF before the delimiter belongs to the delimiter, not to the part.
    const end = next - 2 > start ? next - 2 : start
    const part = body.subarray(start, end)

    partCount += 1
    if (partCount > MULTIPART_LIMITS.maxParts) {
      throw new ValidationError('Validation failed', [
        { field: 'file', message: `must contain at most ${MULTIPART_LIMITS.maxParts} parts` },
      ])
    }

    const headerEnd = part.indexOf('\r\n\r\n')
    if (headerEnd === -1) {
      throw new ValidationError('Validation failed', [
        { field: 'file', message: 'has a part without headers' },
      ])
    }

    const headers = splitHeaders(part.subarray(0, headerEnd))
    const disposition = parseDisposition(headers['content-disposition'] ?? '')

    if (disposition.name === null || disposition.name === '') {
      throw new ValidationError('Validation failed', [
        { field: 'file', message: 'has a part without a name' },
      ])
    }

    if ((headers['content-type'] ?? '').toLowerCase().startsWith('multipart/')) {
      throw new ValidationError('Validation failed', [
        { field: 'file', message: 'must not contain nested multipart parts' },
      ])
    }

    const data = part.subarray(headerEnd + 4)

    if (disposition.filename !== null) {
      if (file !== null) {
        throw new ValidationError('Validation failed', [
          { field: 'file', message: 'must contain exactly one file' },
        ])
      }

      file = {
        filename: disposition.filename,
        contentType: headers['content-type'] ?? '',
        data: Buffer.from(data),
      }
    } else {
      if (data.length > MULTIPART_LIMITS.maxFieldBytes) {
        throw new ValidationError('Validation failed', [
          { field: disposition.name, message: `must be at most ${MULTIPART_LIMITS.maxFieldBytes} bytes` },
        ])
      }

      fields[disposition.name] = data.toString('utf8')
    }

    cursor = next
  }

  return { fields, file }
}
