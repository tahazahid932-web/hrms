import { Router } from 'express'
import { createScheduleAssignmentController } from '../controllers/scheduleAssignment.controller.js'
import defaultGuards, { PERMISSION_ONLY } from '../middleware/authorize.js'

/**
 * `/api/v1/schedule-assignments` (A7.6).
 *
 * Writing an assignment touches an employee, so `schedule.assign` is checked at the route and the
 * service applies `canAccessEmployee` to the employee named in the payload or query. Reads use
 * `shift.read` plus the same scope check.
 */
export function createScheduleAssignmentRoutes({ service, guards = defaultGuards } = {}) {
  const controller = createScheduleAssignmentController({ service })
  const { requirePermission } = guards
  const router = Router()

  router.get('/', requirePermission('shift.read', { scope: PERMISSION_ONLY }), controller.list)
  router.post('/', requirePermission('schedule.assign', { scope: PERMISSION_ONLY }), controller.create)
  router.patch('/:id', requirePermission('schedule.assign', { scope: PERMISSION_ONLY }), controller.close)

  return router
}

export default createScheduleAssignmentRoutes()
