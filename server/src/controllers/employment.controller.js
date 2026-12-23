import { employmentService } from '../services/employment.service.js'
import { handle } from './handle.js'

/**
 * Employment lifecycle controller.
 *
 * One handler per operation, each answering `200` with the transition it recorded: the employee,
 * the change type, the effective date, the history row, and the structural state before and after.
 *
 * The actor comes from `req.auth`, never from the body, so no caller can claim to have confirmed or
 * terminated in another user's name.
 */
export function createEmploymentController({ service = employmentService } = {}) {
  function actorOf(req) {
    return {
      userId: req.auth.user.id,
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
    }
  }

  function operation(run) {
    return handle(async (req, res) => {
      const data = await run(req.params.id, req.body, actorOf(req))
      res.status(200).json({ success: true, data })
    })
  }

  return {
    confirm: operation((id, body, actor) => service.confirmation(id, body, actor)),
    transfer: operation((id, body, actor) => service.transfer(id, body, actor)),
    promote: operation((id, body, actor) => service.promotion(id, body, actor)),
    changeStatus: operation((id, body, actor) => service.changeStatus(id, body, actor)),
    terminate: operation((id, body, actor) => service.termination(id, body, actor)),
  }
}

export const employmentController = createEmploymentController()
