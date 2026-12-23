import { Router } from 'express'
import { globalScope, scopeFromParam } from '../authorization/scopes.js'
import { createBranchController } from '../controllers/branch.controller.js'
import defaultGuards from '../middleware/authorize.js'

/**
 * `/api/v1/branches` - activate and deactivate through `PATCH { isActive }`.
 *
 * Listing returns every branch, so it needs a `GLOBAL` grant; reading or updating one branch is
 * scoped to that branch, which a `BRANCH` grant on it also satisfies.
 */
export function createBranchRoutes({ service, guards = defaultGuards } = {}) {
  const controller = createBranchController({ service })
  const { requirePermission } = guards
  const router = Router()

  router.get('/', requirePermission('branch.read', { scope: globalScope() }), controller.list)
  router.post('/', requirePermission('branch.create', { scope: globalScope() }), controller.create)
  router.get('/:id', requirePermission('branch.read', { scope: scopeFromParam('BRANCH') }), controller.getById)
  router.patch('/:id', requirePermission('branch.update', { scope: scopeFromParam('BRANCH') }), controller.update)

  return router
}

export default createBranchRoutes()
