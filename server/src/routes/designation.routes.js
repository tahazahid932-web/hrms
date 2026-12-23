import { Router } from 'express'
import { globalScope } from '../authorization/scopes.js'
import { createDesignationController } from '../controllers/designation.controller.js'
import defaultGuards from '../middleware/authorize.js'

/**
 * `/api/v1/designations` - a designation has no branch, department or location column, so it has
 * no organisational scope to narrow: every operation needs a `GLOBAL` grant.
 */
export function createDesignationRoutes({ service, guards = defaultGuards } = {}) {
  const controller = createDesignationController({ service })
  const { requirePermission } = guards
  const router = Router()

  router.get('/', requirePermission('designation.read', { scope: globalScope() }), controller.list)
  router.post('/', requirePermission('designation.create', { scope: globalScope() }), controller.create)
  router.get('/:id', requirePermission('designation.read', { scope: globalScope() }), controller.getById)
  router.patch('/:id', requirePermission('designation.update', { scope: globalScope() }), controller.update)

  return router
}

export default createDesignationRoutes()
