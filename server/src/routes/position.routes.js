import { Router } from 'express'
import { globalScope } from '../authorization/scopes.js'
import { createPositionController } from '../controllers/position.controller.js'
import defaultGuards from '../middleware/authorize.js'

/**
 * `/api/v1/positions` - a position belongs to a department, but a position id is not a scope id
 * and resolving it would need a lookup this milestone does not add to the route layer. Every
 * operation therefore needs a `GLOBAL` grant until position-scoped resolution exists.
 */
export function createPositionRoutes({ service, guards = defaultGuards } = {}) {
  const controller = createPositionController({ service })
  const { requirePermission } = guards
  const router = Router()

  router.get('/', requirePermission('position.read', { scope: globalScope() }), controller.list)
  router.post('/', requirePermission('position.create', { scope: globalScope() }), controller.create)
  router.get('/:id/reports-to', requirePermission('position.read', { scope: globalScope() }), controller.getReportsTo)
  router.get('/:id/reports', requirePermission('position.read', { scope: globalScope() }), controller.listReports)
  router.get('/:id', requirePermission('position.read', { scope: globalScope() }), controller.getById)
  router.patch('/:id', requirePermission('position.update', { scope: globalScope() }), controller.update)

  return router
}

export default createPositionRoutes()
