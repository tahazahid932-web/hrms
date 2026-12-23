import { Router } from 'express'
import { createEssProfileChangeController } from '../controllers/essProfileChange.controller.js'
import defaultGuards, { PERMISSION_ONLY } from '../middleware/authorize.js'

/**
 * Profile change requests (ESS-06) — two routers, two audiences.
 *
 * The employee router is mounted inside `/api/v1/ess` and every route uses `requireOwnEmployee()`:
 * the employee is resolved from the session, the submission uses the write variant so a terminated
 * employment cannot file a request, and no route takes an identifier except *which of the caller's
 * own* requests to read.
 *
 * The review router is mounted at `/api/v1/profile-change-requests` and every route proves
 * `employee.update`: the same grant the employee record itself requires, so nobody can approve a
 * change to a record they could not edit. The service then proves scope against the employee the
 * request belongs to. Two reviewers race → the row lock in the service decides, and the loser gets
 * a `409`.
 */
export function createEssProfileChangeRoutes({
  controller = createEssProfileChangeController(),
  guards = defaultGuards,
} = {}) {
  const { requireOwnEmployee } = guards
  const router = Router()

  const self = requireOwnEmployee()
  const selfWrite = requireOwnEmployee({ write: true })

  // `options` is literal, so it is registered before `/:id` and never captured as an identifier.
  router.get('/options', self, controller.options)
  router.get('/', self, controller.listMine)
  router.post('/', selfWrite, controller.submit)
  router.get('/:id', self, controller.getMine)

  return router
}

/** The HR review queue. */
export function createProfileChangeReviewRoutes({
  controller = createEssProfileChangeController(),
  guards = defaultGuards,
} = {}) {
  const { requirePermission } = guards
  const router = Router()

  const update = requirePermission('employee.update', { scope: PERMISSION_ONLY })

  router.get('/', update, controller.listForReview)
  router.post('/:id/approve', update, controller.approve)
  router.post('/:id/reject', update, controller.reject)

  return router
}

export default createEssProfileChangeRoutes
