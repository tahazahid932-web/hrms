import { Router } from 'express'
import { globalScope, scopeFromBody, scopeFromParam } from '../authorization/scopes.js'
import { createLocationController } from '../controllers/location.controller.js'
import defaultGuards from '../middleware/authorize.js'

/**
 * `/api/v1/locations` - hierarchy reads plus soft delete.
 *
 * Listing returns every location, so it needs a `GLOBAL` grant. A single location is scoped to
 * that location, and a location created inside a branch is scoped to that branch, so a branch
 * grant reaches it. A location with no branch is global and needs a global grant.
 */
export function createLocationRoutes({ service, guards = defaultGuards } = {}) {
  const controller = createLocationController({ service })
  const { requirePermission } = guards
  const router = Router()

  router.get('/', requirePermission('location.read', { scope: globalScope() }), controller.list)
  router.post(
    '/',
    requirePermission('location.create', { scope: scopeFromBody('BRANCH', 'branchId') }),
    controller.create,
  )
  router.get('/:id/children', requirePermission('location.read', { scope: scopeFromParam('LOCATION') }), controller.listChildren)
  router.get('/:id/parent', requirePermission('location.read', { scope: scopeFromParam('LOCATION') }), controller.getParent)
  router.get('/:id', requirePermission('location.read', { scope: scopeFromParam('LOCATION') }), controller.getById)
  router.patch('/:id', requirePermission('location.update', { scope: scopeFromParam('LOCATION') }), controller.update)
  router.delete('/:id', requirePermission('location.delete', { scope: scopeFromParam('LOCATION') }), controller.remove)

  return router
}

export default createLocationRoutes()
