/**
 * File signature detection for employee document uploads (ESS-07).
 *
 * The declared `Content-Type` of a part is written by the client and is therefore a claim, not a
 * fact. This module reads the first bytes of the file and decides what it *is*; the upload service
 * refuses a file whose declared type disagrees with its bytes, which is what stops an HTML page or
 * a script from being stored as `application/pdf` and later served as one.
 *
 * Only the types an HR document centre genuinely needs are recognised. An unrecognised file is
 * refused rather than stored as `application/octet-stream`: an accept-anything upload endpoint is a
 * file-sharing service, and this is not one.
 */

const SIGNATURES = Object.freeze([
  {
    mimeType: 'application/pdf',
    extension: 'pdf',
    matches: (buffer) => buffer.length >= 5 && buffer.subarray(0, 5).toString('latin1') === '%PDF-',
  },
  {
    mimeType: 'image/png',
    extension: 'png',
    matches: (buffer) =>
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a,
  },
  {
    mimeType: 'image/jpeg',
    extension: 'jpg',
    matches: (buffer) => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
  },
  {
    mimeType: 'image/webp',
    extension: 'webp',
    matches: (buffer) =>
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('latin1') === 'RIFF' &&
      buffer.subarray(8, 12).toString('latin1') === 'WEBP',
  },
])

/** The MIME types this endpoint accepts, in the order a screen should offer them. */
export const ACCEPTED_MIME_TYPES = Object.freeze(SIGNATURES.map((signature) => signature.mimeType))

/**
 * Identify a file from its leading bytes.
 *
 * @param {Buffer} buffer
 * @returns {{ mimeType: string, extension: string } | null} `null` when the type is not accepted
 */
export function detectFileType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null

  const signature = SIGNATURES.find((candidate) => candidate.matches(buffer))
  if (signature === undefined) return null

  return { mimeType: signature.mimeType, extension: signature.extension }
}

/**
 * The bare MIME type of a header value.
 *
 * Parameters (`; charset=...`) are ignored: a client that sends `application/pdf; charset=binary`
 * is making the same claim as one that sends `application/pdf`.
 */
export function baseMimeType(value) {
  if (typeof value !== 'string') return ''
  return value.split(';')[0].trim().toLowerCase()
}
