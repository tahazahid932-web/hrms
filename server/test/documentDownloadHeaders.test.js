import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { createDocumentDownloadController } from '../src/controllers/documentDownload.controller.js'
import { safeFilename, servableMimeType } from '../src/services/documentDownload.service.js'
import { NotFoundError } from '../src/utils/AppError.js'
import { createEssDocumentUploadRoutes } from '../src/routes/essDocumentUpload.routes.js'
import { withServer } from './support/http.js'

/**
 * The download response itself: the headers a browser acts on.
 *
 * The bytes and the access rules are proved against the real database in
 * `test/integration/documentDownload.test.js`. What is proved here is the part that does not need a
 * database: that a filename cannot break out of its header, that a stored `text/html` is not served
 * as HTML, and that the response is marked private and non-renderable.
 */

const BODY = Buffer.from('%PDF-1.7\n%%EOF\n')
const SHA = createHash('sha256').update(BODY).digest('hex')

function stubGuards() {
  return {
    requireOwnEmployee: () => (req, res, next) => {
      req.selfEmployee = { id: '11111111-1111-4111-8111-111111111111' }
      req.auth = { user: { id: '22222222-2222-4222-8222-222222222222' } }
      next()
    },
  }
}

async function withDownloadServer(download, run) {
  const controller = createDocumentDownloadController({
    service: {
      async openForEmployee() {
        return download
      },
    },
  })

  const router = createEssDocumentUploadRoutes({
    controller: {
      types: (req, res) => res.json({ success: true, data: [] }),
      upload: (req, res) => res.json({ success: true }),
    },
    downloadController: controller,
    guards: stubGuards(),
  })

  const express = (await import('express')).default
  const app = express()
  app.use('/documents', router)

  await withServer(app, (baseUrl) => run(baseUrl))
}

test('the download is an attachment, private, non-renderable and carries its checksum', async () => {
  await withDownloadServer(
    {
      buffer: BODY,
      sizeBytes: BODY.length,
      mimeType: 'application/pdf',
      filename: 'contract.pdf',
      checksumSha256: SHA,
    },
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/documents/abc/download`)

      assert.equal(response.status, 200)
      assert.equal(response.headers.get('content-type'), 'application/pdf')
      assert.equal(response.headers.get('content-length'), String(BODY.length))
      assert.match(response.headers.get('content-disposition'), /^attachment; filename="contract\.pdf"/)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
      assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; sandbox")
      assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin')
      assert.equal(response.headers.get('x-checksum-sha256'), SHA)

      const bytes = Buffer.from(await response.arrayBuffer())
      assert.deepEqual(bytes, BODY)
    },
  )
})

test('a filename full of quotes, separators and control characters cannot break the header', async () => {
  const hostile = '"evil\\"\r\nX-Injected: 1/../../\u0000not.pdf'

  assert.equal(safeFilename(hostile).includes('\r'), false)
  assert.equal(safeFilename(hostile).includes('\n'), false)
  assert.equal(safeFilename(hostile).includes('/'), false)
  assert.equal(safeFilename(hostile).includes('"'), false)

  await withDownloadServer(
    {
      buffer: BODY,
      sizeBytes: BODY.length,
      mimeType: 'application/pdf',
      filename: safeFilename(hostile),
      checksumSha256: SHA,
    },
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/documents/abc/download`)
      const disposition = response.headers.get('content-disposition')

      assert.equal(response.headers.get('x-injected'), null, 'no header was smuggled in')
      assert.equal(disposition.includes('\r'), false)
      assert.equal(disposition.includes('\n'), false)
      assert.equal(disposition.includes('/'), false)
      assert.match(disposition, /^attachment; filename="[^"]+"(; filename\*=UTF-8''[^\s]+)?$/)
    },
  )
})

test('a stored HTML type is served as an opaque file, never as text/html', () => {
  assert.equal(servableMimeType('text/html'), 'application/octet-stream')
  assert.equal(servableMimeType('text/html; charset=utf-8'), 'application/octet-stream')
  assert.equal(servableMimeType('image/svg+xml'), 'application/octet-stream')
  assert.equal(servableMimeType('application/pdf'), 'application/pdf')
  assert.equal(servableMimeType('image/png'), 'image/png')
  assert.equal(servableMimeType(null), 'application/octet-stream')
  assert.equal(servableMimeType(undefined), 'application/octet-stream')
})

test('a path is reduced to a name, and a name that is only dots falls back', () => {
  assert.equal(safeFilename('../../etc/passwd'), 'passwd')
  assert.equal(safeFilename('C:\\Users\\a\\secret.pdf'), 'secret.pdf')
  assert.equal(safeFilename('..'), 'document')
  assert.equal(safeFilename(''), 'document')
  assert.equal(safeFilename(null), 'document')
  assert.equal(safeFilename('   '), 'document')
  assert.equal(safeFilename('a'.repeat(400)).length, 120)
})

test('a missing document is a 404 with no path, no key and no storage detail in the body', async () => {
  const controller = createDocumentDownloadController({
    service: {
      async openForEmployee() {
        throw new NotFoundError('Document not found')
      },
    },
  })

  const express = (await import('express')).default
  const app = express()
  app.use('/documents', createEssDocumentUploadRoutes({
    controller: { types: (req, res) => res.json({}), upload: (req, res) => res.json({}) },
    downloadController: controller,
    guards: stubGuards(),
  }))
  const { default: errorHandler } = await import('../src/middleware/errorHandler.js')
  app.use(errorHandler)

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/documents/abc/download`)
    const text = await response.text()

    assert.equal(response.status, 404)
    assert.equal(text.includes('employee-documents'), false)
    assert.equal(text.includes('/tmp/'), false)
    assert.equal(/at\s+\w+\s+\(/.test(text), false, 'no stack trace')
  })
})
