import { canAccessEmployee } from '../authorization/employeeScope.js'
import { loadEmploymentState } from '../attendance/employmentState.js'
import { ForbiddenError, NotFoundError, ValidationError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import {
  validateAssignmentClosePayload,
  validateAssignmentPayload,
} from '../validation/schedule.validation.js'
import { auditService as defaultAuditService } from './audit.service.js'
import { authorizationService as defaultAuthorization } from './authorization.service.js'

/**
 * Schedule assignments (A7.6): which pattern an employee follows, and from when.
 *
 * Assignments are effective-dated and must not overlap. The database enforces that with an exclusion
 * constraint (`att_schedule_assignment_no_overlap`, `btree_gist`); the service checks the same rule
 * first so the common mistake is a 409 that explains itself, while the constraint remains the
 * authority under concurrency. Overlap is evaluated in the service rather than as a query because
 * "open-ended" is an interval, not a date.
 */

export const ASSIGNMENT_SELECT = Object.freeze({
  id: true,
  employeeId: true,
  workScheduleId: true,
  effectiveFrom: true,
  effectiveTo: true,
  assignedByUserId: true,
  createdAt: true,
  updatedAt: true,
})

function overlaps(left, right) {
  const leftEnd = left.effectiveTo === null ? Infinity : left.effectiveTo.getTime()
  const rightEnd = right.effectiveTo === null ? Infinity : right.effectiveTo.getTime()

  return left.effectiveFrom.getTime() <= rightEnd && right.effectiveFrom.getTime() <= leftEnd
}

export function createScheduleAssignmentService({
  db: injectedDb,
  audit = defaultAuditService,
  authorization = defaultAuthorization,
} = {}) {
  const getDb = () => injectedDb ?? getPrismaClient()

  function auditEvent({ actor, action, entityId, beforeData = null, afterData = null, changedFields = [] }) {
    return {
      actorType: 'USER',
      actorUserId: actor.userId,
      action,
      module: 'ATTENDANCE',
      entityType: 'att_schedule_assignment',
      entityId,
      beforeData,
      afterData,
      changedFields,
      reason: null,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
    }
  }

  async function loadAssignment(db, id) {
    const assignment = await db.scheduleAssignment.findFirst({
      where: { id },
      select: ASSIGNMENT_SELECT,
    })
    if (assignment === null || assignment === undefined) {
      throw new NotFoundError('Schedule assignment not found')
    }

    return assignment
  }

  async function assertScheduleUsable(db, workScheduleId) {
    const schedule = await db.workSchedule.findFirst({
      where: { id: workScheduleId, isActive: true },
      select: { id: true },
    })
    if (schedule === null || schedule === undefined) {
      throw new ValidationError('Validation failed', [
        { field: 'workScheduleId', message: 'must reference an active work schedule' },
      ])
    }
  }

  return {
    async list({ employeeId } = {}, { userId } = {}) {
      const db = getDb()
      const { employee } = await loadEmploymentState(db, employeeId)

      const allowed = await canAccessEmployee(authorization, {
        userId,
        permission: 'attendance.read',
        employee,
        db,
      })
      if (allowed !== true) throw new ForbiddenError()

      const rows = await db.scheduleAssignment.findMany({
        where: { employeeId },
        orderBy: { effectiveFrom: 'desc' },
        select: ASSIGNMENT_SELECT,
      })

      const scheduleIds = [...new Set(rows.map((row) => row.workScheduleId))]
      const schedules =
        scheduleIds.length === 0
          ? []
          : await db.workSchedule.findMany({
              where: { id: { in: scheduleIds } },
              select: { id: true, code: true, name: true },
            })
      const byId = new Map(schedules.map((schedule) => [schedule.id, schedule]))

      return {
        data: rows.map((row) => ({ ...row, workSchedule: byId.get(row.workScheduleId) ?? null })),
      }
    },

    async create(payload = {}, actor = {}) {
      const db = getDb()
      const values = validateAssignmentPayload(payload)

      return db.$transaction(async (tx) => {
        const { employee } = await loadEmploymentState(tx, values.employeeId)

        const allowed = await canAccessEmployee(authorization, {
          userId: actor.userId,
          permission: 'schedule.assign',
          employee,
          db: tx,
        })
        if (allowed !== true) throw new ForbiddenError()

        await assertScheduleUsable(tx, values.workScheduleId)

        const candidate = {
          effectiveFrom: values.effectiveFrom,
          effectiveTo: values.effectiveTo ?? null,
        }
        const existing = await tx.scheduleAssignment.findMany({
          where: { employeeId: values.employeeId },
          select: ASSIGNMENT_SELECT,
        })
        const clash = existing.find((row) => overlaps(candidate, row))
        if (clash !== undefined) {
          throw new ValidationError('Validation failed', [
            {
              field: 'effectiveFrom',
              message: `overlaps the assignment that runs from ${clash.effectiveFrom.toISOString().slice(0, 10)}`,
            },
          ])
        }

        const assignment = await tx.scheduleAssignment.create({
          data: {
            employeeId: values.employeeId,
            workScheduleId: values.workScheduleId,
            effectiveFrom: values.effectiveFrom,
            effectiveTo: values.effectiveTo ?? null,
            assignedByUserId: actor.userId,
          },
          select: ASSIGNMENT_SELECT,
        })

        await audit.record(
          auditEvent({
            actor,
            action: 'ASSIGN',
            entityId: assignment.id,
            afterData: {
              employeeId: assignment.employeeId,
              workScheduleId: assignment.workScheduleId,
              effectiveFrom: assignment.effectiveFrom,
            },
            changedFields: ['employeeId', 'workScheduleId', 'effectiveFrom'],
          }),
          { db: tx },
        )

        return assignment
      })
    },

    /** End an assignment by setting its last effective date. */
    async close(id, payload = {}, actor = {}) {
      const db = getDb()
      const values = validateAssignmentClosePayload(payload)

      return db.$transaction(async (tx) => {
        const current = await loadAssignment(tx, id)
        const { employee } = await loadEmploymentState(tx, current.employeeId)

        const allowed = await canAccessEmployee(authorization, {
          userId: actor.userId,
          permission: 'schedule.assign',
          employee,
          db: tx,
        })
        if (allowed !== true) throw new ForbiddenError()

        if (values.effectiveTo.getTime() < current.effectiveFrom.getTime()) {
          throw new ValidationError('Validation failed', [
            { field: 'effectiveTo', message: 'must not be before the assignment start' },
          ])
        }

        const assignment = await tx.scheduleAssignment.update({
          where: { id },
          data: { effectiveTo: values.effectiveTo },
          select: ASSIGNMENT_SELECT,
        })

        await audit.record(
          auditEvent({
            actor,
            action: 'UPDATE',
            entityId: id,
            beforeData: { effectiveTo: current.effectiveTo },
            afterData: { effectiveTo: assignment.effectiveTo },
            changedFields: ['effectiveTo'],
          }),
          { db: tx },
        )

        return assignment
      })
    },
  }
}

export const scheduleAssignmentService = createScheduleAssignmentService()
