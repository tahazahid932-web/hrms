import { essDocumentUploadService, uploadLimit } from '../services/essDocumentUpload.service.js'
import { parseMultipart } from '../uploads/multipart.js'
import { ValidationError } from '../utils/AppError.js'
import { handle } from './handle.js'

/**
 * Employee document upload (ESS-07).
 *
 * The body has already been read as a raw buffer by `express.raw`, because the endpoint accepts
 * `multipart/form-data` and nothing else. Parsing happens here, once, and the parsed file is handed
 * to the service together with the session principal — never an employee id from the request.
 *
 * An oversized body never reaches this handler: `express.raw` refuses it with a `413`, which is the
 * honest answer to "this file is bigger than the deployment allows".
 */
export function createEssDocumentUploadController({ service = essDocumentUploadService } = {}) {
  return {
    types: handle(async (req, res) => {
      const data = await service.types()
      res.status(200).json({ success: true, data })
    }),

    upload: handle(async (req, res) => {
      if (!Buffer.isBuffer(req.body)) {
        throw new ValidationError('Validation failed', [
          { field: 'file', message: 'must be sent as multipart/form-data' },
        ])
      }

      const { fields, file } = parseMultipart(req.body, req.get('content-type'))

      const data = await service.upload({
        employee: req.selfEmployee,
        user: req.auth.user,
        fields,
        file,
        ipAddress: req.ip ?? null,
        userAgent: req.get('user-agent') ?? null,
      })

      res.status(201).json({ success: true, data })
    }),
  }
}

export const essDocumentUploadController = createEssDocumentUploadController()

export default essDocumentUploadController

/** The raw-body ceiling for the upload route: one file plus the small metadata parts. */
export const UPLOAD_BODY_LIMIT = uploadLimit() + 64 * 1024
