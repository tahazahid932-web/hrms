import { essService } from '../services/ess.service.js'
import { essDocumentsService } from '../services/essDocuments.service.js'
import { essRequestsService } from '../services/essRequests.service.js'
import { parseRequestTypeParam } from '../validation/ess.validation.js'
import { handle } from './handle.js'

/**
 * Employee self-service controller (ESS-02, ESS-04/05).
 *
 * The employee comes from `req.selfEmployee`, which only `requireOwnEmployee` writes, and the
 * account facts from `req.auth`, which only the session middleware writes. Neither is read from
 * the request: the only thing a caller names is *which* of their own requests to read.
 */
export function createEssController({
  service = essService,
  requests = essRequestsService,
  documents = essDocumentsService,
} = {}) {
  return {
    context: handle(async (req, res) => {
      const data = await service.getContext({
        employee: req.selfEmployee,
        user: req.auth.user,
      })
      res.status(200).json({ success: true, data })
    }),

    profile: handle(async (req, res) => {
      const data = await service.getProfile({ employee: req.selfEmployee })
      res.status(200).json({ success: true, data })
    }),

    requests: handle(async (req, res) => {
      const data = await requests.list({ employee: req.selfEmployee, query: req.query })
      res.status(200).json({ success: true, data })
    }),

    request: handle(async (req, res) => {
      const data = await requests.get({
        employee: req.selfEmployee,
        type: parseRequestTypeParam(req.params.type),
        id: req.params.id,
      })
      res.status(200).json({ success: true, data })
    }),

    documents: handle(async (req, res) => {
      const data = await documents.list({ employee: req.selfEmployee, query: req.query })
      res.status(200).json({ success: true, data })
    }),
  }
}

export const essController = createEssController()

export default essController
