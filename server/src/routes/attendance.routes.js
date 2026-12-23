import { Router } from 'express'
import { createAttendanceController } from '../controllers/attendance.controller.js'
import { createAttendanceCorrectionController } from '../controllers/attendanceCorrection.controller.js'
import defaultGuards, { PERMISSION_ONLY } from '../middleware/authorize.js'

/**
 * `/api/v1/attendance` — self-service and administrative attendance.
 *
 * Two trust boundaries share one router and must never be confused:
 *
 * - `/me/...` routes use `requireOwnEmployee`. The employee is resolved from the session, and the
 *   checks are relationship-based, not permission-based: an employee does not need an RBAC grant to
 *   record their own attendance. The write routes use its `write` mode, which refuses a terminated
 *   employment (ESS-02.1/D2); the reads keep the plain guard so a terminated employee can still see
 *   their own attendance.
 * - every other route uses `requirePermission`. The guard proves the permission; the service proves
 *   that the specific employee is inside the caller's organizational scope.
 *
 * The literal paths are registered before `/:id` so `summary`, `corrections`, `finalization` and
 * `me` are never captured as record identifiers. There is no GET that mutates state: absence
 * finalization is only reachable by POST.
 */
export function createAttendanceRoutes({
  service,
  correctionService,
  guards = defaultGuards,
} = {}) {
  const controller = createAttendanceController({ service })
  const corrections = createAttendanceCorrectionController({ service: correctionService })
  const { requirePermission, requireOwnEmployee } = guards
  const router = Router()

  const read = requirePermission('attendance.read', { scope: PERMISSION_ONLY })
  const update = requirePermission('attendance.update', { scope: PERMISSION_ONLY })
  const approve = requirePermission('attendance.approve', { scope: PERMISSION_ONLY })
  const self = requireOwnEmployee()
  const selfWrite = requireOwnEmployee({ write: true })

  // Self-service: identity from the session only.
  router.get('/me', self, controller.myOverview)
  router.get('/me/schedule', self, controller.mySchedule)
  router.post('/me/check-in', selfWrite, controller.checkIn)
  router.post('/me/check-out', selfWrite, controller.checkOut)
  router.get('/me/corrections', self, corrections.listMine)
  router.post('/me/corrections', selfWrite, corrections.request)
  router.post('/me/corrections/:id/cancel', selfWrite, corrections.cancel)

  // Administrative.
  router.get('/summary', read, controller.summary)
  router.get('/corrections', read, corrections.queue)
  router.post('/corrections/:id/approve', approve, corrections.approve)
  router.post('/corrections/:id/reject', approve, corrections.reject)
  router.post('/finalization', update, controller.finalize)
  router.get('/employees/:employeeId', read, controller.employeeHistory)
  router.get('/', read, controller.list)
  router.get('/:id', read, controller.getById)
  router.post('/:id/corrections', update, corrections.directEdit)

  return router
}

export default createAttendanceRoutes()
