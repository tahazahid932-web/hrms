import { Router } from 'express'
import { createHolidayController } from '../controllers/holiday.controller.js'
import defaultGuards, { PERMISSION_ONLY } from '../middleware/authorize.js'

/**
 * `/api/v1/holidays` (A7.6).
 *
 * The approved permission set has no holiday-specific code, and adding one would widen the approved
 * nine. The calendar is part of schedule configuration, so writes reuse `shift.create`/`shift.update`
 * and reads reuse `shift.read`. That reuse is recorded in the attendance documentation.
 */
export function createHolidayRoutes({ service, guards = defaultGuards } = {}) {
  const controller = createHolidayController({ service })
  const { requirePermission } = guards
  const router = Router()

  router.get('/', requirePermission('shift.read', { scope: PERMISSION_ONLY }), controller.list)
  router.post('/', requirePermission('shift.create', { scope: PERMISSION_ONLY }), controller.create)
  router.patch('/:id', requirePermission('shift.update', { scope: PERMISSION_ONLY }), controller.update)

  return router
}

export default createHolidayRoutes()
