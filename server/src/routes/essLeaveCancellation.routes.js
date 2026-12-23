import { Router } from 'express'
import { createEssLeaveCancellationController } from '../controllers/essLeaveCancellation.controller.js'
import defaultGuards, { PERMISSION_ONLY } from '../middleware/authorize.js'

/**
 * Approved-leave cancellation requests (ESS-09) — two routers, two audiences.
 *
 * The employee router is mounted inside `/api/v1/ess` and every route uses `requireOwnEmployee()`.
 * The submission and the withdrawal use the write variant, so a terminated employment cannot file
 * or withdraw one (ESS-02.1/D2). No route takes an identifier except *which of the caller's own*
 * requests or applications to name, and the service treats another employee's row as missing.
 *
 * The review router is mounted at `/api/v1/leave/cancellation-requests` and proves `leave.update`:
 * the grant the direct administrative cancellation already needs, so a reviewer can always carry
 * out the decision they are making. The service re-proves scope against the employee, refuses a
 * reviewer deciding their own request, and locks both rows so a double decision loses with a `409`
 * rather than cancelling twice.
 */
export function createEssLeaveCancellationRoutes({
  controller = createEssLeaveCancellationController(),
  guards = defaultGuards,
} = {}) {
  const { requireOwnEmployee } = guards
  const router = Router()

  const self = requireOwnEmployee()
  const selfWrite = requireOwnEmployee({ write: true })

  // `eligible` is literal, so it is registered before `/:id` and never captured as an identifier.
  router.get('/eligible', self, controller.eligible)
  router.get('/', self, controller.listMine)
  router.post('/', selfWrite, controller.submit)
  router.get('/:id', self, controller.getMine)
  router.post('/:id/withdraw', selfWrite, controller.withdraw)

  return router
}

/** The HR review queue for cancellation requests. */
export function createLeaveCancellationReviewRoutes({
  controller = createEssLeaveCancellationController(),
  guards = defaultGuards,
} = {}) {
  const { requirePermission } = guards
  const router = Router()

  const update = requirePermission('leave.update', { scope: PERMISSION_ONLY })

  router.get('/', update, controller.listForReview)
  router.post('/:id/approve', update, controller.approve)
  router.post('/:id/reject', update, controller.reject)

  return router
}

export default createEssLeaveCancellationRoutes
