import { attendanceCorrectionService } from '../services/attendanceCorrection.service.js'
import { handle } from './handle.js'

/**
 * Attendance correction controller (A7.4).
 *
 * The employee on a self-service call is `req.selfEmployee`; the actor is `req.auth.user.id`. A
 * correction id in the URL is only a selector — the service re-checks it against the resolved
 * employee, the caller's scope and the self-approval rules.
 */
export function createAttendanceCorrectionController({
  service = attendanceCorrectionService,
} = {}) {
  function actorOf(req) {
    return {
      userId: req.auth.user.id,
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
    }
  }

  return {
    request: handle(async (req, res) => {
      const data = await service.request({
        employee: req.selfEmployee,
        payload: req.body,
        actor: actorOf(req),
      })
      res.status(201).json({ success: true, data })
    }),

    listMine: handle(async (req, res) => {
      const result = await service.listMine({ employee: req.selfEmployee, query: req.query })
      res.status(200).json({ success: true, ...result })
    }),

    cancel: handle(async (req, res) => {
      const data = await service.cancel({
        employee: req.selfEmployee,
        id: req.params.id,
        actor: actorOf(req),
      })
      res.status(200).json({ success: true, data })
    }),

    queue: handle(async (req, res) => {
      const result = await service.queue(req.query, { userId: req.auth.user.id })
      res.status(200).json({ success: true, ...result })
    }),

    approve: handle(async (req, res) => {
      const data = await service.review(req.params.id, {
        decision: 'approve',
        payload: req.body,
        actor: actorOf(req),
      })
      res.status(200).json({ success: true, data })
    }),

    reject: handle(async (req, res) => {
      const data = await service.review(req.params.id, {
        decision: 'reject',
        payload: req.body,
        actor: actorOf(req),
      })
      res.status(200).json({ success: true, data })
    }),

    directEdit: handle(async (req, res) => {
      const data = await service.directEdit(req.params.id, req.body, actorOf(req))
      res.status(201).json({ success: true, data })
    }),
  }
}

export const attendanceCorrectionController = createAttendanceCorrectionController()
