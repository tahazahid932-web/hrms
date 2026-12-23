import { documentDownloadService } from '../services/documentDownload.service.js'
import { handle } from './handle.js'

/**
 * Private document download (Phase 4).
 *
 * The handler writes the bytes itself rather than `res.sendFile`: a path never reaches Express, so no
 * `root` option, no `dotfiles` option and no path-resolution behaviour can be wrong here. Everything
 * the browser is told is set explicitly, and the defaults a static server would add (`Cache-Control:
 * public`, a directory listing, an etag over the path) are never in play.
 *
 * Response headers, and why each one is here:
 *
 * - `Content-Type` comes from a short allowlist in the service. A stored `text/html` is served as
 *   `application/octet-stream`, so a document cannot become script in this origin.
 * - `Content-Disposition: attachment` means the browser saves rather than renders, even for a type
 *   that slipped the allowlist.
 * - `Cache-Control: private, no-store` keeps a private file out of shared caches and out of the disk
 *   cache of a shared machine.
 * - `X-Content-Type-Options: nosniff` stops a browser from re-interpreting the body.
 * - `Content-Security-Policy: default-src 'none'; sandbox` makes the response inert if it is ever
 *   opened directly rather than saved.
 */
export function createDocumentDownloadController({ service = documentDownloadService } = {}) {
  function sendDocument(res, download) {
    res.setHeader('Content-Type', download.mimeType)
    res.setHeader('Content-Length', String(download.sizeBytes))
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${download.filename}"; filename*=UTF-8''${encodeURIComponent(download.filename)}`,
    )
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Pragma', 'no-cache')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    if (typeof download.checksumSha256 === 'string' && download.checksumSha256 !== '') {
      res.setHeader('X-Checksum-Sha256', download.checksumSha256)
    }

    res.status(200).end(download.buffer)
  }

  return {
    /** `GET /ess/documents/:documentId/download` — the caller's own document. */
    downloadOwn: handle(async (req, res) => {
      const download = await service.openForEmployee({
        employeeId: req.selfEmployee.id,
        documentId: req.params.documentId,
        actorUserId: req.auth.user.id,
        ipAddress: req.ip ?? null,
        userAgent: req.get('user-agent') ?? null,
      })

      sendDocument(res, download)
    }),

    /** `GET /employees/:id/documents/:documentId/download` — an administrator, within scope. */
    downloadForEmployee: handle(async (req, res) => {
      const download = await service.openForAdministrator({
        employeeId: req.params.id,
        documentId: req.params.documentId,
        userId: req.auth.user.id,
        ipAddress: req.ip ?? null,
        userAgent: req.get('user-agent') ?? null,
      })

      sendDocument(res, download)
    }),

    sendDocument,
  }
}

export const documentDownloadController = createDocumentDownloadController()

export default documentDownloadController
