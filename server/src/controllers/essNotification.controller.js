import { notificationService } from '../services/notification.service.js'
import { handle } from './handle.js'

/**
 * The employee's own inbox (ESS-08).
 *
 * The recipient is `req.auth.user`, written by the session middleware — never a parameter, a body
 * field or a query string. `requireOwnEmployee` runs in front of every route, so the inbox belongs
 * to an account that is linked to an employee record; the service then scopes every read and write
 * by that user id, which is what makes another employee's notification a `404` rather than a
 * `403`.
 */
export function createEssNotificationController({ service = notificationService } = {}) {
  return {
    list: handle(async (req, res) => {
      const data = await service.listMine({ user: req.auth.user, query: req.query })
      res.status(200).json({ success: true, data })
    }),

    unreadCount: handle(async (req, res) => {
      const data = await service.unreadCount({ user: req.auth.user })
      res.status(200).json({ success: true, data })
    }),

    markRead: handle(async (req, res) => {
      const data = await service.markRead({ user: req.auth.user, id: req.params.id })
      res.status(200).json({ success: true, data })
    }),

    markAllRead: handle(async (req, res) => {
      const data = await service.markAllRead({ user: req.auth.user })
      res.status(200).json({ success: true, data })
    }),
  }
}

export const essNotificationController = createEssNotificationController()

export default essNotificationController
