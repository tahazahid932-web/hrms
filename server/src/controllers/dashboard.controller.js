import { dashboardService } from '../services/dashboard.service.js'
import { handle } from './handle.js'

/**
 * The dashboard controller.
 *
 * It reads one thing from the request — the authenticated account — and never a query parameter,
 * because a caller must not be able to ask for another user's dashboard. Which sections come back,
 * and whether each is included, is decided by the service from that account's own grants.
 */
export function createDashboardController({ service = dashboardService } = {}) {
  return {
    summary: handle(async (req, res) => {
      const summary = await service.summary({ userId: req.auth.user.id })
      res.status(200).json({ success: true, data: summary })
    }),
  }
}

export const dashboardController = createDashboardController()

export default dashboardController
