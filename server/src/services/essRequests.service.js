import { CorrectionStatus, LeaveApplicationStatus } from '@prisma/client'
import { CANCELLABLE_STATUSES, attendanceCorrectionService } from './attendanceCorrection.service.js'
import { WITHDRAWABLE_STATUSES } from './leave.service.js'
import { buildPagination, toNumberOrNull } from './query.js'
import { approvalTotals, currentApprovalStep, describeApprovalSteps } from '../ess/approvalProgress.js'
import { isoDateOf } from '../utils/businessDate.js'
import { NotFoundError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { REQUEST_TYPE, parseRequestsQuery } from '../validation/ess.validation.js'

/**
 * The employee's own requests, in one list (ESS-04).
 *
 * Two modules answer the same question in different vocabularies: a leave application is created,
 * submitted and approved through the approval engine, while an attendance correction is reviewed
 * directly and applied on approval. The employee should not have to know which module owns a
 * request, so this service reads both and presents one ordered list.
 *
 * Five rules shape it:
 *
 * 1. **Ownership is the employee the guard resolved.** No identifier is accepted from the request;
 *    `employee.id` is the only authority every query is filtered by.
 * 2. **A request keeps its module's status.** There is no shared "request status" here — a leave
 *    application reports `PENDING_APPROVAL`, a correction reports `PENDING`, and neither is
 *    translated into the other. `type` says which vocabulary applies.
 * 3. **Reads only, and no new rules.** Whether a request may be withdrawn is answered by the
 *    constant the withdraw and cancel paths themselves use, never by a second copy of the rule.
 * 4. **The merge is bounded.** Both sources are read up to the requested page and the page is cut
 *    after the merge; `MAX_MERGE_WINDOW` (validation) caps how far that can go before a query runs.
 * 5. **The database does the filtering, and nothing unbounded is read.** Ownership and the date
 *    range of a correction are a filter on the record it belongs to (`correctionFilterOf`), so the
 *    join happens in the database and no attendance row comes back for it. Everything that is read
 *    for a page is scoped to that page: the records behind its corrections, the approvals behind its
 *    leave applications, and their leave types. `test/essRequestsBoundedness.test.js` asserts those
 *    bounds against the rows a call actually read.
 *
 * Not a database integration test: the fake stores rows and the services read them, but no
 * constraint, index or lock is exercised.
 */

const LEAVE_LIST_SELECT = Object.freeze({
  id: true,
  applicationNumber: true,
  leaveTypeId: true,
  startDate: true,
  endDate: true,
  totalDays: true,
  entitlementUnit: true,
  status: true,
  approvalRequestId: true,
  submittedAt: true,
  decidedAt: true,
  decisionComment: true,
  reason: true,
  createdAt: true,
})

const LEAVE_DETAIL_SELECT = Object.freeze({
  ...LEAVE_LIST_SELECT,
  isRetrospective: true,
  contactDuringLeave: true,
  withdrawnAt: true,
  cancelledAt: true,
  cancellationReason: true,
})

const CORRECTION_LIST_SELECT = Object.freeze({
  id: true,
  attendanceRecordId: true,
  requestedClockIn: true,
  requestedClockOut: true,
  requestedStatus: true,
  reason: true,
  status: true,
  reviewedAt: true,
  reviewComment: true,
  appliedAt: true,
  createdAt: true,
})

function timeOf(value) {
  return value instanceof Date ? value.toISOString() : null
}

function dateOf(value) {
  return value instanceof Date ? isoDateOf(value) : null
}

/**
 * A status filter applies only to a source whose vocabulary contains it.
 *
 * The union the validator accepts is wider than either module's enum, and Prisma rejects a value
 * the column's enum does not define. `status=PENDING&type=leave` therefore selects no leave
 * applications instead of failing the request.
 */
function statusFor(status, statuses) {
  if (status === null) return null
  return statuses.includes(status) ? status : undefined
}

const LEAVE_STATUSES = Object.freeze(Object.values(LeaveApplicationStatus))
const CORRECTION_STATUSES = Object.freeze(Object.values(CorrectionStatus))

/**
 * The `where` of the correction half of the list.
 *
 * A correction is linked to the employee only through its attendance record, so ownership and the
 * work-date range are expressed as a filter on that record:
 *
 *     where: { attendanceRecord: { employeeId, workDate: { gte, lte } }, status }
 *
 * Prisma compiles a to-one filter into a join, so the database decides which corrections belong to
 * the employee and which fall in the range. Nothing on the attendance side is returned, and no list
 * of record ids is built here — the previous shape read every attendance record the employee had
 * ever had in order to build one, which is the cost this replaces.
 *
 * The range is containment of the single day a correction is about, which is what the previous
 * record-range filter meant; leave keeps its overlap semantics in `list`.
 */
function correctionFilterOf({ employeeId, status, fromDate, toDate }) {
  const correctionStatus = statusFor(status, CORRECTION_STATUSES)

  // The filter names a status a correction never uses: no correction can match it.
  if (correctionStatus === undefined) return { id: { in: [] } }

  const workDate = {}
  if (fromDate !== null) workDate.gte = fromDate
  if (toDate !== null) workDate.lte = toDate

  const where = {
    attendanceRecord:
      Object.keys(workDate).length === 0 ? { employeeId } : { employeeId, workDate },
  }

  if (correctionStatus !== null) where.status = correctionStatus

  return where
}

/**
 * Newest first, by creation, with the identifier breaking a tie.
 *
 * A total order matters here because two rows written in the same millisecond would otherwise
 * have no defined order, and a page boundary could fall inside the pair.
 */
function compareNewestFirst(left, right) {
  const leftAt = left.createdAt instanceof Date ? left.createdAt.getTime() : 0
  const rightAt = right.createdAt instanceof Date ? right.createdAt.getTime() : 0

  if (leftAt !== rightAt) return rightAt - leftAt
  return String(right.id).localeCompare(String(left.id))
}

export function createEssRequestsService({
  db: injectedDb,
  corrections = attendanceCorrectionService,
} = {}) {
  const getDb = () => injectedDb ?? getPrismaClient()

  /**
   * The approval state of a page of leave applications, in three queries.
   *
   * Asking the engine per application would be one workflow load per row. The rows are read for
   * the whole page instead and grouped here, which also keeps approver identities out: the
   * projection below never selects an actor.
   */
  async function approvalsOf(db, requestIds) {
    const ids = requestIds.filter((id) => typeof id === 'string')

    if (ids.length === 0) return new Map()

    const requests = await db.approvalRequest.findMany({
      where: { id: { in: ids } },
      select: { id: true, workflowId: true, status: true, currentStepSequence: true },
    })

    if (requests.length === 0) return new Map()

    const workflowIds = [...new Set(requests.map((request) => request.workflowId))]

    const steps =
      workflowIds.length === 0
        ? []
        : await db.approvalWorkflowStep.findMany({
            where: { workflowId: { in: workflowIds } },
            select: { id: true, workflowId: true, sequence: true, name: true, minApprovals: true },
            orderBy: { sequence: 'asc' },
          })

    const actions = await db.approvalAction.findMany({
      where: { approvalRequestId: { in: ids } },
      select: { approvalRequestId: true, stepId: true, decision: true },
    })

    const byRequest = new Map()

    for (const request of requests) {
      const requestSteps = steps.filter((step) => step.workflowId === request.workflowId)
      const requestActions = actions.filter((action) => action.approvalRequestId === request.id)

      byRequest.set(request.id, {
        status: request.status,
        steps: describeApprovalSteps({
          steps: requestSteps,
          actions: requestActions,
          request,
        }),
      })
    }

    return byRequest
  }

  function approvalSummary(entry) {
    if (entry === undefined || entry === null) return null

    const current = currentApprovalStep(entry.steps)
    const totals = approvalTotals(entry.steps)

    return {
      status: entry.status,
      currentStep: current === null ? null : { sequence: current.sequence, name: current.name },
      stepsDone: totals.done,
      stepsTotal: totals.total,
    }
  }

  function leaveListItem(application, approval, leaveType) {
    return {
      type: REQUEST_TYPE.LEAVE,
      // An opaque key for the detail read. It is never shown as a reference — `applicationNumber` is.
      requestId: application.id,
      reference: application.applicationNumber,
      status: application.status,
      submittedAt: timeOf(application.submittedAt),
      decidedAt: timeOf(application.decidedAt),
      canWithdraw: WITHDRAWABLE_STATUSES.includes(application.status),
      leaveType:
        leaveType === null || leaveType === undefined
          ? null
          : { code: leaveType.code, name: leaveType.name },
      startDate: dateOf(application.startDate),
      endDate: dateOf(application.endDate),
      totalDays: toNumberOrNull(application.totalDays),
      entitlementUnit: application.entitlementUnit,
      reason: application.reason,
      approval: approvalSummary(approval),
    }
  }

  function correctionListItem(correction, record) {
    return {
      type: REQUEST_TYPE.CORRECTION,
      requestId: correction.id,
      // A correction carries no human reference in the schema, so the work date identifies it.
      reference: null,
      status: correction.status,
      submittedAt: timeOf(correction.createdAt),
      decidedAt: timeOf(correction.reviewedAt),
      canWithdraw: CANCELLABLE_STATUSES.includes(correction.status),
      workDate: record === null || record === undefined ? null : dateOf(record.workDate),
      requestedClockIn: timeOf(correction.requestedClockIn),
      requestedClockOut: timeOf(correction.requestedClockOut),
      requestedStatus: correction.requestedStatus,
      reason: correction.reason,
      // A correction is reviewed directly: there is no workflow to report progress against.
      approval: null,
    }
  }

  /** The leave types of a page of applications, in one query rather than one per row. */
  async function leaveTypesOf(db, leaveTypeIds) {
    const ids = [...new Set(leaveTypeIds.filter((id) => typeof id === 'string'))]

    if (ids.length === 0) return new Map()

    const rows = await db.leaveType.findMany({
      where: { id: { in: ids } },
      select: { id: true, code: true, name: true },
    })

    return new Map(rows.map((row) => [row.id, row]))
  }

  /**
   * The attendance records behind a page of corrections, in one query.
   *
   * Only the corrections on the page are asked about, so the `IN` list is bounded by the page size
   * (at most `MAX_PAGE_SIZE`) and the result is bounded by that same number. The record is read for
   * its business date — the day the correction is about — and for nothing else.
   */
  async function recordsOf(db, attendanceRecordIds) {
    const ids = [...new Set(attendanceRecordIds.filter((id) => typeof id === 'string'))]

    if (ids.length === 0) return new Map()

    const rows = await db.attendanceRecord.findMany({
      where: { id: { in: ids } },
      select: { id: true, workDate: true },
    })

    return new Map(rows.map((row) => [row.id, row]))
  }

  return {
    /** One page of the merged list, plus a count that covers both sources. */
    async list({ employee, query = {} }) {
      const db = getDb()
      const parsed = parseRequestsQuery(query)
      const window = parsed.skip + parsed.take
      const wantsLeave = parsed.type === null || parsed.type === REQUEST_TYPE.LEAVE
      const wantsCorrection = parsed.type === null || parsed.type === REQUEST_TYPE.CORRECTION

      const leaveWhere = { employeeId: employee.id }
      const leaveStatus = statusFor(parsed.status, LEAVE_STATUSES)
      if (leaveStatus === undefined) {
        // The filter names a status leave never uses: no leave application can match it.
        leaveWhere.id = { in: [] }
      } else if (leaveStatus !== null) {
        leaveWhere.status = leaveStatus
      }
      // Overlap, not containment: a request that starts before the range and ends inside it is
      // still a request in the range.
      if (parsed.toDate !== null) leaveWhere.startDate = { lte: parsed.toDate }
      if (parsed.fromDate !== null) leaveWhere.endDate = { gte: parsed.fromDate }

      const leaveTotal = wantsLeave ? await db.leaveApplication.count({ where: leaveWhere }) : 0
      const leaveRows = wantsLeave
        ? await db.leaveApplication.findMany({
            where: leaveWhere,
            select: LEAVE_LIST_SELECT,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: window,
          })
        : []

      const correctionWhere = wantsCorrection
        ? correctionFilterOf({
            employeeId: employee.id,
            status: parsed.status,
            fromDate: parsed.fromDate,
            toDate: parsed.toDate,
          })
        : null

      const correctionTotal =
        correctionWhere === null ? 0 : await db.attendanceCorrection.count({ where: correctionWhere })

      const correctionRows =
        correctionWhere === null || correctionTotal === 0
          ? []
          : await db.attendanceCorrection.findMany({
              where: correctionWhere,
              select: CORRECTION_LIST_SELECT,
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: window,
            })

      // One entry per row, carrying the source it came from: the identifiers of two tables can
      // collide, and the merge needs to know which list item to build for a winner.
      const merged = [
        ...leaveRows.map((application) => ({
          createdAt: application.createdAt,
          id: application.id,
          leave: application,
        })),
        ...correctionRows.map((correction) => ({
          createdAt: correction.createdAt,
          id: correction.id,
          correction,
        })),
      ]

      merged.sort(compareNewestFirst)

      const page = merged.slice(parsed.skip, parsed.skip + parsed.take)
      const pageLeave = page.flatMap((entry) => (entry.leave === undefined ? [] : [entry.leave]))
      const pageRecords = await recordsOf(
        db,
        page.flatMap((entry) =>
          entry.correction === undefined ? [] : [entry.correction.attendanceRecordId],
        ),
      )

      // The page is enriched after it is cut, so every follow-up query is bounded by the page size
      // rather than by the merge window.
      const approvals = await approvalsOf(
        db,
        pageLeave.map((application) => application.approvalRequestId).filter((id) => typeof id === 'string'),
      )
      const typeById = await leaveTypesOf(
        db,
        pageLeave.map((application) => application.leaveTypeId),
      )

      const total = leaveTotal + correctionTotal

      return {
        requests: page.map((entry) =>
          entry.leave === undefined
            ? correctionListItem(entry.correction, pageRecords.get(entry.correction.attendanceRecordId))
            : leaveListItem(
                entry.leave,
                approvals.get(entry.leave.approvalRequestId),
                typeById.get(entry.leave.leaveTypeId) ?? null,
              ),
        ),
        pagination: {
          ...buildPagination({ page: parsed.page, pageSize: parsed.pageSize }, total),
          hasNextPage: parsed.page * parsed.pageSize < total,
          hasPreviousPage: parsed.page > 1,
        },
        from: parsed.from,
        to: parsed.to,
      }
    },

    /**
     * One request, only if it is the caller's own.
     *
     * A request that belongs to somebody else is reported as missing rather than forbidden: the
     * self-service surface must not confirm that an identifier exists. Leave days, the status
     * timeline and the approval steps are read with their own statements, addressed by the id the
     * caller already named — the detail read needs no join.
     */
    async get({ employee, type, id }) {
      const db = getDb()

      if (type === REQUEST_TYPE.CORRECTION) {
        const { correction, record } = await corrections.getMine({ employee, id })

        return {
          ...correctionListItem(correction, record),
          reviewComment: correction.reviewComment,
          appliedAt: timeOf(correction.appliedAt),
        }
      }

      const application = await db.leaveApplication.findFirst({
        where: { id },
        select: { ...LEAVE_DETAIL_SELECT, employeeId: true },
      })

      if (application === null || application === undefined) {
        throw new NotFoundError('Request not found')
      }

      // The same comparison `withdraw` makes: the record's owner is the authority.
      if (application.employeeId !== employee.id) throw new NotFoundError('Request not found')

      const leaveType =
        application.leaveTypeId === null
          ? null
          : await db.leaveType.findFirst({
              where: { id: application.leaveTypeId },
              select: { code: true, name: true },
            })

      const days = await db.leaveApplicationDay.findMany({
        where: { leaveApplicationId: application.id },
        select: { leaveDate: true, dayPortion: true, days: true, isWorkingDay: true },
        orderBy: { leaveDate: 'asc' },
      })

      const history = await db.leaveApplicationStatusHistory.findMany({
        where: { leaveApplicationId: application.id },
        select: { fromStatus: true, toStatus: true, note: true, occurredAt: true },
        orderBy: { occurredAt: 'asc' },
      })

      const approvals = await approvalsOf(
        db,
        application.approvalRequestId === null ? [] : [application.approvalRequestId],
      )
      const approval = application.approvalRequestId === null
        ? null
        : approvals.get(application.approvalRequestId)

      return {
        ...leaveListItem(application, approval, leaveType),
        isRetrospective: application.isRetrospective === true,
        contactDuringLeave: application.contactDuringLeave,
        decisionComment: application.decisionComment,
        withdrawnAt: timeOf(application.withdrawnAt),
        cancelledAt: timeOf(application.cancelledAt),
        cancellationReason: application.cancellationReason,
        days: days.map((day) => ({
          date: dateOf(day.leaveDate),
          portion: day.dayPortion,
          days: toNumberOrNull(day.days),
          isWorkingDay: day.isWorkingDay === true,
        })),
        history: history.map((entry) => ({
          fromStatus: entry.fromStatus,
          toStatus: entry.toStatus,
          note: entry.note,
          occurredAt: timeOf(entry.occurredAt),
        })),
        approval:
          approval === undefined || approval === null
            ? null
            : { ...approvalSummary(approval), steps: approval.steps },
      }
    },
  }
}

export const essRequestsService = createEssRequestsService()

export default essRequestsService
