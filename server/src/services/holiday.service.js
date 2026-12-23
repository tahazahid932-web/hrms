import { NotFoundError, ValidationError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { buildPagination } from './query.js'
import { validateHolidayListQuery, validateHolidayPayload } from '../validation/schedule.validation.js'
import { auditService as defaultAuditService } from './audit.service.js'

/**
 * Holidays (A7.6).
 *
 * `isRecurringAnnually` is stored, not interpreted: attendance resolution matches a holiday on its
 * exact date, and a recurring holiday for a later year is a provisioning concern, not something the
 * attendance query guesses. A branch-specific holiday applies only to that branch; `branchId: null`
 * is organisation-wide.
 */

export const HOLIDAY_SELECT = Object.freeze({
  id: true,
  name: true,
  holidayDate: true,
  holidayType: true,
  branchId: true,
  isRecurringAnnually: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
})

export function createHolidayService({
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
      entityType: 'holiday',
      entityId,
      beforeData,
      afterData,
      changedFields,
      reason: null,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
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

  return {
    async list(query = {}) {
      const db = getDb()
      const { page, pageSize, skip, take, filters, orderBy } = validateHolidayListQuery(query)

      const where = {}
      if (filters.holidayType !== undefined) where.holidayType = filters.holidayType
      if (filters.isActive !== undefined) where.isActive = filters.isActive
      if (filters.branchId !== undefined) {
        // A branch's calendar is its own holidays plus the organisation-wide ones.
        where.OR = [{ branchId: null }, { branchId: filters.branchId }]
      }

      const [data, total] = await Promise.all([
        db.holiday.findMany({ where, orderBy, skip, take, select: HOLIDAY_SELECT }),
        db.holiday.count({ where }),
      ])

      return { data, pagination: buildPagination({ page, pageSize }, total) }
    },

    async create(payload = {}, actor = {}) {
      const db = getDb()
      const values = validateHolidayPayload(payload)

      return db.$transaction(async (tx) => {
        await assertBranchUsable(tx, values.branchId)

        const holiday = await tx.holiday.create({
          data: {
            name: values.name,
            holidayDate: values.holidayDate,
            holidayType: values.holidayType,
            branchId: values.branchId ?? null,
            isRecurringAnnually: values.isRecurringAnnually ?? false,
            isActive: values.isActive ?? true,
          },
          select: HOLIDAY_SELECT,
        })

        await audit.record(
          auditEvent({
            actor,
            action: 'CREATE',
            entityId: holiday.id,
            afterData: { name: holiday.name, holidayDate: holiday.holidayDate },
            changedFields: ['name', 'holidayDate', 'holidayType'],
          }),
          { db: tx },
        )

        return holiday
      })
    },

    async update(id, payload = {}, actor = {}) {
      const db = getDb()
      const values = validateHolidayPayload(payload, { partial: true })

      return db.$transaction(async (tx) => {
        const current = await tx.holiday.findFirst({ where: { id }, select: HOLIDAY_SELECT })
        if (current === null || current === undefined) throw new NotFoundError('Holiday not found')

        if (values.branchId !== undefined) await assertBranchUsable(tx, values.branchId)

        const holiday = await tx.holiday.update({
          where: { id },
          data: {
            ...(values.name === undefined ? {} : { name: values.name }),
            ...(values.holidayDate === undefined ? {} : { holidayDate: values.holidayDate }),
            ...(values.holidayType === undefined ? {} : { holidayType: values.holidayType }),
            ...(values.branchId === undefined ? {} : { branchId: values.branchId }),
            ...(values.isRecurringAnnually === undefined ? {} : { isRecurringAnnually: values.isRecurringAnnually }),
            ...(values.isActive === undefined ? {} : { isActive: values.isActive }),
          },
          select: HOLIDAY_SELECT,
        })

        await audit.record(
          auditEvent({
            actor,
            action: 'UPDATE',
            entityId: id,
            beforeData: current,
            afterData: holiday,
            changedFields: Object.keys(values),
          }),
          { db: tx },
        )

        return holiday
      })
    },
  }
}

export const holidayService = createHolidayService()
