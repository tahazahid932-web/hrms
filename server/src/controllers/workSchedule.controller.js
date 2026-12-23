import { workScheduleService } from '../services/workSchedule.service.js'
import { handle } from './handle.js'

/** Work schedule controller (A7.6): weekly patterns edited as a whole. */
export function createWorkScheduleController({ service = workScheduleService } = {}) {
  function actorOf(req) {
    return {
      userId: req.auth.user.id,
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
    }
  }

  return {
    list: handle(async (req, res) => {
      const result = await service.list(req.query)
      res.status(200).json({ success: true, ...result })
    }),

    getById: handle(async (req, res) => {
      const data = await service.getById(req.params.id)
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

export const workScheduleController = createWorkScheduleController()
