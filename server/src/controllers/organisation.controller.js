import { organisationService } from '../services/organisation.service.js'
import { handle } from './handle.js'

/** Organisation is a single-row resource: no list, no delete. */
export function createOrganisationController({ service = organisationService } = {}) {
  return {
    getActive: handle(async (req, res) => {
      const data = await service.getActive()
      res.status(200).json({ success: true, data })
    }),

    getById: handle(async (req, res) => {
      const data = await service.getById(req.params.id)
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
  }
}

export const organisationController = createOrganisationController()
