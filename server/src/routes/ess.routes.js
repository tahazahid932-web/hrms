import { Router } from 'express'
import { createEssController } from '../controllers/ess.controller.js'
import { createEssDocumentUploadRoutes } from './essDocumentUpload.routes.js'
import { createEssNotificationRoutes } from './essNotification.routes.js'
import { createEssProfileChangeRoutes } from './essProfileChange.routes.js'
import { createEssLeaveCancellationRoutes } from './essLeaveCancellation.routes.js'
import defaultGuards from '../middleware/authorize.js'

/**
 * `/api/v1/ess` — employee self-service (ESS-02, ESS-04/05, ESS-06/07/08, ESS-09).
 *
 * Every route uses `requireOwnEmployee()`: the employee is resolved from the session, and the
 * authority is ownership of that record, not an RBAC grant. A provisioned employee account holds
 * no role at all (ESS-00), so a permission-based guard would refuse every one of them.
 *
 * The only thing a caller may name is *which of their own* requests to read:
 * `/requests/:type/:id` takes the request type and its key, and the service refuses a request the
 * guard's employee does not own with the same `404` a missing one produces. No route takes an
 * employee identifier, and none can: an employee id in the URL would be an identifier a client
 * could substitute.
 *
 * The reads below are read-only, and withdrawing a request stays with the module that owns it
 * (`/leave/me/...`, `/attendance/me/corrections/:id/cancel`). The write routes mounted from the
 * sub-routers are the three the employee genuinely owns: a profile change request, a document
 * upload and a leave cancellation request. Each uses `requireOwnEmployee({ write: true })`, and
 * each is still a *request* — nothing here edits an approved record.
 */
export function createEssRoutes({
  service,
  requests,
  documents,
  profileChangeController = null,
  notificationController = null,
  documentUploadController = null,
  leaveCancellationController = null,
  guards = defaultGuards,
} = {}) {
  const controller = createEssController({ service, requests, documents })
  const { requireOwnEmployee } = guards
  const router = Router()

  const self = requireOwnEmployee()

  router.get('/context', self, controller.context)
  router.get('/profile', self, controller.profile)
  router.get('/requests', self, controller.requests)
  router.get('/requests/:type/:id', self, controller.request)
  router.get('/documents', self, controller.documents)

  // ESS-06: a request to change an allowlisted field. The router owns its own guards, so the
  // employee half keeps the same ownership rule as the reads above.
  if (profileChangeController !== null) {
    router.use(
      '/profile/change-requests',
      createEssProfileChangeRoutes({ controller: profileChangeController, guards }),
    )
  }

  // ESS-07: an upload route, mounted beside the document list it adds to. The list itself stays
  // above, so `GET /documents` and `POST /documents` remain the same resource in two verbs.
  if (documentUploadController !== null) {
    router.use(
      '/documents',
      createEssDocumentUploadRoutes({ controller: documentUploadController, guards }),
    )
  }

  // ESS-08: the employee's own inbox. Its router owns the same ownership guard as the reads above.
  if (notificationController !== null) {
    router.use('/notifications', createEssNotificationRoutes({ controller: notificationController, guards }))
  }

  // ESS-09: a request to cancel an approved leave. The employee never cancels it; HR decides, and
  // the decision runs the administrative cancellation path.
  if (leaveCancellationController !== null) {
    router.use(
      '/leave/cancellations',
      createEssLeaveCancellationRoutes({ controller: leaveCancellationController, guards }),
    )
  }

  return router
}

export default createEssRoutes()
