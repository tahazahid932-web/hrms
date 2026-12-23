import { essProfileChangeService } from '../services/essProfileChange.service.js'
import { handle } from './handle.js'

/** Account facts the audit trail records, from the session only. */
function actorOf(req) {
  return {
    ipAddress: req.ip ?? null,
    userAgent: req.get?.('user-agent') ?? null,
  }
}

/**
 * Profile change requests: the employee's own view and the HR review queue.
 *
 * The employee half reads `req.selfEmployee`, which only `requireOwnEmployee` writes. The review
 * half reads `req.auth.user`, and the service proves `employee.update` scope against the employee
 * the request belongs to. Neither half accepts an employee identifier.
 */
export function createEssProfileChangeController({ service = essProfileChangeService } = {}) {
  return {
    options: handle(async (req, res) => {
      const data = await service.options({ employee: req.selfEmployee })
      res.status(200).json({ success: true, data })
    }),

    submit: handle(async (req, res) => {
      const data = await service.submit({
        employee: req.selfEmployee,
        user: req.auth.user,
        payload: req.body,
        ...actorOf(req),
      })
      res.status(201).json({ success: true, data })
    }),

    listMine: handle(async (req, res) => {
      const data = await service.listMine({ employee: req.selfEmployee, query: req.query })
      res.status(200).json({ success: true, data })
    }),

    getMine: handle(async (req, res) => {
      const data = await service.getMine({ employee: req.selfEmployee, id: req.params.id })
      res.status(200).json({ success: true, data })
    }),

    listForReview: handle(async (req, res) => {
      const data = await service.listForReview({ user: req.auth.user, query: req.query })
      res.status(200).json({ success: true, data })
    }),

    approve: handle(async (req, res) => {
      const data = await service.approve({
        user: req.auth.user,
        id: req.params.id,
        payload: req.body,
        ...actorOf(req),
      })
      res.status(200).json({ success: true, data })
    }),

    reject: handle(async (req, res) => {
      const data = await service.reject({
        user: req.auth.user,
        id: req.params.id,
        payload: req.body,
        ...actorOf(req),
      })
      res.status(200).json({ success: true, data })
    }),
  }
}

export const essProfileChangeController = createEssProfileChangeController()

export default essProfileChangeController
