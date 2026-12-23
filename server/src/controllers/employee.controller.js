import { employeeService } from '../services/employee.service.js'
import { handle } from './handle.js'

/**
 * Employee controller.
 *
 * The actor is read from `req.auth`, which only the session middleware writes. No request body
 * or query field can name the user whose action is recorded.
 */
export function createEmployeeController({ service = employeeService } = {}) {
  function actorOf(req) {
    return {
      userId: req.auth.user.id,
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
    }
  }

  return {
    list: handle(async (req, res) => {
      const result = await service.list(req.query, actorOf(req))
      res.status(200).json({ success: true, ...result })
    }),

    getById: handle(async (req, res) => {
      const data = await service.getById(req.params.id, actorOf(req))
      res.status(200).json({ success: true, data })
    }),

    create: handle(async (req, res) => {
      const data = await service.create(req.body, actorOf(req))
      res.status(201).json({ success: true, data })
    }),

    update: handle(async (req, res) => {
      const data = await service.update(req.params.id, req.body, actorOf(req))
      res.status(200).json({ success: true, data })
    }),
  }
}

export const employeeController = createEmployeeController()
