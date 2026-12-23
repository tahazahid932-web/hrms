import { canAccessEmployee, buildEmployeeScopeFilter } from '../authorization/employeeScope.js'
import { daysBetween } from '../attendance/businessTime.js'
import { lockEmployee, loadEmploymentState } from '../attendance/employmentState.js'
import { buildRecordData } from '../attendance/recordData.js'
import { dateColumnValue, resolveDayPlan } from '../attendance/schedulePlan.js'
import { env } from '../config/env.js'
import { businessToday, isoDateOf } from '../utils/businessDate.js'
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import {
  validateCorrectionListQuery,
  validateCorrectionRequest,
  validateDirectCorrection,
  validateReviewPayload,
} from '../validation/attendance.validation.js'
import { parseIdParam } from '../validation/common.js'
import { buildPagination } from './query.js'
import { auditService as defaultAuditService } from './audit.service.js'
import { NOTIFICATION_CODES, notificationService } from './notification.service.js'
import { RECORD_SELECT } from './attendance.service.js'
import { authorizationService as defaultAuthorization } from './authorization.service.js'

/**
 * Attendance corrections (A7.4).
 *
 * The approved lifecycle is `PENDING → APPROVED | REJECTED | CANCELLED`, and `APPROVED` always means
 * `applied_at` is populated because approval and application commit together. There is no `APPLIED`
 * status and no way to reach one.
 *
 * Four rules shape every method below:
 *
 * 1. **The employee acts for themselves.** Self-service methods receive the employee the middleware
 *    resolved from the session; no identifier in the request can name another employee.
 * 2. **Nobody reviews their own case.** A requester may not approve their own correction, and an
 *    administrator may neither approve a correction about their own record nor edit that record
 *    directly. Both refusals are 403 and say nothing about the record.
 * 3. **The correction window is a policy, not a suggestion.** A request older than the configured
 *    window is refused before anything is written.
 * 4. **Every write is audited in the same transaction.** A failed audit aborts the change.
 */

export const CORRECTION_ENTITY = 'att_attendance_correction'

/**
 * The statuses a requester may withdraw from.
 *
 * Exported because the self-service request list reports whether the withdraw control applies, and
 * that answer must come from the rule `cancel` enforces rather than from a second copy of it.
 */
export const CANCELLABLE_STATUSES = Object.freeze(['PENDING'])

const CORRECTION_SELECT = Object.freeze({
  id: true,
  attendanceRecordId: true,
  requestedByUserId: true,
  requestedClockIn: true,
  requestedClockOut: true,
  requestedStatus: true,
  reason: true,
  status: true,
  reviewedByUserId: true,
  reviewedAt: true,
  reviewComment: true,
  appliedAt: true,
  createdAt: true,
  updatedAt: true,
})

const API_EMPLOYEE_SELECT = Object.freeze({
  id: true,
  employeeNumber: true,
  firstName: true,
  lastName: true,
  branchId: true,
  departmentId: true,
})

