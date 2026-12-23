import { randomUUID } from 'node:crypto'
import { ConflictError, NotFoundError, ValidationError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { buildPagination } from './query.js'
import {
  validateScheduleDays,
  validateScheduleListQuery,
  validateSchedulePayload,
} from '../validation/schedule.validation.js'
import { auditService as defaultAuditService } from './audit.service.js'

/**
 * Work schedules (A7.6): a weekly pattern of weekdays, each either off or pointing at a shift.
 *
 * The pattern is edited as a whole. A PATCH that carries `days` replaces the pattern inside the same
 * transaction that removes the old rows, so a reader never sees a schedule with two Mondays or none.
 */

export const SCHEDULE_SELECT = Object.freeze({
  id: true,
  code: true,
  name: true,
  branchId: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
})

export const DAY_SELECT = Object.freeze({
  id: true,
  workScheduleId: true,
  dayOfWeek: true,
  shiftId: true,
  isWorkingDay: true,
})

export function createWorkScheduleService({
  db: injectedDb,
  audit = defaultAuditService,
} = {}) {
  const getDb = () => injectedDb ?? getPrismaClient()

  function auditEvent({ actor, action, entityId, beforeData = null, afterData = null, changedFields = [] }) {
    return {
      actorType: 'USER',
      actorUserId: actor.userId,
      action,
      module: 'ATTENDANCE',
      entityType: 'att_work_schedule',
      entityId,
      beforeData,
      afterData,
      changedFields,
      reason: null,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
    }
  }

  async function loadDays(db, scheduleIds) {
    if (scheduleIds.length === 0) return new Map()

    const rows = await db.workScheduleDay.findMany({
      where: { workScheduleId: { in: scheduleIds } },
      orderBy: { dayOfWeek: 'asc' },
      select: DAY_SELECT,
    })

    const grouped = new Map()
    for (const row of rows) {
      const list = grouped.get(row.workScheduleId) ?? []
      list.push(row)
      grouped.set(row.workScheduleId, list)
    }

    return grouped
  }

  async function loadShiftNames(db, days) {
    const ids = [...new Set(days.map((day) => day.shiftId).filter((id) => typeof id === 'string'))]
    if (ids.length === 0) return new Map()

    const shifts = await db.shift.findMany({
      where: { id: { in: ids } },
      select: { id: true, code: true, name: true, startTime: true, endTime: true, crossesMidnight: true },
    })

    return new Map(shifts.map((shift) => [shift.id, shift]))
  }

  /** Check that every shift the pattern names exists and is active. */
  async function assertShiftsUsable(db, days) {
    const ids = [...new Set(days.map((day) => day.shiftId).filter((id) => typeof id === 'string'))]
    if (ids.length === 0) return

    const shifts = await db.shift.findMany({
      where: { id: { in: ids }, isActive: true },
      select: { id: true },
    })
    const found = new Set(shifts.map((shift) => shift.id))
    const missing = ids.filter((id) => !found.has(id))

    if (missing.length > 0) {
      throw new ValidationError('Validation failed', [
        { field: 'days', message: `references a shift that is missing or inactive: ${missing.join(', ')}` },
      ])
    }
  }

  async function assertBranchUsable(db, branchId) {
    if (branchId === null || branchId === undefined) return

    const branch = await db.branch.findFirst({
      where: { id: branchId, isActive: true },
      select: { id: true },
    })
    if (branch === null || branch === undefined) {
      throw new ValidationError('Validation failed', [
        { field: 'branchId', message: 'must reference an active branch' },
      ])
    }
  }

  async function present(db, schedules) {
    const days = await loadDays(db, schedules.map((schedule) => schedule.id))
    const flat = [...days.values()].flat()
    const shifts = await loadShiftNames(db, flat)

    return schedules.map((schedule) => ({
      ...schedule,
      days: (days.get(schedule.id) ?? []).map((day) => ({
        ...day,
        shift: day.shiftId === null ? null : (shifts.get(day.shiftId) ?? null),
      })),
    }))
  }

  return {
    async list(query = {}) {
      const db = getDb()
      const { page, pageSize, skip, take, filters, orderBy } = validateScheduleListQuery(query)

      const where = {}
      if (filters.code !== undefined) where.code = filters.code.toUpperCase()
      if (filters.branchId !== undefined) where.branchId = filters.branchId
      if (filters.isActive !== undefined) where.isActive = filters.isActive

      const [rows, total] = await Promise.all([
        db.workSchedule.findMany({ where, orderBy, skip, take, select: SCHEDULE_SELECT }),
        db.workSchedule.count({ where }),
      ])

      return {
        data: await present(db, rows),
        pagination: buildPagination({ page, pageSize }, total),
      }
    },

    async getById(id) {
      const db = getDb()
      const schedule = await db.workSchedule.findFirst({ where: { id }, select: SCHEDULE_SELECT })
      if (schedule === null || schedule === undefined) throw new NotFoundError('Work schedule not found')

      return (await present(db, [schedule]))[0]
    },

    async create(payload = {}, actor = {}) {
      const db = getDb()
      const values = validateSchedulePayload(payload)
      const code = values.code.toUpperCase()

      return db.$transaction(async (tx) => {
        const existing = await tx.workSchedule.findFirst({ where: { code }, select: { id: true } })
        if (existing !== null && existing !== undefined) {
          throw new ConflictError(`Work schedule code ${code} already exists`)
        }

        await assertBranchUsable(tx, values.branchId)
        await assertShiftsUsable(tx, values.days)

        const schedule = await tx.workSchedule.create({
          data: {
            code,
            name: values.name,
            branchId: values.branchId ?? null,
            isActive: values.isActive ?? true,
          },
          select: SCHEDULE_SELECT,
        })

        await tx.workScheduleDay.createMany({
          data: values.days.map((day) => ({
            id: randomUUID(),
            workScheduleId: schedule.id,
            dayOfWeek: day.dayOfWeek,
            shiftId: day.shiftId,
            isWorkingDay: day.isWorkingDay,
          })),
        })

        await audit.record(
          auditEvent({
            actor,
            action: 'CREATE',
            entityId: schedule.id,
            afterData: { code: schedule.code, name: schedule.name, days: values.days },
            changedFields: ['code', 'name', 'days'],
          }),
          { db: tx },
        )

        return (await present(tx, [schedule]))[0]
      })
    },

    async update(id, payload = {}, actor = {}) {
      const db = getDb()
      const values = validateSchedulePayload(payload, { partial: true })

      return db.$transaction(async (tx) => {
        const current = await tx.workSchedule.findFirst({ where: { id }, select: SCHEDULE_SELECT })
        if (current === null || current === undefined) throw new NotFoundError('Work schedule not found')

        let code
        if (values.code !== undefined) {
          code = values.code.toUpperCase()
          const clash = await tx.workSchedule.findFirst({ where: { code }, select: { id: true } })
          if (clash !== null && clash !== undefined && clash.id !== id) {
            throw new ConflictError(`Work schedule code ${code} already exists`)
          }
        }

        if (values.branchId !== undefined) await assertBranchUsable(tx, values.branchId)
        if (values.days !== undefined) await assertShiftsUsable(tx, values.days)

        const schedule = await tx.workSchedule.update({
          where: { id },
          data: {
            ...(code === undefined ? {} : { code }),
            ...(values.name === undefined ? {} : { name: values.name }),
            ...(values.branchId === undefined ? {} : { branchId: values.branchId }),
            ...(values.isActive === undefined ? {} : { isActive: values.isActive }),
          },
          select: SCHEDULE_SELECT,
        })

        if (values.days !== undefined) {
          await tx.workScheduleDay.deleteMany({ where: { workScheduleId: id } })
          await tx.workScheduleDay.createMany({
            data: values.days.map((day) => ({
              id: randomUUID(),
              workScheduleId: id,
              dayOfWeek: day.dayOfWeek,
              shiftId: day.shiftId,
              isWorkingDay: day.isWorkingDay,
            })),
          })
        }

        await audit.record(
          auditEvent({
            actor,
            action: 'UPDATE',
            entityId: id,
            beforeData: current,
            afterData: { code: schedule.code, name: schedule.name },
            changedFields: Object.keys(values),
          }),
          { db: tx },
        )

        return (await present(tx, [schedule]))[0]
      })
    },

    /** Exposed for tests and for the assignment service's validation. */
    validateDays: validateScheduleDays,
  }
}

export const workScheduleService = createWorkScheduleService()
