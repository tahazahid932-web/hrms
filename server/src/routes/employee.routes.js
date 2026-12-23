import { Router } from 'express'
import { createDocumentDownloadController } from '../controllers/documentDownload.controller.js'
import { createEmployeeController } from '../controllers/employee.controller.js'
import defaultGuards, { PERMISSION_ONLY } from '../middleware/authorize.js'

/**
 * `/api/v1/employees` - directory, profile, create and profile update.
 *
 * The scope of an employee is a property of the row (its branch and department), not of the URL,
 * so the route guard checks the permission and the service resolves the scope from the record it
 * loads. Every read is filtered by that scope, and every record is re-checked before it is
 * returned. No delete route exists: A5 implements neither hard deletion nor a new deletion
 * workflow.
 */
export function createEmployeeRoutes({
  service,
  guards = defaultGuards,
  downloadController = createDocumentDownloadController(),
} = {}) {
  const controller = createEmployeeController({ service })
  const { requirePermission } = guards
  const router = Router()

  router.get('/', requirePermission('employee.read', { scope: PERMISSION_ONLY }), controller.list)
  router.post('/', requirePermission('employee.create', { scope: PERMISSION_ONLY }), controller.create)
  router.get('/:id', requirePermission('employee.read', { scope: PERMISSION_ONLY }), controller.getById)
  router.patch('/:id', requirePermission('employee.update', { scope: PERMISSION_ONLY }), controller.update)
  // Reading a document is an employee read with a file attached: same permission, and the service
  // re-checks the branch/department scope against the employee the document belongs to (Phase 4).
  router.get(
    '/:id/documents/:documentId/download',
    requirePermission('employee.read', { scope: PERMISSION_ONLY }),
    downloadController.downloadForEmployee,
  )

  return router
}

export default createEmployeeRoutes()
