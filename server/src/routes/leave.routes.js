import { Router } from 'express'
import { createLeaveController } from '../controllers/leave.controller.js'
import defaultGuards, { PERMISSION_ONLY } from '../middleware/authorize.js'

/**
 * `/api/v1/leave` — self-service requests and administrative leave operations.
 *
 * The same split as attendance: `/me/...` proves identity from the session and needs no grant,
 * everything else proves a permission and then the service proves the employee is in scope. The
 * `/me/...` writes use the guard's `write` mode, which refuses a terminated employment
 * (ESS-02.1/D2); the reads and the preview keep the plain guard. The
 * literal routes (`types`, `policies`, `queue`, `reports`, `balances`, `accruals`, `me`) are
 * registered before `/:id` so they are never captured as identifiers.
 *
 * Auxiliary reads are POSTs only where the body carries the per-day portions (`/me/preview`);
 * nothing that changes state is reachable through GET.
 */
export function createLeaveRoutes({ controller = createLeaveController(), guards = defaultGuards } = {}) {
  const { requirePermission, requireOwnEmployee } = guards
  const router = Router()

  const read = requirePermission('leave.read', { scope: PERMISSION_ONLY })
  const approve = requirePermission('leave.approve', { scope: PERMISSION_ONLY })
  const update = requirePermission('leave.update', { scope: PERMISSION_ONLY })
  const balanceRead = requirePermission('leave_balance.read', { scope: PERMISSION_ONLY })
  const balanceUpdate = requirePermission('leave_balance.update', { scope: PERMISSION_ONLY })
  const accrual = requirePermission('leave_accrual.execute', { scope: PERMISSION_ONLY })
  const typeUpdate = requirePermission('leave_type.update', { scope: PERMISSION_ONLY })
  const self = requireOwnEmployee()
  const selfWrite = requireOwnEmployee({ write: true })

  // Self-service.
  router.get('/me/balances', self, controller.myBalances)
  router.get('/me/requests', self, controller.myRequests)
  router.post('/me/requests/preview', self, controller.preview)
  router.post('/me/requests', selfWrite, controller.createRequest)
  router.get('/me/requests/:id', self, controller.myRequest)
  router.patch('/me/requests/:id', selfWrite, controller.updateRequest)
  router.post('/me/requests/:id/submit', selfWrite, controller.submit)
  router.post('/me/requests/:id/withdraw', selfWrite, controller.withdraw)

  // Configuration.
  router.get('/types', read, controller.listTypes)
  router.post('/types', typeUpdate, controller.createType)
  router.patch('/types/:id', typeUpdate, controller.updateType)
  router.get('/policies', read, controller.listPolicies)
  router.post('/policies', typeUpdate, controller.createPolicy)
  // Verification needs both administrators' permissions (the service re-checks the pair).
  router.post('/policies/:id/verify', typeUpdate, balanceUpdate, controller.verifyPolicy)
  // Applicability is narrower than verification: declaring NOT_APPLICABLE is a legal finding and needs
  // `leave_balance.update` as well, which the service enforces; recording UNDER_REVIEW needs only
  // `leave_type.update`, so the guard here is the weaker of the two and the service tightens it.
  router.post('/policies/:id/statutory-assessment', typeUpdate, controller.recordStatutoryAssessment)
  router.post('/overrides', balanceUpdate, controller.assignOverride)
  router.post('/config/seed', typeUpdate, controller.seed)

  // Approval queue and decisions.
  router.get('/queue', approve, controller.queue)
  router.get('/requests', read, controller.list)
  router.get('/requests/:id', read, controller.detail)
  router.post('/requests/:id/approve', approve, controller.approve)
  router.post('/requests/:id/reject', approve, controller.reject)
  router.post('/requests/:id/request-changes', approve, controller.requestChanges)
  router.post('/requests/:id/cancel', update, controller.cancel)

  // Balances and accrual administration.
  router.get('/balances/:employeeId', balanceRead, controller.balance)
  router.post('/balances/adjust', balanceUpdate, controller.adjust)
  router.post('/balances/opening', balanceUpdate, controller.openingBalance)
  router.post('/accruals/run', accrual, controller.runAccrual)
  router.post('/accruals/carry-forward', accrual, controller.runCarryForward)
  router.post('/accruals/expiry', accrual, controller.runExpiry)
  router.post('/accruals/rebuild', accrual, controller.rebuild)
  router.get('/accruals/reconcile', accrual, controller.reconcile)

  // Reports and attendance projection.
  router.get('/reports/calendar', read, controller.calendar)
  router.get('/reports/summary', read, controller.summary)
  router.get('/reports/payroll-inputs', balanceRead, controller.payrollInputs)
  router.get('/reports/liability', balanceRead, controller.liability)
  router.get('/requests/:id/attendance-projection', update, controller.projection)
  router.post('/requests/:id/attendance-sync', accrual, controller.syncAttendance)

  return router
}

export default createLeaveRoutes
