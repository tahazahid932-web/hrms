import { Router } from 'express'
import { createEmploymentController } from '../controllers/employment.controller.js'
import defaultGuards, { PERMISSION_ONLY } from '../middleware/authorize.js'

/**
 * `/api/v1/employees/:id/...` - the employment lifecycle operations (A6).
 *
 * Five separate operations, five separate permissions. A guard checks the permission; the service
 * then resolves the employee, the caller's effective scope for it, and — for a move — the
 * destination, so a grant that reaches the current department does not by itself authorise moving
 * somebody into an unreachable one.
 *
 * The route guard is `PERMISSION_ONLY`, like the rest of the employee API: the scope of an employee
 * is a property of the row, not of the URL, so it is resolved after the record is loaded.
 *
 * No route here deletes, settles payroll, clears assets or schedules a future change.
 */
export function createEmploymentRoutes({ service, guards = defaultGuards } = {}) {
  const controller = createEmploymentController({ service })
  const { requirePermission } = guards
  const router = Router()

  router.post(
    '/:id/confirmation',
    requirePermission('employee.confirm', { scope: PERMISSION_ONLY }),
    controller.confirm,
  )
  router.post(
    '/:id/transfer',
    requirePermission('employee.transfer', { scope: PERMISSION_ONLY }),
    controller.transfer,
  )
  router.post(
    '/:id/promotion',
    requirePermission('employee.promote', { scope: PERMISSION_ONLY }),
    controller.promote,
  )
  router.post(
    '/:id/status',
    requirePermission('employee.status_update', { scope: PERMISSION_ONLY }),
    controller.changeStatus,
  )
  router.post(
    '/:id/termination',
    requirePermission('employee.terminate', { scope: PERMISSION_ONLY }),
    controller.terminate,
  )

  return router
}

export default createEmploymentRoutes()
