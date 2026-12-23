import { attendanceService } from '../services/attendance.service.js'
import { handle } from './handle.js'

/**
 * Attendance controller.
 *
 * The actor comes from `req.auth`, which only the session middleware writes, and the self-service
 * employee comes from `req.selfEmployee`, which only `requireOwnEmployee` writes. No request field
 * can name either one.
 */
export function createAttendanceController({ service = attendanceService } = {}) {
  function actorOf(req) {
    return {
      userId: req.auth.user.id,
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
    }
  }

  return {
    checkIn: handle(async (req, res) => {
      const result = await service.checkIn({ employee: req.selfEmployee, actor: actorOf(req) })
      res.status(201).json({ success: true, data: result })
    }),

    checkOut: handle(async (req, res) => {
      const result = await service.checkOut({ employee: req.selfEmployee, actor: actorOf(req) })
      res.status(200).json({ success: true, data: result })
    }),

    /**
     * `GET /attendance/me` is the documented range read. It also carries today's plan, because the
     * self-service screen needs the day it is about to punch into and asking for it separately would
     * mean two requests that can disagree across midnight.
     */
    myOverview: handle(async (req, res) => {
      const [history, today] = await Promise.all([
        service.listMine({ employee: req.selfEmployee, query: req.query }),
        service.today({ employee: req.selfEmployee }),
      ])
      res.status(200).json({ success: true, ...history, today })
    }),

    /**
     * `GET /attendance/me/schedule` — the caller's own assignment, weekly pattern and the holidays
     * that apply to them over a short window. Read-only: there is no route that assigns a shift.
     */
    mySchedule: handle(async (req, res) => {
      const result = await service.schedule({ employee: req.selfEmployee, query: req.query })
      res.status(200).json({ success: true, ...result })
    }),

    list: handle(async (req, res) => {
      const result = await service.listAdmin(req.query, { userId: req.auth.user.id })
      res.status(200).json({ success: true, ...result })
    }),

    getById: handle(async (req, res) => {
      const data = await service.getById(req.params.id, { userId: req.auth.user.id })
      res.status(200).json({ success: true, data })
    }),

    employeeHistory: handle(async (req, res) => {
      const result = await service.employeeHistory(req.params.employeeId, req.query, {
        userId: req.auth.user.id,
      })
      res.status(200).json({ success: true, ...result })
    }),

    summary: handle(async (req, res) => {
      const data = await service.summary(req.query, { userId: req.auth.user.id })
      res.status(200).json({ success: true, data })
    }),

    finalize: handle(async (req, res) => {
      const data = await service.finalize(req.body, actorOf(req))
      res.status(200).json({ success: true, data })
    }),
  }
}

export const attendanceController = createAttendanceController()
