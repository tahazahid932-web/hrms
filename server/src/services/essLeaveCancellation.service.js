import { ConflictError, ForbiddenError, NotFoundError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { businessToday, isoDateOf } from '../utils/businessDate.js'
import { createAuditService } from './audit.service.js'
import { authorizationService } from './authorization.service.js'
import { leaveService } from './leave.service.js'
import { NOTIFICATION_CODES, notificationService } from './notification.service.js'
import { buildEmployeeScopeFilter, canAccessEmployee, isRowWithinScope } from '../authorization/employeeScope.js'
import { buildPagination } from './query.js'
import {
  CANCELLATION_STATUS,
  REASON_MAX,
  REASON_MIN,
  parseCancellationDecision,
  parseCancellationId,
  parseCancellationListQuery,
  parseCancellationPayload,
} from '../validation/leaveCancellation.validation.js'

/**
 * Approved-leave cancellation requests (ESS-09).
 *
 * ### Why the employee cannot cancel, and what this adds instead
 *
 * `POST /leave/requests/:id/cancel` is an administrative operation: it needs `leave.update`, it
 * releases the day rows, it recomputes the ledger and it notifies the employee. An employee holding
 * no grant must not reach it, and giving them one would hand them every cancellation in their
 * department. A leave cancelled after approval is also an HR decision — a balance was consumed, an
 * attendance projection was created and a team plan may depend on it.
 *
 * So the employee files a *request*: this row records what they asked and why. Nothing about the
 * leave application changes at submission. An authorised reviewer approves or rejects it, and only
 * an approval runs the real cancellation — in the same transaction, through
 * `leaveService.cancelWithin`, so the ledger, the attendance release, the audit trail and the
 * employee's notification are the ones the administrative path already produces.
 *
 * ### Ownership and authorisation
 *
 * The employee half resolves the employee from the session (`requireOwnEmployee`) and filters every
 * query by `employeeId`: an application or request belonging to somebody else is a `404`, never a
 * `403`, so a probe cannot confirm that the row exists. The review half proves `leave.update` — the
 * same grant the direct cancellation needs — against the employee the request belongs to, so a
 * departmental reviewer cannot decide outside their scope and nobody decides their own request.
 *
 * ### Idempotency
 *
 * Two rows of defence against a double decision. The request row is locked and must still be
 * `PENDING`, and the cancellation itself is a conditional update on the application's observed
 * status. A second approval of the same request therefore finds a decided request (`409`), and a
 * racing approval of the same leave finds the balance already restored (`409`). Neither can restore
 * a balance twice, because the ledger is only ever recomputed from the application's own status.
 */

const AUDIT_MODULE = 'LEAVE'
const AUDIT_ENTITY = 'leave_cancellation_request'
const REVIEW_PERMISSION = 'leave.update'

/** Fields of the leave application this module reads. Kept narrow: it never writes the leave. */
const APPLICATION_SELECT = Object.freeze({
  id: true,
  applicationNumber: true,
  employeeId: true,
  leaveTypeId: true,
  startDate: true,
  endDate: true,
  totalDays: true,
  status: true,
  cancelledAt: true,
  leaveType: { select: { code: true, name: true } },
})

const CANCELLATION_SELECT = Object.freeze({
  id: true,
  leaveApplicationId: true,
  employeeId: true,
  reason: true,
  status: true,
  submittedAt: true,
  decidedAt: true,
  decisionComment: true,
  withdrawnAt: true,
})

const EMPLOYEE_SCOPE_SELECT = Object.freeze({
  id: true,
  branchId: true,
  departmentId: true,
  userId: true,
})

function toLeave(application) {
  if (application === null || application === undefined) return null

  return {
    id: application.id,
    applicationNumber: application.applicationNumber,
    startDate: isoDateOf(application.startDate),
    endDate: isoDateOf(application.endDate),
    totalDays: application.totalDays === null || application.totalDays === undefined
      ? null
      : Number(application.totalDays),
    status: application.status,
    leaveType:
      application.leaveType === null || application.leaveType === undefined
        ? null
        : { code: application.leaveType.code, name: application.leaveType.name },
  }
}

/**
 * The employee-facing projection.
 *
 * There is no `decidedByUserId` and no `employeeId` here. Who decided is HR's record, not the
 * employee's business, and the employee already knows which employee they are.
 */
function toCancellation(row, application) {
  return {
    id: row.id,
    status: row.status,
    reason: row.reason,
    submittedAt: isoOrNull(row.submittedAt),
    decidedAt: isoOrNull(row.decidedAt),
    decisionComment: row.decisionComment ?? null,
    withdrawnAt: isoOrNull(row.withdrawnAt),
    isOpen: row.status === CANCELLATION_STATUS.PENDING,
    leave: toLeave(application),
  }
}

function isoOrNull(value) {
  if (value === null || value === undefined) return null
  return value instanceof Date ? value.toISOString() : value
}

/** The employee-facing reason a leave cannot be cancelled through this workflow, or `null`. */
function ineligibilityOf(application, today) {
  if (application.status === 'CANCELLED') return 'This leave has already been cancelled'
  if (application.status !== 'APPROVED') return 'Only an approved leave can be cancelled through a request'
  if (isoDateOf(application.endDate) < today) return 'This leave has already ended'
  return null
}

export function createEssLeaveCancellationService({
  getDb = getPrismaClient,
  leave = leaveService,
  auditService = createAuditService(),
  notifications = notificationService,
  authorization = authorizationService,
  now = () => new Date(),
  today = () => businessToday(now()),
} = {}) {
  /** Load one of the caller's own approved applications, with the status a decision needs. */
  async function loadOwnedApplication(db, { employeeId, applicationId }) {
    return db.leaveApplication.findFirst({
      // Ownership is part of the lookup: another employee's application is indistinguishable from
      // one that does not exist.
      where: { id: applicationId, employeeId },
      select: APPLICATION_SELECT,
    })
  }

  async function pendingRequestFor(db, { leaveApplicationId }) {
    return db.leaveCancellationRequest.findFirst({
      where: { leaveApplicationId, status: CANCELLATION_STATUS.PENDING },
      select: { id: true },
    })
  }

  /**
   * The approved applications the employee may ask to cancel.
   *
   * "Eligible" is deliberately narrow: the leave is approved, it has not ended, and no cancellation
   * request is already waiting on it. The screen lists exactly what this returns, so the form cannot
   * offer a leave the submission would refuse.
   */
  async function eligible({ employee }) {
    if (employee === null || employee === undefined || typeof employee.id !== 'string') throw new ForbiddenError()

    const db = getDb()
    const todayIso = today()

    const applications = await db.leaveApplication.findMany({
      where: {
        employeeId: employee.id,
        status: 'APPROVED',
        endDate: { gte: startOfDay(todayIso) },
      },
      select: APPLICATION_SELECT,
      orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
      take: 100,
    })

    const pending = await db.leaveCancellationRequest.findMany({
      where: {
        employeeId: employee.id,
        status: CANCELLATION_STATUS.PENDING,
        leaveApplicationId: { in: applications.map((row) => row.id) },
      },
      select: { id: true, leaveApplicationId: true },
    })

    const pendingByApplication = new Map(pending.map((row) => [row.leaveApplicationId, row.id]))

    return {
      leaves: applications.map((row) => {
        const unavailable = ineligibilityOf(row, todayIso)
        const pendingRequestId = pendingByApplication.get(row.id) ?? null

        return {
          ...toLeave(row),
          canRequestCancellation: unavailable === null && pendingRequestId === null,
          reasonUnavailable: unavailable,
          pendingRequestId,
        }
      }),
      limits: { reasonMinLength: REASON_MIN, reasonMaxLength: REASON_MAX },
    }
  }

  /** The caller's own cancellation requests, newest first. */
  async function listMine({ employee, query = {} }) {
    if (employee === null || employee === undefined || typeof employee.id !== 'string') throw new ForbiddenError()

    const db = getDb()
    const parsed = parseCancellationListQuery(query)
    const where = { employeeId: employee.id }
    if (parsed.filters.status !== undefined) where.status = parsed.filters.status

    const total = await db.leaveCancellationRequest.count({ where })
    const rows = await db.leaveCancellationRequest.findMany({
      where,
      select: CANCELLATION_SELECT,
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      skip: parsed.skip,
      take: parsed.take,
    })

    const applications = await loadApplications(
      db,
      rows.map((row) => row.leaveApplicationId),
    )

    return {
      requests: rows.map((row) => toCancellation(row, applications.get(row.leaveApplicationId) ?? null)),
      pagination: {
        ...buildPagination({ page: parsed.page, pageSize: parsed.pageSize }, total),
        hasNextPage: parsed.page * parsed.pageSize < total,
        hasPreviousPage: parsed.page > 1,
      },
    }
  }

  async function loadApplications(db, ids) {
    const unique = [...new Set(ids)]
    if (unique.length === 0) return new Map()

    const rows = await db.leaveApplication.findMany({
      where: { id: { in: unique } },
      select: APPLICATION_SELECT,
    })

    return new Map(rows.map((row) => [row.id, row]))
  }

  /** One of the caller's own requests. Anybody else's is missing, not forbidden. */
  async function getMine({ employee, id }) {
    if (employee === null || employee === undefined || typeof employee.id !== 'string') throw new ForbiddenError()

    const db = getDb()
    const requestId = parseCancellationId(id)

    const row = await db.leaveCancellationRequest.findFirst({
      where: { id: requestId, employeeId: employee.id },
      select: CANCELLATION_SELECT,
    })

    if (row === null || row === undefined) throw new NotFoundError('Cancellation request not found')

    const application = await loadOwnedApplication(db, { employeeId: employee.id, applicationId: row.leaveApplicationId })

    return toCancellation(row, application)
  }

  /**
   * File a cancellation request.
   *
   * The application row is locked before it is read, so the eligibility answer cannot be overtaken
   * by a cancellation that commits between the check and the insert. The partial unique index on
   * `status = 'PENDING'` backs the duplicate check up at the database.
   */
  async function submit({ employee, user, payload, ipAddress = null, userAgent = null }) {
    if (employee === null || employee === undefined || typeof employee.id !== 'string') throw new ForbiddenError()
    if (user === null || user === undefined || typeof user.id !== 'string') throw new ForbiddenError()

    const values = parseCancellationPayload(payload)
    const db = getDb()

    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM leave_application WHERE id = ${values.leaveApplicationId}::uuid FOR UPDATE`

      const application = await loadOwnedApplication(tx, {
        employeeId: employee.id,
        applicationId: values.leaveApplicationId,
      })

      if (application === null || application === undefined) throw new NotFoundError('Leave application not found')

      const unavailable = ineligibilityOf(application, today())
      if (unavailable !== null) throw new ConflictError(unavailable, { status: application.status })

      const outstanding = await pendingRequestFor(tx, { leaveApplicationId: application.id })
      if (outstanding !== null && outstanding !== undefined) {
        throw new ConflictError('A cancellation request for this leave is already awaiting a decision', {
          requestId: outstanding.id,
        })
      }

      const created = await tx.leaveCancellationRequest.create({
        data: {
          leaveApplicationId: application.id,
          employeeId: employee.id,
          reason: values.reason,
          status: CANCELLATION_STATUS.PENDING,
          requestedByUserId: user.id,
          submittedAt: now(),
        },
        select: CANCELLATION_SELECT,
      })

      await auditService.record(
        {
          actorType: 'USER',
          actorUserId: user.id,
          action: 'CREATE',
          module: AUDIT_MODULE,
          entityType: AUDIT_ENTITY,
          entityId: created.id,
          afterData: {
            leaveApplicationId: application.id,
            status: created.status,
            reason: created.reason,
          },
          changedFields: ['leaveApplicationId', 'reason', 'status'],
          reason: `Leave cancellation requested for ${application.applicationNumber}`,
          ipAddress,
          userAgent,
        },
        { db: tx },
      )

      await notifications.safeRecord(tx, {
        recipientUserId: user.id,
        code: NOTIFICATION_CODES.LEAVE_CANCELLATION_SUBMITTED,
        title: 'Cancellation request submitted',
        body: `Your request to cancel ${application.applicationNumber} is awaiting a decision.`,
        entityId: created.id,
        target: '/employee/leave/cancellations',
      })

      return toCancellation(created, application)
    })
  }

  /**
   * Withdraw a pending request. Only the employee who filed it may, and only while it is pending.
   *
   * A `PENDING` claim rather than a blind update: a withdrawal that raced an approval must not mark
   * an approved request withdrawn, and the reviewer must never see a row that changed underneath
   * their decision.
   */
  async function withdraw({ employee, user, id, ipAddress = null, userAgent = null }) {
    if (employee === null || employee === undefined || typeof employee.id !== 'string') throw new ForbiddenError()
    if (user === null || user === undefined || typeof user.id !== 'string') throw new ForbiddenError()

    const requestId = parseCancellationId(id)
    const db = getDb()

    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM ess_leave_cancellation_request WHERE id = ${requestId}::uuid FOR UPDATE`

      const row = await tx.leaveCancellationRequest.findFirst({
        where: { id: requestId, employeeId: employee.id },
        select: CANCELLATION_SELECT,
      })

      if (row === null || row === undefined) throw new NotFoundError('Cancellation request not found')

      if (row.status !== CANCELLATION_STATUS.PENDING) {
        throw new ConflictError('Only a pending request can be withdrawn', { status: row.status })
      }

      const withdrawnAt = now()
      const claimed = await tx.leaveCancellationRequest.updateMany({
        where: { id: row.id, status: CANCELLATION_STATUS.PENDING },
        data: { status: CANCELLATION_STATUS.WITHDRAWN, withdrawnAt },
      })

      if (claimed.count !== 1) {
        throw new ConflictError('The request changed while it was being withdrawn', { status: row.status })
      }

      const updated = await tx.leaveCancellationRequest.findFirst({
        where: { id: row.id },
        select: CANCELLATION_SELECT,
      })

      await auditService.record(
        {
          actorType: 'USER',
          actorUserId: user.id,
          action: 'UPDATE',
          module: AUDIT_MODULE,
          entityType: AUDIT_ENTITY,
          entityId: row.id,
          beforeData: { status: row.status },
          afterData: { status: updated.status, withdrawnAt },
          changedFields: ['status', 'withdrawnAt'],
          reason: 'Cancellation request withdrawn by the employee',
          ipAddress,
          userAgent,
        },
        { db: tx },
      )

      const application = await loadOwnedApplication(tx, {
        employeeId: employee.id,
        applicationId: row.leaveApplicationId,
      })

      return toCancellation(updated, application)
    })
  }

  /**
   * The reviewer's queue.
   *
   * `leave.update` decides who may act: it is the grant the administrative cancellation needs, so a
   * reviewer of a cancellation can always carry it out. The scope filter is applied to the request's
   * employee, and every row is re-checked after the query so a quirk in the filter cannot widen the
   * page.
   */
  async function listForReview({ user, query = {} }) {
    if (user === null || user === undefined || typeof user.id !== 'string') throw new ForbiddenError()

    const db = getDb()
    const parsed = parseCancellationListQuery(query)
    const scope = await buildEmployeeScopeFilter(authorization, {
      userId: user.id,
      permission: REVIEW_PERMISSION,
      db,
    })

    if (scope.granted !== true) throw new ForbiddenError()

    const where = {}
    if (parsed.filters.status !== undefined) where.status = parsed.filters.status
    if (scope.global !== true) where.employee = scope.where

    const total = await db.leaveCancellationRequest.count({ where })
    const rows = await db.leaveCancellationRequest.findMany({
      where,
      select: {
        ...CANCELLATION_SELECT,
        requestedByUserId: true,
        decidedByUserId: true,
        employee: { select: EMPLOYEE_SCOPE_SELECT },
      },
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      skip: parsed.skip,
      take: parsed.take,
    })

    const visible = rows.filter((row) => isRowWithinScope(row.employee ?? {}, scope))
    const applications = await loadApplications(
      db,
      visible.map((row) => row.leaveApplicationId),
    )

    return {
      requests: visible.map((row) => ({
        ...toCancellation(row, applications.get(row.leaveApplicationId) ?? null),
        employeeId: row.employeeId,
        decidedByUserId: row.decidedByUserId ?? null,
      })),
      pagination: {
        ...buildPagination({ page: parsed.page, pageSize: parsed.pageSize }, total),
        hasNextPage: parsed.page * parsed.pageSize < total,
        hasPreviousPage: parsed.page > 1,
      },
    }
  }

  /**
   * Load a request for a decision, and prove the caller may decide it.
   *
   * Two refusals that a grant cannot express: the reviewer must not be the employee who filed the
   * request (an HR user who is also an employee), and the request's employee must be inside the
   * reviewer's `leave.update` scope.
   */
  async function loadForDecision(db, { user, id }) {
    const row = await db.leaveCancellationRequest.findFirst({
      where: { id },
      select: {
        ...CANCELLATION_SELECT,
        employee: { select: EMPLOYEE_SCOPE_SELECT },
      },
    })

    if (row === null || row === undefined) throw new NotFoundError('Cancellation request not found')

    if (row.employee?.userId !== null && row.employee?.userId !== undefined && row.employee.userId === user.id) {
      throw new ForbiddenError('A request cannot be decided by the employee who made it')
    }

    const allowed = await canAccessEmployee(authorization, {
      userId: user.id,
      permission: REVIEW_PERMISSION,
      employee: row.employee,
      db,
    })

    if (allowed !== true) throw new ForbiddenError()

    return row
  }

  /**
   * Approve: cancel the leave and record the decision together, or neither.
   *
   * The cancellation is the existing one (`leave.cancelWithin`), so the day rows are released, the
   * ledger is recomputed from the application's status — which is what restores the balance, and
   * which is why a second approval cannot restore it twice — the attendance projection is released
   * and the audit trail names the leave as well as the request.
   */
  async function approve({ user, id, payload = {}, ipAddress = null, userAgent = null }) {
    if (user === null || user === undefined || typeof user.id !== 'string') throw new ForbiddenError()

    const { comment } = parseCancellationDecision(payload)
    const requestId = parseCancellationId(id)
    const db = getDb()

    return db.$transaction(async (tx) => {
      // Lock order is request → application, in both decision paths, so two approvals cannot
      // deadlock against each other on the two rows.
      await tx.$queryRaw`SELECT id FROM ess_leave_cancellation_request WHERE id = ${requestId}::uuid FOR UPDATE`

      const request = await loadForDecision(tx, { user, id: requestId })

      if (request.status !== CANCELLATION_STATUS.PENDING) {
        throw new ConflictError('This request has already been decided', { status: request.status })
      }

      await tx.$queryRaw`SELECT id FROM leave_application WHERE id = ${request.leaveApplicationId}::uuid FOR UPDATE`

      const application = await tx.leaveApplication.findFirst({
        where: { id: request.leaveApplicationId },
        select: APPLICATION_SELECT,
      })

      if (application === null || application === undefined) {
        throw new ConflictError('The leave application no longer exists', { leaveApplicationId: request.leaveApplicationId })
      }

      // The row this request was filed against must still be the employee's own application, and
      // must still be approved: revalidated after the lock, not trusted from submission time.
      if (application.employeeId !== request.employeeId) {
        throw new ConflictError('The leave application no longer matches this request')
      }

      const unavailable = ineligibilityOf(application, today())
      if (unavailable !== null) throw new ConflictError(unavailable, { status: application.status })

      const cancelled = await leave.cancelWithin(tx, {
        application,
        actor: { userId: user.id },
        reason: `Cancellation request approved: ${request.reason}`,
      })

      const decidedAt = now()
      const claimed = await tx.leaveCancellationRequest.updateMany({
        where: { id: request.id, status: CANCELLATION_STATUS.PENDING },
        data: {
          status: CANCELLATION_STATUS.APPROVED,
          decidedAt,
          decidedByUserId: user.id,
          decisionComment: comment,
        },
      })

      if (claimed.count !== 1) {
        throw new ConflictError('The request changed while it was being decided', { status: request.status })
      }

      const updated = await tx.leaveCancellationRequest.findFirst({
        where: { id: request.id },
        select: CANCELLATION_SELECT,
      })

      await auditService.record(
        {
          actorType: 'USER',
          actorUserId: user.id,
          action: 'APPROVE',
          module: AUDIT_MODULE,
          entityType: AUDIT_ENTITY,
          entityId: request.id,
          beforeData: { status: request.status, leaveApplicationStatus: application.status },
          afterData: {
            status: updated.status,
            leaveApplicationStatus: cancelled.status,
            leaveApplicationId: application.id,
          },
          changedFields: ['status', 'decidedAt', 'decidedByUserId'],
          reason: comment ?? `Cancellation request approved for ${application.applicationNumber}`,
          ipAddress,
          userAgent,
        },
        { db: tx },
      )

      if (request.employee?.userId) {
        await notifications.safeRecord(tx, {
          recipientUserId: request.employee.userId,
          code: NOTIFICATION_CODES.LEAVE_CANCELLATION_APPROVED,
          title: 'Cancellation request approved',
          body: `${application.applicationNumber} was cancelled and the days returned to your balance.`,
          entityId: request.id,
          target: '/employee/leave/cancellations',
        })
      }

      return { request: toCancellation(updated, application), leave: toLeave(cancelled) }
    })
  }

  /**
   * Reject: the decision is recorded and the leave is untouched.
   *
   * Nothing about the application, its day rows or the ledger is read for writing, so a rejected
   * request cannot move a balance. The audit row proves the request was decided rather than ignored.
   */
  async function reject({ user, id, payload = {}, ipAddress = null, userAgent = null }) {
    if (user === null || user === undefined || typeof user.id !== 'string') throw new ForbiddenError()

    const { comment } = parseCancellationDecision(payload)
    const requestId = parseCancellationId(id)
    const db = getDb()

    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM ess_leave_cancellation_request WHERE id = ${requestId}::uuid FOR UPDATE`

      const request = await loadForDecision(tx, { user, id: requestId })

      if (request.status !== CANCELLATION_STATUS.PENDING) {
        throw new ConflictError('This request has already been decided', { status: request.status })
      }

      const decidedAt = now()
      const claimed = await tx.leaveCancellationRequest.updateMany({
        where: { id: request.id, status: CANCELLATION_STATUS.PENDING },
        data: {
          status: CANCELLATION_STATUS.REJECTED,
          decidedAt,
          decidedByUserId: user.id,
          decisionComment: comment,
        },
      })

      if (claimed.count !== 1) {
        throw new ConflictError('The request changed while it was being decided', { status: request.status })
      }

      const updated = await tx.leaveCancellationRequest.findFirst({
        where: { id: request.id },
        select: CANCELLATION_SELECT,
      })

      await auditService.record(
        {
          actorType: 'USER',
          actorUserId: user.id,
          action: 'REJECT',
          module: AUDIT_MODULE,
          entityType: AUDIT_ENTITY,
          entityId: request.id,
          beforeData: { status: request.status },
          afterData: { status: updated.status, decisionComment: comment },
          changedFields: ['status', 'decidedAt', 'decidedByUserId'],
          reason: comment ?? 'Cancellation request rejected; the leave is unchanged',
          ipAddress,
          userAgent,
        },
        { db: tx },
      )

      const application = await tx.leaveApplication.findFirst({
        where: { id: request.leaveApplicationId },
        select: APPLICATION_SELECT,
      })

      if (request.employee?.userId) {
        await notifications.safeRecord(tx, {
          recipientUserId: request.employee.userId,
          code: NOTIFICATION_CODES.LEAVE_CANCELLATION_REJECTED,
          title: 'Cancellation request rejected',
          body: `Your request to cancel ${application.applicationNumber} was rejected. The leave stands.`,
          entityId: request.id,
          target: '/employee/leave/cancellations',
        })
      }

      return { request: toCancellation(updated, application) }
    })
  }

  return { eligible, listMine, getMine, submit, withdraw, listForReview, approve, reject }
}

function startOfDay(isoDate) {
  return new Date(`${isoDate}T00:00:00.000Z`)
}

export const essLeaveCancellationService = createEssLeaveCancellationService()

export default essLeaveCancellationService
