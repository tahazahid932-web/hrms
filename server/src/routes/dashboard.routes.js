import { Router } from 'express'
import { createDashboardController } from '../controllers/dashboard.controller.js'
import { dashboardService } from '../services/dashboard.service.js'

/**
 * `/api/v1/dashboard`.
 *
 * | Route | Guard | Notes |
 * | --- | --- | --- |
 * | `GET /summary` | session | the sections this account may see, each behind its own permission |
 *
 * There is no permission guard on the route itself, and that is deliberate rather than an
 * oversight: the summary is a composition of other modules' reads, and every section is proved
 * against its own permission and its own scope rule inside the service. A caller with no
 * permissions receives no data — two sections, both `included: false` with
 * `reason: PERMISSION_NOT_HELD` — which is a truthful answer, not an empty one.
 *
 * Like every business route it sits behind the session and password-change guards in `app.js`.
 */
export function createDashboardRoutes({
  service = dashboardService,
  controller = createDashboardController({ service }),
} = {}) {
  const router = Router()

  router.get('/summary', controller.summary)

  return router
}

export default createDashboardRoutes()
