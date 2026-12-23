import { departmentService } from '../services/department.service.js'
import { handle } from './handle.js'

export function createDepartmentController({ service = departmentService } = {}) {
  return {
    list: handle(async (req, res) => {
      const result = await service.list(req.query)
      res.status(200).json({ success: true, ...result })
    }),

    getById: handle(async (req, res) => {
      const data = await service.getById(req.params.id)
      res.status(200).json({ success: true, data })
    }),

    listChildren: handle(async (req, res) => {
      const result = await service.listChildren(req.params.id, req.query)
      res.status(200).json({ success: true, ...result })
    }),

    getParent: handle(async (req, res) => {
      const data = await service.getParent(req.params.id)
      res.status(200).json({ success: true, data })
    }),

    create: handle(async (req, res) => {
      const data = await service.create(req.body)
      res.status(201).json({ success: true, data })
    }),

    update: handle(async (req, res) => {
      const data = await service.update(req.params.id, req.body)
      res.status(200).json({ success: true, data })
    }),

    remove: handle(async (req, res) => {
      const data = await service.remove(req.params.id)
      res.status(200).json({ success: true, data })
    }),
  }
}

export const departmentController = createDepartmentController()
