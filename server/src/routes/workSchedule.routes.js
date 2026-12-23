import { Router } from 'express'
import { createWorkScheduleController } from '../controllers/workSchedule.controller.js'
import defaultGuards, { PERMISSION_ONLY } from '../middleware/authorize.js'

/**
 * `/api/v1/work-schedules` (A7.6).
 *
 * Reads use `shift.read` — the approved mapping treats the schedule and holiday calendars as part of
 * the same read surface as shifts — and writes use their own codes.
 */
export function createWorkScheduleRoutes({ service, guards = defaultGuards } = {}) {
  const controller = createWorkScheduleController({ service })
  const { requirePermission } = guards
  const router = Router()

  router.get('/', requirePermission('shift.read', { scope: PERMISSION_ONLY }), controller.list)
  router.get('/:id', requirePermission('shift.read', { scope: PERMISSION_ONLY }), controller.getById)
  router.post('/', requirePermission('work_schedule.create', { scope: PERMISSION_ONLY }), controller.create)
  router.patch('/:id', requirePermission('work_schedule.update', { scope: PERMISSION_ONLY }), controller.update)

  return router
}

export default createWorkScheduleRoutes()
