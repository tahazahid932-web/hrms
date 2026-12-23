import { scheduleAssignmentService } from '../services/scheduleAssignment.service.js'
import { ValidationError } from '../utils/AppError.js'
import { handle } from './handle.js'

/** Schedule assignment controller (A7.6). The employee is named in the payload and scope-checked. */
export function createScheduleAssignmentController({ service = scheduleAssignmentService } = {}) {
  function actorOf(req) {
    return {
      userId: req.auth.user.id,
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
    }
  }

  return {
    list: handle(async (req, res) => {
      const employeeId = req.query.employeeId
      if (typeof employeeId !== 'string') {
        throw new ValidationError('Validation failed', [
          { field: 'employeeId', message: 'is required' },
        ])
      }

      const result = await service.list({ employeeId }, { userId: req.auth.user.id })
      res.status(200).json({ success: true, ...result })
    }),

    create: handle(async (req, res) => {
      const data = await service.create(req.body, actorOf(req))
      res.status(201).json({ success: true, data })
    }),

    close: handle(async (req, res) => {
      const data = await service.close(req.params.id, req.body, actorOf(req))
      res.status(200).json({ success: true, data })
    }),
  }
}

export const scheduleAssignmentController = createScheduleAssignmentController()
