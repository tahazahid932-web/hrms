import { holidayService } from '../services/holiday.service.js'
import { handle } from './handle.js'

/** Holiday calendar controller (A7.6). */
export function createHolidayController({ service = holidayService } = {}) {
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

export const holidayController = createHolidayController()
