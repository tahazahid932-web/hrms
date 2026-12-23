import { Router } from 'express'
import { createEssNotificationController } from '../controllers/essNotification.controller.js'
import defaultGuards from '../middleware/authorize.js'

/**
 * Employee notification routes (ESS-08), mounted at `/api/v1/ess/notifications`.
 *
 * Every route uses `requireOwnEmployee()`: the inbox belongs to the employee behind the session, and
 * there is no administrative variant. An HR user's inbox would be a different feature, and
 * inventing one here would mean inventing a recipient rule that ESS-08 does not define.
 *
 * `unread-count` and `read-all` are literal paths registered before `/:id/read`, so neither can be
 * captured as an identifier.
 */
export function createEssNotificationRoutes({
  controller = createEssNotificationController(),
  guards = defaultGuards,
} = {}) {
  const { requireOwnEmployee } = guards
  const self = requireOwnEmployee()
  const router = Router()

  router.get('/unread-count', self, controller.unreadCount)
  router.post('/read-all', self, controller.markAllRead)
  router.get('/', self, controller.list)
  router.post('/:id/read', self, controller.markRead)

  return router
}

export default createEssNotificationRoutes