export function createAttendanceCorrectionService({
  db: injectedDb,
  audit = defaultAuditService,
  authorization = defaultAuthorization,
  notifications = notificationService,
  clock = () => new Date(),
  windowDays = env.attendance.correctionWindowDays,
} = {}) {
  const getDb = () => injectedDb ?? getPrismaClient()

  function correctionAuditEvent({
    actor,
    action,
    entityId,
    beforeData = null,
    afterData = null,
    changedFields = [],
    reason = null,
  }) {
    return {
      actorType: 'USER',
      actorUserId: actor.userId,
      action,
      module: 'ATTENDANCE',
      entityType: CORRECTION_ENTITY,
      entityId,
      beforeData,
      afterData,
      changedFields,
      reason,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
    }
  }

  function recordAuditEvent({
    actor,
    action,
    entityId,
    beforeData = null,
    afterData = null,
    changedFields = [],
    reason = null,
  }) {
    return {
      actorType: 'USER',
      actorUserId: actor.userId,
      action,
      module: 'ATTENDANCE',
      entityType: 'att_attendance_record',
      entityId,
      beforeData,
      afterData,
      changedFields,
      reason,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
    }
  }

  /**
   * Tell the requester what happened to their correction request (ESS-08).
   *
   * The recipient is the correction's own `requestedByUserId`, which the server wrote when the
   * request was filed. `safeRecord` means a missing inbox row can never fail a decision that has
   * already been audited.
   */
  async function notifyRequester(db, { correction, code, title, body }) {
    if (typeof correction.requestedByUserId !== 'string') return null

    return notifications.safeRecord(db, {
      recipientUserId: correction.requestedByUserId,
      code,
      title,
      body,
      entityId: correction.id,
      target: '/employee/requests/correction',
    })
  }

  async function loadCorrection(db, id) {
    const correction = await db.attendanceCorrection.findFirst({
      where: { id },
      select: CORRECTION_SELECT,
    })
    if (correction === null || correction === undefined) {
      throw new NotFoundError('Correction not found')
    }

    const record = await db.attendanceRecord.findFirst({
      where: { id: correction.attendanceRecordId },
      select: RECORD_SELECT,
    })
    if (record === null || record === undefined) throw new NotFoundError('Correction not found')

    return { correction, record }
  }

  function assertWindow(workDate, now) {
    const age = daysBetween(workDate, businessToday(now))

    if (age < 0) {
      throw new ConflictError('A correction cannot be requested for a future work date')
    }

    if (age > windowDays) {
      throw new ConflictError(
        `A correction must be requested within ${windowDays} calendar days of the work date`,
      )
    }
  }

  /** A correction may not be reviewed by its requester or by the person it is about. */
  function assertNotSelf({ employee, correction, actor }) {
    if (correction.requestedByUserId === actor.userId) {
      throw new ForbiddenError('A correction cannot be reviewed by its requester')
    }

    if (employee.userId !== null && employee.userId === actor.userId) {
      throw new ForbiddenError('Self-approval is not permitted')
    }
  }

  async function withEmployees(db, corrections) {
    const ids = [...new Set(corrections.map((correction) => correction.employeeId).filter(Boolean))]
    const employees =
      ids.length === 0
        ? []
        : await db.employee.findMany({ where: { id: { in: ids } }, select: API_EMPLOYEE_SELECT })
    const byId = new Map(employees.map((employee) => [employee.id, employee]))

    return corrections.map((correction) => ({
      ...correction,
      employee: byId.get(correction.employeeId) ?? null,
    }))
  }

  return {
    /** An employee asks for their own record to be changed. */
    async request({ employee, payload = {}, actor = {} }) {
      const values = validateCorrectionRequest(payload)
      const db = getDb()
      const now = clock()

      assertWindow(values.workDate, now)

      return db.$transaction(async (tx) => {
        const state = await loadEmploymentState(tx, employee.id)

        const record = await tx.attendanceRecord.findFirst({
          where: { employeeId: state.employee.id, workDate: dateColumnValue(values.workDate) },
          select: RECORD_SELECT,
        })
        if (record === null || record === undefined) {
          throw new NotFoundError('Attendance record not found')
        }

        const pending = await tx.attendanceCorrection.findFirst({
          where: { attendanceRecordId: record.id, status: 'PENDING' },
          select: { id: true },
        })
        if (pending !== null && pending !== undefined) {
          throw new ConflictError('A correction for this record is already pending')
        }

        const correction = await tx.attendanceCorrection.create({
          data: {
            attendanceRecordId: record.id,
            requestedByUserId: actor.userId,
            requestedClockIn: values.requestedClockIn ?? null,
            requestedClockOut: values.requestedClockOut ?? null,
            requestedStatus: values.requestedStatus ?? null,
            reason: values.reason,
            status: 'PENDING',
          },
          select: CORRECTION_SELECT,
        })

        await audit.record(
          correctionAuditEvent({
            actor,
            action: 'CREATE',
            entityId: correction.id,
            afterData: {
              attendanceRecordId: record.id,
              workDate: values.workDate,
              status: 'PENDING',
              requestedStatus: correction.requestedStatus,
            },
            changedFields: ['status'],
            reason: values.reason,
          }),
          { db: tx },
        )

        await notifyRequester(tx, {
          correction,
          code: NOTIFICATION_CODES.CORRECTION_SUBMITTED,
          title: 'Attendance correction submitted',
          body: 'Your correction request was submitted and is awaiting a decision.',
        })

        return {
          correction,
          record: {
            id: record.id,
            workDate: record.workDate,
            status: record.status,
            firstClockInAt: record.firstClockInAt,
            lastClockOutAt: record.lastClockOutAt,
          },
        }
      })
    },

    async listMine({ employee, query = {} }) {
      const db = getDb()
      const { filters, orderBy } = validateCorrectionListQuery(query)

      const records = await db.attendanceRecord.findMany({
        where: { employeeId: employee.id },
        select: { id: true, workDate: true, status: true },
      })
      const recordById = new Map(records.map((record) => [record.id, record]))

      const where = { attendanceRecordId: { in: [...recordById.keys()] } }
      if (filters.status !== undefined) where.status = filters.status

      const corrections = await db.attendanceCorrection.findMany({
        where,
        orderBy,
        select: CORRECTION_SELECT,
      })

      return {
        // The approver's account id is dropped: the requester needs the decision and its comment,
        // not another person's identifier. `reviewedAt` and `reviewComment` are kept.
        data: corrections.map(({ reviewedByUserId: _approverUserId, ...correction }) => ({
          ...correction,
          record: recordById.get(correction.attendanceRecordId) ?? null,
        })),
      }
    },

    /** An employee withdraws their own request while it is still pending. */
    async cancel({ employee, id, actor = {} }) {
      parseIdParam(id)
      const db = getDb()
      const now = clock()

      return db.$transaction(async (tx) => {
        const { correction, record } = await loadCorrection(tx, id)

        if (record.employeeId !== employee.id) throw new NotFoundError('Correction not found')
        if (correction.requestedByUserId !== actor.userId) throw new ForbiddenError()
        if (!CANCELLABLE_STATUSES.includes(correction.status)) {
          throw new ConflictError(`Correction is already ${correction.status}`)
        }

        const updated = await tx.attendanceCorrection.update({
          where: { id },
          data: { status: 'CANCELLED' },
          select: CORRECTION_SELECT,
        })

        await audit.record(
          correctionAuditEvent({
            actor,
            action: 'UPDATE',
            entityId: id,
            beforeData: { status: correction.status },
            afterData: { status: 'CANCELLED' },
            changedFields: ['status'],
            reason: 'Cancelled by the requester',
          }),
          { db: tx },
        )

        return { correction: updated, cancelledAt: now }
      })
    },

    /**
     * One correction, and only if it is the caller's own.
     *
     * The authority is the attendance record the correction is about — the same check `cancel`
     * makes — not the requester account, which an administrator may have changed. Another
     * employee's correction is a `404`, like a missing one: the self-service surface does not
     * confirm that an identifier exists.
     */
    async getMine({ employee, id }) {
      const db = getDb()
      const { correction, record } = await loadCorrection(db, id)

      if (record.employeeId !== employee.id) throw new NotFoundError('Correction not found')

      // The reviewer's account id is dropped here for the same reason `listMine` drops it.
      const { reviewedByUserId: _reviewerUserId, ...mine } = correction

      return { correction: mine, record }
    },

    /** The review queue, restricted to the caller's organizational scope. */
    async queue(query = {}, { userId } = {}) {
      const db = getDb()
      const { page, pageSize, skip, take, filters, orderBy } = validateCorrectionListQuery(query)

      const scope = await buildEmployeeScopeFilter(authorization, {
        userId,
        permission: 'attendance.read',
        db,
      })
      if (scope.granted !== true) throw new ForbiddenError()

      const where = { deletedAt: null }
      if (filters.employeeId !== undefined) where.id = filters.employeeId
      if (scope.where !== null) where.AND = [scope.where]

      const employees = await db.employee.findMany({
        where,
        select: { id: true, ...API_EMPLOYEE_SELECT },
      })
      if (employees.length === 0) {
        return { data: [], pagination: buildPagination({ page, pageSize }, 0) }
      }

      const employeeIds = employees.map((employee) => employee.id)
      const records = await db.attendanceRecord.findMany({
        where: { employeeId: { in: employeeIds } },
        select: { id: true, employeeId: true, workDate: true, status: true },
      })
      const recordById = new Map(records.map((record) => [record.id, record]))

      const correctionWhere = { attendanceRecordId: { in: [...recordById.keys()] } }
      if (filters.status !== undefined) correctionWhere.status = filters.status

      const [corrections, total] = await Promise.all([
        db.attendanceCorrection.findMany({
          where: correctionWhere,
          orderBy,
          skip,
          take,
          select: CORRECTION_SELECT,
        }),
        db.attendanceCorrection.count({ where: correctionWhere }),
      ])

      const rows = await withEmployees(
        db,
        corrections.map((correction) => ({
          ...correction,
          employeeId: recordById.get(correction.attendanceRecordId)?.employeeId ?? null,
          record: recordById.get(correction.attendanceRecordId) ?? null,
        })),
      )

      return { data: rows, pagination: buildPagination({ page, pageSize }, total) }
    },

    /**
     * Approve or reject. Approval applies the change to the record in the same transaction that marks
     * the correction `APPROVED`, so `APPROVED` without an applied change cannot be observed.
     */
    async review(id, { decision, payload = {}, actor = {} } = {}) {
      if (decision !== 'approve' && decision !== 'reject') {
        throw new ConflictError('Unknown review decision')
      }

      // A malformed id is the caller's mistake, not a server fault: without this the driver raises on
      // the query and the route answers 500 where every other module answers 400.
      parseIdParam(id)
      const { reviewComment = null } = validateReviewPayload(payload)
      const db = getDb()
      const now = clock()

      return db.$transaction(async (tx) => {
        const { correction, record } = await loadCorrection(tx, id)

        await lockEmployee(tx, record.employeeId)
        const state = await loadEmploymentState(tx, record.employeeId)

        const allowed = await canAccessEmployee(authorization, {
          userId: actor.userId,
          permission: 'attendance.approve',
          employee: state.employee,
          db: tx,
        })
        if (allowed !== true) throw new ForbiddenError()

        assertNotSelf({ employee: state.employee, correction, actor })

        if (correction.status !== 'PENDING') {
          throw new ConflictError(`Correction is already ${correction.status}`)
        }

        if (decision === 'reject') {
          const rejected = await tx.attendanceCorrection.update({
            where: { id },
            data: {
              status: 'REJECTED',
              reviewedAt: now,
              reviewedByUserId: actor.userId,
              reviewComment,
            },
            select: CORRECTION_SELECT,
          })

          await audit.record(
            correctionAuditEvent({
              actor,
              action: 'REJECT',
              entityId: id,
              beforeData: { status: correction.status },
              afterData: { status: 'REJECTED' },
              changedFields: ['status', 'reviewedAt', 'reviewedByUserId'],
              reason: reviewComment,
            }),
            { db: tx },
          )

          await notifyRequester(tx, {
            correction: rejected,
            code: NOTIFICATION_CODES.CORRECTION_REJECTED,
            title: 'Attendance correction rejected',
            body: 'Your correction request was rejected. The attendance record is unchanged.',
          })

          return { correction: rejected, record }
        }

        // Re-read after the lock: a punch committed while the reviewer was deciding must be visible
        // to the derivation rather than silently overwritten.
        const current =
          (await tx.attendanceRecord.findFirst({ where: { id: record.id }, select: RECORD_SELECT })) ??
          record

        const firstClockInAt = correction.requestedClockIn ?? current.firstClockInAt
        const lastClockOutAt = correction.requestedClockOut ?? current.lastClockOutAt

        const plan = await resolveDayPlan(tx, {
          employee: state.employee,
          workDate: isoDateOf(current.workDate),
        })

        const data = buildRecordData({
          plan,
          firstClockInAt,
          lastClockOutAt,
          source: current.source,
          statusOverride: correction.requestedStatus,
          isCorrected: true,
        })

        const updatedRecord = await tx.attendanceRecord.update({
          where: { id: current.id },
          data,
          select: RECORD_SELECT,
        })

        const approved = await tx.attendanceCorrection.update({
          where: { id },
          data: {
            status: 'APPROVED',
            reviewedAt: now,
            reviewedByUserId: actor.userId,
            reviewComment,
            appliedAt: now,
          },
          select: CORRECTION_SELECT,
        })

        await audit.record(
          recordAuditEvent({
            actor,
            action: 'UPDATE',
            entityId: updatedRecord.id,
            beforeData: {
              status: current.status,
              firstClockInAt: current.firstClockInAt,
              lastClockOutAt: current.lastClockOutAt,
              workedMinutes: current.workedMinutes,
            },
            afterData: {
              status: updatedRecord.status,
              firstClockInAt: updatedRecord.firstClockInAt,
              lastClockOutAt: updatedRecord.lastClockOutAt,
              workedMinutes: updatedRecord.workedMinutes,
            },
            changedFields: ['status', 'firstClockInAt', 'lastClockOutAt', 'workedMinutes'],
            reason: correction.reason,
          }),
          { db: tx },
        )

        await audit.record(
          correctionAuditEvent({
            actor,
            action: 'APPROVE',
            entityId: id,
            beforeData: { status: correction.status },
            afterData: { status: 'APPROVED', appliedAt: now },
            changedFields: ['status', 'reviewedAt', 'reviewedByUserId', 'appliedAt'],
            reason: correction.reason,
          }),
          { db: tx },
        )

        await notifyRequester(tx, {
          correction: approved,
          code: NOTIFICATION_CODES.CORRECTION_APPROVED,
          title: 'Attendance correction approved',
          body: 'Your correction request was approved and the attendance record was updated.',
        })

        return { correction: approved, record: updatedRecord }
      })
    },

    /**
     * An administrator edits a record directly.
     *
     * The edit is recorded as an already-applied correction whose requester and reviewer are the same
     * administrator: the record's history stays a list of completed changes, and the audit trail names
     * the person who made it.
     */
    async directEdit(recordId, payload = {}, actor = {}) {
      parseIdParam(recordId)
      const values = validateDirectCorrection(payload)
      const db = getDb()
      const now = clock()

      return db.$transaction(async (tx) => {
        const existing = await tx.attendanceRecord.findFirst({
          where: { id: recordId },
          select: RECORD_SELECT,
        })
        if (existing === null || existing === undefined) {
          throw new NotFoundError('Attendance record not found')
        }

        await lockEmployee(tx, existing.employeeId)
        const state = await loadEmploymentState(tx, existing.employeeId)

        const allowed = await canAccessEmployee(authorization, {
          userId: actor.userId,
          permission: 'attendance.update',
          employee: state.employee,
          db: tx,
        })
        if (allowed !== true) throw new ForbiddenError()

        if (state.employee.userId !== null && state.employee.userId === actor.userId) {
          throw new ForbiddenError('An administrator cannot edit their own attendance record')
        }

        const current =
          (await tx.attendanceRecord.findFirst({ where: { id: recordId }, select: RECORD_SELECT })) ??
          existing

        const firstClockInAt = Object.hasOwn(values, 'firstClockInAt')
          ? values.firstClockInAt
          : current.firstClockInAt
        const lastClockOutAt = Object.hasOwn(values, 'lastClockOutAt')
          ? values.lastClockOutAt
          : current.lastClockOutAt

        const plan = await resolveDayPlan(tx, {
          employee: state.employee,
          workDate: isoDateOf(current.workDate),
        })

        const data = buildRecordData({
          plan,
          firstClockInAt,
          lastClockOutAt,
          source: current.source,
          statusOverride: values.status ?? null,
          isCorrected: true,
        })

        const updatedRecord = await tx.attendanceRecord.update({
          where: { id: recordId },
          data,
          select: RECORD_SELECT,
        })

        const correction = await tx.attendanceCorrection.create({
          data: {
            attendanceRecordId: recordId,
            requestedByUserId: actor.userId,
            requestedClockIn: data.firstClockInAt,
            requestedClockOut: data.lastClockOutAt,
            requestedStatus: data.status,
            reason: values.reason,
            status: 'APPROVED',
            reviewedByUserId: actor.userId,
            reviewedAt: now,
            reviewComment: 'Direct administrative correction',
            appliedAt: now,
          },
          select: CORRECTION_SELECT,
        })

        await audit.record(
          recordAuditEvent({
            actor,
            action: 'UPDATE',
            entityId: recordId,
            beforeData: {
              status: current.status,
              firstClockInAt: current.firstClockInAt,
              lastClockOutAt: current.lastClockOutAt,
              workedMinutes: current.workedMinutes,
            },
            afterData: {
              status: updatedRecord.status,
              firstClockInAt: updatedRecord.firstClockInAt,
              lastClockOutAt: updatedRecord.lastClockOutAt,
              workedMinutes: updatedRecord.workedMinutes,
            },
            changedFields: ['status', 'firstClockInAt', 'lastClockOutAt', 'workedMinutes'],
            reason: values.reason,
          }),
          { db: tx },
        )

        await audit.record(
          correctionAuditEvent({
            actor,
            action: 'CREATE',
            entityId: correction.id,
            afterData: { status: 'APPROVED', attendanceRecordId: recordId },
            changedFields: ['status', 'appliedAt'],
            reason: values.reason,
          }),
          { db: tx },
        )

        return { correction, record: updatedRecord }
      })
    },
  }
}

export const attendanceCorrectionService = createAttendanceCorrectionService()
