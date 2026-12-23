import { Router } from 'express'
import { globalScope } from '../authorization/scopes.js'
import { createOrganisationController } from '../controllers/organisation.controller.js'
import defaultGuards from '../middleware/authorize.js'

/**
 * `/api/v1/organisation` - the single organisation record.
 *
 * The organisation is the root of every scope, so every operation needs a `GLOBAL` grant.
 */
export function createOrganisationRoutes({ service, guards = defaultGuards } = {}) {
  const controller = createOrganisationController({ service })
  const { requirePermission } = guards
  const router = Router()

  router.get('/', requirePermission('organisation.read', { scope: globalScope() }), controller.getActive)
  router.post('/', requirePermission('organisation.create', { scope: globalScope() }), controller.create)
  router.get('/:id', requirePermission('organisation.read', { scope: globalScope() }), controller.getById)
  router.patch('/:id', requirePermission('organisation.update', { scope: globalScope() }), controller.update)

  return router
}

export default createOrganisationRoutes()
