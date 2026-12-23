import { positionService } from '../services/position.service.js'
import { handle } from './handle.js'

export function createPositionController({ service = positionService } = {}) {
  return {
    list: handle(async (req, res) => {
      const result = await service.list(req.query)
      res.status(200).json({ success: true, ...result })
    }),

    getById: handle(async (req, res) => {
      const data = await service.getById(req.params.id)
      res.status(200).json({ success: true, data })
    }),

    getReportsTo: handle(async (req, res) => {
      const data = await service.getReportsTo(req.params.id)
      res.status(200).json({ success: true, data })
    }),

    listReports: handle(async (req, res) => {
      const result = await service.listReports(req.params.id, req.query)
      res.status(200).json({ success: true, ...result })
    }),

    create: handle(async (req, res) => {
      const data = await service.create(req.body)
      res.status(201).json({ success: true, data })
    }),

    update: handle(async (req, res) => {
      const data = await service.update(req.params.id, req.body)
      res.status(200).json({ success: true, data })
    }),
  }
}

export const positionController = createPositionController()
