import express, { Router } from 'express'
import { createDocumentDownloadController } from '../controllers/documentDownload.controller.js'
import { createEssDocumentUploadController, UPLOAD_BODY_LIMIT } from '../controllers/essDocumentUpload.controller.js'
import defaultGuards from '../middleware/authorize.js'

/**
 * Employee document upload routes (ESS-07), mounted at `/api/v1/ess/documents`.
 *
 * `GET /types` is a literal path registered before anything that could capture it, and `POST /`
 * uses the write variant of `requireOwnEmployee()`: a terminated employment keeps its document
 * history and loses the ability to file a new one.
 *
 * The body parser is attached to this route only. A JSON parser on a multipart body would produce an
 * empty object, and a raw parser on every route would let any client stream megabytes into memory
 * before a guard had run — here the guard runs first, then the bounded buffer is read.
 */
export function createEssDocumentUploadRoutes({
  controller = createEssDocumentUploadController(),
  downloadController = createDocumentDownloadController(),
  guards = defaultGuards,
  bodyLimit = UPLOAD_BODY_LIMIT,
} = {}) {
  const { requireOwnEmployee } = guards
  const router = Router()

  const self = requireOwnEmployee()
  const selfWrite = requireOwnEmployee({ write: true })

  router.get('/types', self, controller.types)
  // A download is a read of the caller's own record, so it takes the read variant: a terminated
  // employee keeps their documents visible and loses nothing by reading them.
  router.get('/:documentId/download', self, downloadController.downloadOwn)
  router.post('/', selfWrite, express.raw({ type: 'multipart/form-data', limit: bodyLimit }), controller.upload)

  return router
}

export default createEssDocumentUploadRoutes
