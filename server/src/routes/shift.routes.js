import { Router } from 'express'
import { createShiftController } from '../controllers/shift.controller.js'
import defaultGuards, { PERMISSION_ONLY } from '../middleware/authorize.js'

/**
 * `/api/v1/shifts` (A7.6).
 *
 * Shifts are configuration, not employee data, so the guards are permission-only: `shift.read` to
 * read, `shift.create` and `shift.update` to write. No scope applies to a row that belongs to no
 * branch or employee.
 */
export function createShiftRoutes({ service, guards = defaultGuards } = {}) {
  const controller = createShiftController({ service })
  const { requirePermission } = guards
  const router = Router()

  router.get('/', requirePermission('shift.read', { scope: PERMISSION_ONLY }), controller.list)
  router.get('/:id', requirePermission('shift.read', { scope: PERMISSION_ONLY }), controller.getById)
  router.post('/', requirePermission('shift.create', { scope: PERMISSION_ONLY }), controller.create)
  router.patch('/:id', requirePermission('shift.update', { scope: PERMISSION_ONLY }), controller.update)

  return router
}

export default createShiftRoutes()
