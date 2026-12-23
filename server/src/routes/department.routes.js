import { Router } from 'express'
import { globalScope, scopeFromBody, scopeFromParam } from '../authorization/scopes.js'
import { createDepartmentController } from '../controllers/department.controller.js'
import defaultGuards from '../middleware/authorize.js'

/**
 * `/api/v1/departments` - hierarchy reads plus soft delete.
 *
 * Listing returns every department, so it needs a `GLOBAL` grant. A single department is scoped
 * to that department, and a department created inside a branch is scoped to that branch, so a
 * branch grant reaches it.
 */
export function createDepartmentRoutes({ service, guards = defaultGuards } = {}) {
  const controller = createDepartmentController({ service })
  const { requirePermission } = guards
  const router = Router()

  router.get('/', requirePermission('department.read', { scope: globalScope() }), controller.list)
  router.post(
    '/',
    requirePermission('department.create', { scope: scopeFromBody('BRANCH', 'branchId') }),
    controller.create,
  )
  router.get('/:id/children', requirePermission('department.read', { scope: scopeFromParam('DEPARTMENT') }), controller.listChildren)
  router.get('/:id/parent', requirePermission('department.read', { scope: scopeFromParam('DEPARTMENT') }), controller.getParent)
  router.get('/:id', requirePermission('department.read', { scope: scopeFromParam('DEPARTMENT') }), controller.getById)
  router.patch('/:id', requirePermission('department.update', { scope: scopeFromParam('DEPARTMENT') }), controller.update)
  router.delete('/:id', requirePermission('department.delete', { scope: scopeFromParam('DEPARTMENT') }), controller.remove)

  return router
}

export default createDepartmentRoutes()
