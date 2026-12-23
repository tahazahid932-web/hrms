import { ConflictError, NotFoundError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { buildPagination } from './query.js'
import {
  assertShiftWindow,
  validateShiftListQuery,
  validateShiftPayload,
} from '../validation/schedule.validation.js'
import { auditService as defaultAuditService } from './audit.service.js'

/**
 * Shift configuration (A7.6).
 *
 * A shift is reference data, but it is reference data that attendance derivation trusts: its break
 * and grace decide minutes and lateness. Two rules therefore apply on every write:
 *
 * - `crossesMidnight` must agree with the two times, checked against the merged values on update as
 *   well as on create, so a PATCH cannot produce a window that contradicts its flag.
 * - A code is unique. The duplicate is reported as a 409 with the field named, rather than as a
 *   driver error from the unique index.
 */

export const SHIFT_SELECT = Object.freeze({
  id: true,
  code: true,
  name: true,
  startTime: true,
  endTime: true,
  crossesMidnight: true,
  breakMinutes: true,
  graceMinutes: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
})

export function createShiftService({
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
      entityType: 'att_shift',
      entityId,
      beforeData,
      afterData,
      changedFields,
      reason: null,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
    }
  }

  return {
    async list(query = {}) {
      const db = getDb()
      const { page, pageSize, skip, take, filters, orderBy } = validateShiftListQuery(query)

      const where = {}
      if (filters.code !== undefined) where.code = filters.code.toUpperCase()
      if (filters.isActive !== undefined) where.isActive = filters.isActive

      const [data, total] = await Promise.all([
        db.shift.findMany({ where, orderBy, skip, take, select: SHIFT_SELECT }),
        db.shift.count({ where }),
      ])

      return { data, pagination: buildPagination({ page, pageSize }, total) }
    },

    async getById(id) {
      const db = getDb()
      const shift = await db.shift.findFirst({ where: { id }, select: SHIFT_SELECT })
      if (shift === null || shift === undefined) throw new NotFoundError('Shift not found')

      return shift
    },

    async create(payload = {}, actor = {}) {
      const db = getDb()
      const values = validateShiftPayload(payload)
      const code = values.code.toUpperCase()

      return db.$transaction(async (tx) => {
        const existing = await tx.shift.findFirst({ where: { code }, select: { id: true } })
        if (existing !== null && existing !== undefined) {
          throw new ConflictError(`Shift code ${code} already exists`)
        }

        const shift = await tx.shift.create({
          data: {
            code,
            name: values.name,
            startTime: values.startTime,
            endTime: values.endTime,
            crossesMidnight: values.crossesMidnight ?? false,
            breakMinutes: values.breakMinutes ?? 0,
            graceMinutes: values.graceMinutes ?? 0,
            isActive: values.isActive ?? true,
          },
          select: SHIFT_SELECT,
        })

        await audit.record(
          auditEvent({
            actor,
            action: 'CREATE',
            entityId: shift.id,
            afterData: { code: shift.code, name: shift.name, crossesMidnight: shift.crossesMidnight },
            changedFields: ['code', 'name', 'startTime', 'endTime'],
          }),
          { db: tx },
        )

        return shift
      })
    },

    async update(id, payload = {}, actor = {}) {
      const db = getDb()
      const values = validateShiftPayload(payload, { partial: true })

      return db.$transaction(async (tx) => {
        const current = await tx.shift.findFirst({ where: { id }, select: SHIFT_SELECT })
        if (current === null || current === undefined) throw new NotFoundError('Shift not found')

        const merged = {
          startTime: values.startTime ?? current.startTime,
          endTime: values.endTime ?? current.endTime,
          crossesMidnight: values.crossesMidnight ?? current.crossesMidnight,
        }
        assertShiftWindow(merged)

        let code
        if (values.code !== undefined) {
          code = values.code.toUpperCase()
          const clash = await tx.shift.findFirst({ where: { code }, select: { id: true } })
          if (clash !== null && clash !== undefined && clash.id !== id) {
            throw new ConflictError(`Shift code ${code} already exists`)
          }
        }

        const shift = await tx.shift.update({
          where: { id },
          data: {
            ...(code === undefined ? {} : { code }),
            ...(values.name === undefined ? {} : { name: values.name }),
            ...(values.startTime === undefined ? {} : { startTime: values.startTime }),
            ...(values.endTime === undefined ? {} : { endTime: values.endTime }),
            ...(values.crossesMidnight === undefined ? {} : { crossesMidnight: values.crossesMidnight }),
            ...(values.breakMinutes === undefined ? {} : { breakMinutes: values.breakMinutes }),
            ...(values.graceMinutes === undefined ? {} : { graceMinutes: values.graceMinutes }),
            ...(values.isActive === undefined ? {} : { isActive: values.isActive }),
          },
          select: SHIFT_SELECT,
        })

        await audit.record(
          auditEvent({
            actor,
            action: 'UPDATE',
            entityId: id,
            beforeData: current,
            afterData: shift,
            changedFields: Object.keys(values),
          }),
          { db: tx },
        )

        return shift
      })
    },
  }
}

export const shiftService = createShiftService()
