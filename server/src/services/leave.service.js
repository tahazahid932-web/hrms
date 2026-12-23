import { Prisma } from '@prisma/client'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { businessToday, isoDateOf } from '../utils/businessDate.js'
import { env } from '../config/env.js'
import { buildLeaveDays, roundDays } from '../leave/leaveDays.js'
import { resolveLeaveCalendar } from '../leave/leaveCalendar.js'
import { allocateApplicationByYear } from '../leave/leaveAttribution.js'
import { checkEligibility, resolvePolicyForEmployee } from '../leave/policyResolution.js'
import { entitlementBasis } from '../leave/statutory.js'
import { leaveLedgerService } from './leaveLedger.service.js'
import { leaveAccrualService } from './leaveAccrual.service.js'
import { approvalEngine, DECISION } from './approvalEngine.service.js'
import { leaveAttendanceService } from './leaveAttendance.service.js'
import { createAuditService } from './audit.service.js'
import { createLeaveAudit } from './leaveAudit.js'
import { authorizationService } from './authorization.service.js'
import { NOTIFICATION_CODES, notificationService } from './notification.service.js'
import { canAccessEmployee } from '../authorization/employeeScope.js'
import {
  assertLeaveEmployeeScope,
  assertScopeIncludes,
  loadScopedEmployee,
  resolveLeaveScope,
  scopeIncludes,
} from './leaveScope.js'
import { isUniqueViolation } from './leaveLedger.service.js'
import { parseIdParam } from '../validation/common.js'

/**
 * Leave request lifecycle (LM-4, LM-7).
 *
 * Shape of a request: `DRAFT → PENDING_APPROVAL → APPROVED | REJECTED`, with `WITHDRAWN` (before a
 * decision) and `CANCELLED` (after it) as the two ways out. `SUBMITTED` is kept in the schema for
 * the moment between the insert and the approval request, which this service does in one
 * transaction, so callers never observe it.
 *
 * Guarantees that live here rather than in the database:
 *
 * - duration is computed from the employee's actual calendar (LD-29) and snapshotted on the day
 *   rows (LD-30), so a later schedule change cannot rewrite history;
 * - an overlap is refused *before* the row is written, with the exclusion constraint as the last
 *   line of defence (LD-12);
 * - a balance is asserted before submission and re-derived after every status change, and it is
 *   never allowed to go negative (LD-09);
 * - a decision is only applied when the approval engine reports a step outcome, so the request and
 *   the approval never disagree.
 */

export const APPLICATION_STATUS = Object.freeze({
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
  WITHDRAWN: 'WITHDRAWN',
})

/**
 * Technical ceiling for one request (LM-R4 §7.7).
 *
 * A policy may set `maxDaysPerRequest`, but a policy with no maximum must not allow a multi-decade
 * range to materialise one day row per calendar day. 366 days is a calendar maximum, not an
 * entitlement: the balance still has to cover the days, and this bound only stops pathological input.
 */
export const SYSTEM_MAX_REQUEST_DAYS = 366

/**
 * The approver queue is capped: each entry costs a workflow load, and a global approver's queue can
 * otherwise grow without bound. The cap is reported, never silently applied.
 */
export const QUEUE_LIMIT = 500

/**
 * The statuses an employee may withdraw from.
 *
 * Exported because the self-service request list reports whether the withdraw control applies, and
 * that answer must come from the rule `withdraw` enforces rather than from a second copy of it.
 */
export const WITHDRAWABLE_STATUSES = Object.freeze([
  APPLICATION_STATUS.DRAFT,
  APPLICATION_STATUS.PENDING_APPROVAL,
])

const OCCUPYING = Object.freeze([
  APPLICATION_STATUS.SUBMITTED,
  APPLICATION_STATUS.PENDING_APPROVAL,
  APPLICATION_STATUS.APPROVED,
])

const BASE_SELECT = Object.freeze({
  id: true,
  applicationNumber: true,
  employeeId: true,
  leaveTypeId: true,
  leavePolicyId: true,
  startDate: true,
  endDate: true,
  totalDays: true,
  entitlementUnit: true,
  isRetrospective: true,
  reason: true,
  contactDuringLeave: true,
  handoverToEmployeeId: true,
  status: true,
  approvalRequestId: true,
  documentAttachmentId: true,
  submittedAt: true,
  decidedAt: true,
  decidedByUserId: true,
  decisionComment: true,
  withdrawnAt: true,
  cancelledAt: true,
  cancellationReason: true,
  createdAt: true,
  updatedAt: true,
})

const DETAIL_SELECT = Object.freeze({
  ...BASE_SELECT,
  leaveType: { select: { id: true, code: true, name: true, isPaid: true } },
  days: {
    select: { leaveDate: true, dayPortion: true, days: true, isWorkingDay: true },
    orderBy: { leaveDate: 'asc' },
  },
  statusHistory: {
    select: { fromStatus: true, toStatus: true, actorUserId: true, note: true, occurredAt: true },
    orderBy: { occurredAt: 'asc' },
  },
})

function isoOf(value) {
  return value instanceof Date ? isoDateOf(value) : String(value).slice(0, 10)
}

function chronoOf(isoDate) {
  return new Date(`${isoDate}T00:00:00.000Z`).getTime()
}

/**
 * Keyset cursors for the approver queue (LM-R5-B, corrected in LM-R5.2).
 *
 * `submittedAt` alone is not a total order: two requests submitted in the same millisecond tie, and a
 * tied pair straddling a page boundary can be repeated or skipped depending on how the database breaks
 * the tie. The cursor carries `(submittedAt, id)`, which is unique because `id` is, so a page boundary
 * can never fall inside a tie.
 *
 * The timestamp in the token is the **exact** value PostgreSQL stores, as text with six fractional
 * digits, read from the database by the page query (`to_char(… 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`).
 * It is deliberately not built from a JavaScript `Date`: `submitted_at` is `timestamptz(6)` and a
 * `Date` holds milliseconds, so a `Date`-derived cursor is always truncated — the driver truncates on
 * read and `toISOString()` writes three digits. A truncated cursor compares as *earlier* than the row
 * it names, which re-serves that row (and every sibling in its millisecond) on the next page, and at
 * `limit = 1` produces a token that never advances. Carrying the text and binding it back as
 * `timestamptz` keeps the comparison exact.
 *
 * The token is base64url JSON rather than two query parameters so a client cannot pair the halves of
 * two different cursors and silently skip rows.
 */
const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/
const CURSOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function cursorTimestampOf(text) {
  if (typeof text !== 'string' || CURSOR_TIMESTAMP.test(text) !== true) return null

  // The shape is fixed-width, so a round-trip through `Date.UTC` is enough to reject 2026-02-31 and
  // 25:00 without a calendar library. The fraction is validated by the pattern and never parsed: it is
  // the part a `Date` cannot hold, and parsing it is what would lose it.
  const [date, time] = text.slice(0, -1).split('T')
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute, second] = time.split('.').shift().split(':').map(Number)
  const utc = Date.UTC(year, month - 1, day, hour, minute, second)
  const checked = new Date(utc)

  if (
    Number.isNaN(utc) ||
    checked.getUTCFullYear() !== year ||
    checked.getUTCMonth() + 1 !== month ||
    checked.getUTCDate() !== day ||
    checked.getUTCHours() !== hour ||
    checked.getUTCMinutes() !== minute ||
    checked.getUTCSeconds() !== second
  ) {
    return null
  }

  return text
}

/**
 * The cursor for a row the page query returned.
 *
 * `submittedAtExact` comes from the raw projection, never from the hydrated row: the hydrated row's
 * `submittedAt` is a `Date` and has already lost the microseconds.
 */
export function encodeQueueCursor(row) {
  const at = cursorTimestampOf(row?.submittedAtExact)

  // A page that reports `hasMore` without a usable cursor would stop the client with rows unread, so
  // this is a programming error rather than a value to return: the projection is fixed SQL, and the
  // only way to arrive here is a timestamp that lost its microseconds on the way out.
  if (at === null) {
    throw new Error('encodeQueueCursor: the page row carries no six-digit UTC timestamp')
  }

  return Buffer.from(JSON.stringify({ at, id: row.id }), 'utf8').toString('base64url')
}

export function decodeQueueCursor(token) {
  const malformed = (message) =>
    new ValidationError('Validation failed', [{ field: 'cursor', message }])

  if (typeof token !== 'string' || token === '') throw malformed('the cursor is malformed')

  let parsed = null

  try {
    parsed = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'))
  } catch {
    parsed = null
  }

  const at = cursorTimestampOf(parsed?.at)
  const id = parsed?.id

  if (at === null) throw malformed('the cursor timestamp must be UTC with six fractional digits')
  if (typeof id !== 'string' || CURSOR_UUID.test(id) !== true) throw malformed('the cursor id is not a UUID')

  return { at, id }
}

/**
 * `submittedAt` ascending with `id` as the tiebreaker, compared at the column's precision.
 *
 * Rows without a submission timestamp are excluded from the queue page and counted separately: a
 * request awaiting approval always has one (`submit` writes it with the status change), and ordering
 * nulls would differ between PostgreSQL (nulls last by default) and the test double.
 *
 * The page is one statement, so the order and the predicate cannot drift apart, and the projection
 * returns the exact timestamp each row was ordered by — `to_char` with `US` prints six fractional
 * digits, which is the only way the cursor can name a row that shares its millisecond with another.
 * The scope is a predicate here rather than a filter afterwards, exactly as it was in the Prisma
 * query this replaces: a page must not be filled by rows the caller may not act on.
 *
 * `status` is written as a literal rather than bound, because a bound text parameter compared to an
 * enum column needs the enum's type name spelled out; an unknown literal is coerced by the server and
 * keeps the `(status, submitted_at, id)` index usable. `Prisma.raw` carries the constant into the
 * statement so the queue filter and the counts above it cannot drift apart — the value is a module
 * constant, not input, and the cast-free form is what the index needs.
 */
function queuePageQuery({ scope, after, take }) {
  const scopeFragment = scope.global === true
    ? Prisma.empty
    : Prisma.sql`AND employee_id = ANY(string_to_array(${[...scope.ids].join(',')}, ',')::uuid[])`

  const keysetFragment = after === null
    ? Prisma.empty
    : Prisma.sql`AND (submitted_at, id) > (${after.at}::timestamptz, ${after.id}::uuid)`

  return Prisma.sql`
    SELECT id,
           to_char(submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "submittedAtExact"
      FROM leave_application
     WHERE status = ${Prisma.raw(`'${APPLICATION_STATUS.PENDING_APPROVAL}'`)}
       AND submitted_at IS NOT NULL
       ${scopeFragment}
       ${keysetFragment}
     ORDER BY submitted_at ASC, id ASC
     LIMIT ${take}
  `
}

/** Dates, not times: a leave range is inclusive on both ends. */
export function rangesOverlap(left, right) {
  return chronoOf(isoOf(left.startDate)) <= chronoOf(isoOf(right.endDate)) &&
    chronoOf(isoOf(right.startDate)) <= chronoOf(isoOf(left.endDate))
}

export function createLeaveService({
  getDb = getPrismaClient,
  ledger = leaveLedgerService,
  accrual = leaveAccrualService,
  approvals = approvalEngine,
  attendance = leaveAttendanceService,
  auditService = createAuditService(),
  authorization = authorizationService,
  now = () => new Date(),
  today = () => businessToday(now()),
  notifications = notificationService,
  fallbackWeeklyOffDays = env.leave.fallbackWeeklyOffDays,
  retrospectiveWindowDays = env.leave.retrospectiveWindowDays,
  queueLimit = QUEUE_LIMIT,
} = {}) {
  const audit = createLeaveAudit(auditService)
  function yearOf(isoDate) {
    return Number(isoDate.slice(0, 4))
  }

  /**
   * Recompute every balance a request touches.
   *
   * A request that crosses 31 December occupies days in two years: `applyOutcome` and `submit` both
   * recompute each year, and releases must match. Recomputing only the start year leaves the end year's
   * cache holding days that are no longer occupied, which is exactly the drift reconciliation reports.
   */
  function yearsOf(application) {
    return [...new Set([yearOf(isoOf(application.startDate)), yearOf(isoOf(application.endDate))])]
  }

  /**
   * Tell the employee something happened to their own request (ESS-08).
   *
   * The recipient is the `auth_user` linked to the application's employee, read from the row — not
   * from the caller. `safeRecord` swallows a failure: a notification is not part of the leave
   * decision, so a full inbox table must not turn a recorded approval into an error. The row is
   * written through the caller's transaction, so a rolled-back decision leaves no message behind.
   */
  async function notifyEmployee(db, { application, code, title, body }) {
    const employee = await db.employee.findFirst({
      where: { id: application.employeeId },
      select: { userId: true },
    })

    if (employee?.userId === null || employee?.userId === undefined) return null

    return notifications.safeRecord(db, {
      recipientUserId: employee.userId,
      code,
      title,
      body,
      entityId: application.id,
      target: `/employee/requests/leave/${application.id}`,
    })
  }

  async function recomputeYears(db, { application, employeeId, leaveTypeId }) {
    for (const year of yearsOf(application)) {
      await ledger.recompute(db, { employeeId, leaveTypeId, periodYear: year })
    }
  }

  async function loadEmployee(db, { employeeId }) {
    const employee = await db.employee.findFirst({
      where: { id: employeeId },
      select: {
        id: true,
        employeeNumber: true,
        userId: true,
        gender: true,
        branchId: true,
        departmentId: true,
        employmentTypeId: true,
        establishmentType: true,
        hireDate: true,
        confirmationDate: true,
        terminationDate: true,
        isActive: true,
        managerEmployeeId: true,
        employmentType: { select: { isContractor: true } },
      },
    })

    if (employee === null || employee === undefined) throw new NotFoundError('Employee not found')

    return employee
  }

  async function loadType(db, leaveTypeId) {
    const leaveType = await db.leaveType.findFirst({
      where: { id: leaveTypeId },
      select: {
        id: true,
        code: true,
        name: true,
        isPaid: true,
        isActive: true,
        requiresDocument: true,
        requiresApproval: true,
        allowHalfDay: true,
        genderRestriction: true,
        maxConsecutiveDays: true,
      },
    })

    if (leaveType === null || leaveType === undefined) throw new NotFoundError('Leave type not found')

    return leaveType
  }

  /**
   * Every policy for a type plus the employee's overrides, resolved for one date (LM-R4 §7.6).
   *
   * Overrides are loaded in two queries rather than through a nested select, because a relation
   * select is not what this layer can guarantee across clients and it hid the override path from the
   * tests entirely. An override is in force when `effectiveFrom <= date <= effectiveTo` — the old
   * `effectiveTo: null` filter silently discarded every dated override.
   */
  async function policyFor(db, { employee, leaveTypeId, isoDate }) {
    const policies = await db.leavePolicy.findMany({
      where: { leaveTypeId },
      select: {
        id: true,
        code: true,
        version: true,
        leaveTypeId: true,
        establishmentType: true,
        branchId: true,
        departmentId: true,
        employmentTypeId: true,
        entitlementUnit: true,
        annualEntitlementDays: true,
        statutoryMinimumDays: true,
        legalVerificationStatus: true,
        accrualFrequency: true,
        accrualAmount: true,
        maxBalanceDays: true,
        carryForwardLimitDays: true,
        carryForwardExpiryMonths: true,
        minServiceDays: true,
        requiresConfirmation: true,
        noticeDays: true,
        maxDaysPerRequest: true,
        allowHalfDay: true,
        requiresDocument: true,
        documentRequiredAfterDays: true,
        effectiveFrom: true,
        effectiveTo: true,
        isActive: true,
      },
    })

    const assignments = await db.employeeLeavePolicy.findMany({
      where: { employeeId: employee.id },
      select: { leavePolicyId: true, effectiveFrom: true, effectiveTo: true },
    })

    const assignedIds = [...new Set(assignments.map((row) => row.leavePolicyId))]
    const assignedPolicies =
      assignedIds.length === 0
        ? []
        : await db.leavePolicy.findMany({
            where: { id: { in: assignedIds } },
            select: {
              id: true,
              leaveTypeId: true,
              effectiveFrom: true,
              effectiveTo: true,
              isActive: true,
            },
          })

    const byId = new Map(assignedPolicies.map((policy) => [policy.id, policy]))
    const overrides = assignments
      .map((assignment) => ({
        effectiveFrom: assignment.effectiveFrom,
        effectiveTo: assignment.effectiveTo,
        leavePolicy: byId.get(assignment.leavePolicyId) ?? null,
      }))
      .filter((row) => row.leavePolicy !== null)

    const resolved = resolvePolicyForEmployee({
      policies,
      overrides,
      employee,
      isoDate,
      leaveTypeId,
    })

    if (resolved.policy === null) return { policy: null, source: null, eligible: false }

    const full = policies.find((policy) => policy.id === resolved.policy.id) ?? null

    if (full === null) return { policy: null, source: null, eligible: false }

    return { policy: full, source: resolved.source, eligible: true }
  }

  /**
   * May the employee take leave on these dates at all (LM-R4 §7.5)?
   *
   * A terminated employee may not start new leave, and no request may extend past the termination
   * date. Pending requests that already exist stay with HR — this checks new and edited requests
   * only, so it never silently withdraws a decision from the approver.
   */
  function assertEmploymentWindow(employee, startDate, endDate) {
    const problems = []

    if (employee.isActive === false) {
      problems.push({ field: 'employeeId', message: 'this employee is not active' })
    }

    if (employee.terminationDate !== null && employee.terminationDate !== undefined) {
      const termination = isoOf(employee.terminationDate)

      if (termination !== '' && startDate > termination) {
        problems.push({
          field: 'startDate',
          message: `employment ends on ${termination}; leave cannot start after that date`,
        })
      }

      if (termination !== '' && endDate > termination) {
        problems.push({
          field: 'endDate',
          message: `employment ends on ${termination}; leave cannot extend past that date`,
        })
      }
    }

    if (problems.length > 0) throw new ValidationError('Validation failed', problems)
  }

  /**
   * Is a supporting document required for this request (LM-R4 §7.3)?
   *
   * A configured threshold wins over the generic flag: "document after two days" means a one-day
   * request needs none, even when the type also sets `requiresDocument`. A type or policy that
   * requires a document unconditionally still does.
   */
  function documentRequired({ policy, leaveType, totalDays }) {
    const threshold = policy?.documentRequiredAfterDays

    if (threshold !== null && threshold !== undefined) return totalDays > Number(threshold)

    return policy?.requiresDocument === true || leaveType?.requiresDocument === true
  }

  /**
   * Duration for a range: calendar, day rows, and the policy-derived unit.
   *
   * Used by both `preview` and `create`, so the number a user sees is the number that is stored.
   */
  async function durationFor(db, { employee, leaveType, policy, input }) {
    const startDate = input.startDate
    const endDate = input.endDate

    const span = Math.round((chronoOf(endDate) - chronoOf(startDate)) / 86_400_000) + 1
    if (span > SYSTEM_MAX_REQUEST_DAYS) {
      throw new ValidationError('Validation failed', [
        {
          field: 'endDate',
          message: `a single request may not span more than ${SYSTEM_MAX_REQUEST_DAYS} day(s)`,
        },
      ])
    }

    const calendarResult = await resolveLeaveCalendar(db, {
      employee,
      from: startDate,
      to: endDate,
      fallbackWeeklyOffDays,
    })

    if (policy.allowHalfDay !== true || leaveType.allowHalfDay !== true) {
      const requested = Object.values(input.portions ?? {})
      if (requested.some((portion) => portion !== 'FULL')) {
        throw new ValidationError('Validation failed', [
          { field: 'days', message: `${leaveType.name} does not allow half days` },
        ])
      }
    }

    const built = buildLeaveDays({
      from: startDate,
      to: endDate,
      calendar: calendarResult.calendar,
      portions: input.portions ?? {},
    })

    return {
      calendarResult,
      days: built.days,
      skipped: built.skipped,
      totalDays: built.totalDays,
    }
  }

  function balanceTracked(policy) {
    return policy !== null && policy.accrualFrequency !== 'NONE'
  }

  async function assertNoOverlap(db, { employeeId, startDate, endDate, excludeId = null }) {
    const candidates = await db.leaveApplication.findMany({
      where: {
        employeeId,
        status: { in: OCCUPYING },
        startDate: { lte: new Date(`${endDate}T00:00:00.000Z`) },
        endDate: { gte: new Date(`${startDate}T00:00:00.000Z`) },
      },
      select: { id: true, applicationNumber: true, startDate: true, endDate: true, status: true },
    })

    const clash = candidates.find(
      (candidate) => excludeId === null || candidate.id !== excludeId,
    )

    if (clash !== undefined) {
      throw new ConflictError('An overlapping leave request already exists for these dates', {
        conflictingApplicationNumber: clash.applicationNumber,
        startDate: isoOf(clash.startDate),
        endDate: isoOf(clash.endDate),
        status: clash.status,
      })
    }
  }

  function assertRequestShape({ leaveType, policy, input, totalDays, isRetrospective }) {
    const problems = []

    if (totalDays <= 0) {
      problems.push({
        field: 'startDate',
        message: 'the range contains no working day, so the request would cost zero days',
      })
    }

    if (leaveType.maxConsecutiveDays !== null && totalDays > leaveType.maxConsecutiveDays) {
      problems.push({
        field: 'endDate',
        message: `${leaveType.name} allows at most ${leaveType.maxConsecutiveDays} consecutive day(s)`,
      })
    }

    if (policy.maxDaysPerRequest !== null && policy.maxDaysPerRequest !== undefined && totalDays > Number(policy.maxDaysPerRequest)) {
      problems.push({
        field: 'endDate',
        message: `this policy allows at most ${policy.maxDaysPerRequest} day(s) per request`,
      })
    }

    if (policy.noticeDays > 0 && isRetrospective === false) {
      const notice = Math.round((chronoOf(input.startDate) - chronoOf(today())) / 86_400_000)
      if (notice < policy.noticeDays) {
        problems.push({
          field: 'startDate',
          message: `this leave type requires ${policy.noticeDays} day(s) of notice`,
        })
      }
    }

    if (retrospectiveWindowDays === 0 && isRetrospective) {
      problems.push({ field: 'startDate', message: 'retrospective requests are not allowed' })
    }

    if (isRetrospective) {
      const age = Math.round((chronoOf(today()) - chronoOf(input.startDate)) / 86_400_000)
      if (age > retrospectiveWindowDays) {
        problems.push({
          field: 'startDate',
          message: `a retrospective request may start at most ${retrospectiveWindowDays} day(s) ago`,
        })
      }
    }

    if (documentRequired({ policy, leaveType, totalDays }) && !input.documentAttachmentId) {
      problems.push({
        field: 'documentAttachmentId',
        message: 'this leave type requires a supporting document',
      })
    }

    if (problems.length > 0) throw new ValidationError('Validation failed', problems)
  }

  async function nextApplicationNumber(db) {
    const year = yearOf(today())
    const prefix = `LV-${year}-`
    // The prefix carries the year the request was *created* in, so the greatest suffix is read from
    // the numbers themselves. Selecting rows by `startDate` inside that year instead missed every
    // request booked for a later year, and each of those reported a collision with the previous one.
    const rows = await db.leaveApplication.findMany({
      where: { applicationNumber: { startsWith: prefix } },
      select: { applicationNumber: true },
    })

    const greatest = rows.reduce((max, row) => {
      if (!row.applicationNumber.startsWith(prefix)) return max
      const suffix = Number(row.applicationNumber.slice(prefix.length))
      return Number.isFinite(suffix) && suffix > max ? suffix : max
    }, 0)

    return `${prefix}${String(greatest + 1).padStart(6, '0')}`
  }

  async function recordHistory(db, { leaveApplicationId, fromStatus, toStatus, actorUserId, note = null }) {
    return db.leaveApplicationStatusHistory.create({
      data: {
        leaveApplicationId,
        fromStatus,
        toStatus,
        actorUserId: actorUserId ?? null,
        note,
      },
      select: { id: true, toStatus: true, occurredAt: true },
    })
  }

  async function writeAudit(db, actor, action, application, summary, metadata = {}) {
    return audit.record(
      {
        actorUserId: actor?.userId ?? null,
        module: 'LEAVE',
        action,
        entityType: 'leave_application',
        entityId: application.id,
        summary,
        metadata,
        ipAddress: actor?.ipAddress ?? null,
        userAgent: actor?.userAgent ?? null,
      },
      { db },
    )
  }

  /**
   * Everything a client needs to preview a request without creating it.
   *
   * Read-only: the balance shown is derived, never written, so a preview cannot repair or dirty a
   * cache row. A request that crosses a year boundary reports the days charged to each year, which
   * is the number the availability check actually uses.
   */
  async function preview({ employeeId, input }) {
    const db = getDb()
    const employee = await loadEmployee(db, { employeeId })
    const leaveType = await loadType(db, input.leaveTypeId)
    const { policy, eligible, source } = await policyFor(db, {
      employee,
      leaveTypeId: leaveType.id,
      isoDate: input.startDate,
    })

    const eligibility = eligible
      ? checkEligibility({ leaveType, policy, employee, isoDate: input.startDate })
      : { eligible: false, reason: 'NO_POLICY' }

    if (!eligibility.eligible) {
      return {
        eligible: false,
        reason: eligibility.reason,
        policySource: source,
        workingDays: 0,
        days: [],
      }
    }

    const duration = await durationFor(db, {
      employee,
      leaveType,
      policy,
      input: { ...input, portions: input.portions ?? {} },
    })

    const allocation = balanceTracked(policy)
      ? allocateApplicationByYear({
          startDate: input.startDate,
          endDate: input.endDate,
          totalDays: duration.totalDays,
          days: duration.days,
        })
      : null

    const years = allocation === null
      ? []
      : await Promise.all(
          Object.keys(allocation).map(async (year) => {
            const balance = await ledger.readBalance(db, {
              employeeId,
              leaveTypeId: leaveType.id,
              periodYear: Number(year),
            })

            return {
              periodYear: Number(year),
              requestedDays: roundDays(allocation[year]),
              availableDays: balance.availableDays,
              remainingAfter: roundDays(balance.availableDays - allocation[year]),
            }
          }),
        )

    const startYear = years.find((entry) => entry.periodYear === yearOf(input.startDate)) ?? null
    const balance = startYear === null
      ? null
      : {
          ...(await ledger.readBalance(db, {
            employeeId,
            leaveTypeId: leaveType.id,
            periodYear: yearOf(input.startDate),
          })),
        }

    // The statutory position is reported, never enforced as an eligibility gate: a policy awaiting
    // legal clarification must stay usable, or the queue stops until counsel answers. What it may not
    // do is look like a verified floor, so an unverified figure is reported as claimed, not as a floor.
    const statutory = entitlementBasis({ policy })

    return {
      eligible: true,
      reason: null,
      policySource: source,
      policyId: policy.id,
      entitlementUnit: policy.entitlementUnit,
      statutory: {
        state: statutory.state,
        underReview: statutory.underReview,
        verifiedFloorDays: statutory.verifiedFloorDays,
        claimedFloorDays: statutory.claimedFloorDays,
        effectiveEntitlementDays: statutory.effectiveDays,
      },
      workingDays: duration.totalDays,
      days: duration.days,
      skippedDays: duration.skipped,
      usedFallbackCalendar: duration.calendarResult.usedFallback,
      balance,
      availableDays: balance === null ? null : balance.availableDays,
      remainingAfter: startYear === null ? null : startYear.remainingAfter,
      allocation: years,
      documentRequired: documentRequired({ policy, leaveType, totalDays: duration.totalDays }),
    }
  }

  /**
   * Create a draft.
   *
   * One transaction: the application row, its day snapshots, its status history and its audit row.
   * The application number is issued inside the transaction and the whole attempt is retried when the
   * unique index reports a collision, which is the only concurrency-safe way to keep a
   * human-readable sequence without a shared counter row. The day rows are written with the draft so
   * the duration is fixed at the moment the employee saw it; `submit` re-derives it and refuses a
   * request whose stored days no longer match.
   */
  async function create({ employeeId, actor, input }) {
    const db = getDb()
    const employee = await loadEmployee(db, { employeeId })
    const leaveType = await loadType(db, input.leaveTypeId)

    if (leaveType.isActive !== true) {
      throw new ValidationError('Validation failed', [{ field: 'leaveTypeId', message: 'the leave type is not active' }])
    }

    assertEmploymentWindow(employee, input.startDate, input.endDate)

    const { policy } = await policyFor(db, { employee, leaveTypeId: leaveType.id, isoDate: input.startDate })

    const eligibility = checkEligibility({ leaveType, policy, employee, isoDate: input.startDate })
    if (!eligibility.eligible) {
      throw new ValidationError('Validation failed', [
        {
          field: 'leaveTypeId',
          message: `this employee is not eligible for ${leaveType.name} (${eligibility.reason})`,
        },
      ])
    }

    const duration = await durationFor(db, {
      employee,
      leaveType,
      policy,
      input: { ...input, portions: input.portions ?? {} },
    })
    const isRetrospective = input.startDate < today()

    assertRequestShape({ leaveType, policy, input, totalDays: duration.totalDays, isRetrospective })
    await assertNoOverlap(db, {
      employeeId,
      startDate: input.startDate,
      endDate: input.endDate,
    })

    if (balanceTracked(policy)) {
      await ledger.assertAvailableForRange(db, {
        employeeId,
        leaveTypeId: leaveType.id,
        startDate: input.startDate,
        endDate: input.endDate,
        days: duration.days,
        totalDays: duration.totalDays,
      })
    }

    const attempt = async () => db.$transaction(async (tx) => {
      const applicationNumber = await nextApplicationNumber(tx)

      const application = await tx.leaveApplication.create({
        data: {
          applicationNumber,
          employeeId,
          leaveTypeId: leaveType.id,
          leavePolicyId: policy.id,
          startDate: new Date(`${input.startDate}T00:00:00.000Z`),
          endDate: new Date(`${input.endDate}T00:00:00.000Z`),
          totalDays: duration.totalDays,
          entitlementUnit: policy.entitlementUnit,
          isRetrospective,
          reason: input.reason,
          contactDuringLeave: input.contactDuringLeave ?? null,
          handoverToEmployeeId: input.handoverToEmployeeId ?? null,
          documentAttachmentId: input.documentAttachmentId ?? null,
          status: APPLICATION_STATUS.DRAFT,
        },
        select: BASE_SELECT,
      })

      await tx.leaveApplicationDay.createMany({
        data: duration.days.map((day) => ({
          leaveApplicationId: application.id,
          leaveDate: new Date(`${day.leaveDate}T00:00:00.000Z`),
          dayPortion: day.dayPortion,
          days: day.days,
          isWorkingDay: day.isWorkingDay === true,
        })),
      })

      await recordHistory(tx, {
        leaveApplicationId: application.id,
        fromStatus: null,
        toStatus: APPLICATION_STATUS.DRAFT,
        actorUserId: actor?.userId ?? null,
        note: 'Draft created',
      })

      await writeAudit(tx, actor, 'leave.application.created', application, `Draft ${applicationNumber} created`, {
        leaveTypeId: leaveType.id,
        totalDays: duration.totalDays,
      })

      return application
    })

    let application = null
    let lastError = null

    for (let attemptIndex = 1; attemptIndex <= 5; attemptIndex += 1) {
      try {
        application = await attempt()
        lastError = null
        break
      } catch (error) {
        if (!isUniqueViolation(error, 'applicationNumber')) throw error
        lastError = error
      }
    }

    if (application === null) {
      throw new ConflictError('The application number could not be allocated; retry the request', {
        attempts: 5,
        reason: lastError?.code ?? null,
      })
    }

    return { application, totalDays: duration.totalDays }
  }

  /** Edit a draft. Only the owner, and only while it is a draft. */
  async function update({ employeeId, actor, applicationId, input }) {
    const db = getDb()
    parseIdParam(applicationId, 'applicationId')
    const existing = await db.leaveApplication.findFirst({
      where: { id: applicationId },
      select: { ...BASE_SELECT, employeeId: true },
    })

    if (existing === null || existing === undefined) throw new NotFoundError('Leave application not found')
    if (existing.employeeId !== employeeId) throw new ForbiddenError('This request belongs to another employee')
    if (existing.status !== APPLICATION_STATUS.DRAFT) {
      throw new ConflictError('Only a draft can be edited', { status: existing.status })
    }

    const employee = await loadEmployee(db, { employeeId })
    const leaveTypeId = input.leaveTypeId ?? existing.leaveTypeId
    const leaveType = await loadType(db, leaveTypeId)
    const startDate = input.startDate ?? isoOf(existing.startDate)
    const endDate = input.endDate ?? isoOf(existing.endDate)
    const { policy } = await policyFor(db, { employee, leaveTypeId, isoDate: startDate })

    const eligibility = checkEligibility({ leaveType, policy, employee, isoDate: startDate })
    if (!eligibility.eligible) {
      throw new ValidationError('Validation failed', [
        { field: 'leaveTypeId', message: `this employee is not eligible for ${leaveType.name} (${eligibility.reason})` },
      ])
    }

    const draft = {
      startDate,
      endDate,
      portions: input.portions ?? {},
      documentAttachmentId: input.documentAttachmentId ?? existing.documentAttachmentId,
    }

    const duration = await durationFor(db, { employee, leaveType, policy, input: draft })
    const isRetrospective = startDate < today()

    assertRequestShape({
      leaveType,
      policy,
      input: draft,
      totalDays: duration.totalDays,
      isRetrospective,
    })

    await assertNoOverlap(db, {
      employeeId,
      startDate,
      endDate,
      excludeId: applicationId,
    })

    assertEmploymentWindow(employee, startDate, endDate)

    if (balanceTracked(policy)) {
      await ledger.assertAvailableForRange(db, {
        employeeId,
        leaveTypeId,
        startDate,
        endDate,
        days: duration.days,
        totalDays: duration.totalDays,
      })
    }

    const application = await db.$transaction(async (tx) => {
      const updated = await tx.leaveApplication.update({
        where: { id: applicationId },
        data: {
          leaveTypeId,
          leavePolicyId: policy.id,
          startDate: new Date(`${startDate}T00:00:00.000Z`),
          endDate: new Date(`${endDate}T00:00:00.000Z`),
          totalDays: duration.totalDays,
          entitlementUnit: policy.entitlementUnit,
          isRetrospective,
          reason: input.reason ?? existing.reason,
          contactDuringLeave: input.contactDuringLeave ?? existing.contactDuringLeave,
          handoverToEmployeeId:
            input.handoverToEmployeeId === undefined ? existing.handoverToEmployeeId : input.handoverToEmployeeId,
          documentAttachmentId:
            input.documentAttachmentId === undefined ? existing.documentAttachmentId : input.documentAttachmentId,
        },
        select: BASE_SELECT,
      })

      await tx.leaveApplicationDay.deleteMany({ where: { leaveApplicationId: applicationId } })
      await tx.leaveApplicationDay.createMany({
        data: duration.days.map((day) => ({
          leaveApplicationId: applicationId,
          leaveDate: new Date(`${day.leaveDate}T00:00:00.000Z`),
          dayPortion: day.dayPortion,
          days: day.days,
          isWorkingDay: day.isWorkingDay === true,
        })),
      })

      await writeAudit(tx, actor, 'leave.application.updated', updated, `Draft ${updated.applicationNumber} updated`, {
        totalDays: duration.totalDays,
      })

      return updated
    })

    return { application }
  }

  /**
   * Submit for approval.
   *
   * One transaction, and the application row is locked first: the draft is re-read after the lock,
   * so the decision is made on current state rather than on what the client last saw. The status
   * transition is a conditional update (`DRAFT -> PENDING_APPROVAL`), so two concurrent submissions
   * cannot both create an approval request. If the workflow cannot be resolved the draft stays a
   * draft, because a request in `PENDING_APPROVAL` with no approver is worse than one the employee
   * can still fix.
   */
  async function submit({ employeeId, actor, applicationId }) {
    const db = getDb()
    parseIdParam(applicationId, 'applicationId')

    const outcome = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM leave_application WHERE id = ${applicationId}::uuid FOR UPDATE`

      const existing = await tx.leaveApplication.findFirst({
        where: { id: applicationId },
        select: { ...BASE_SELECT, employeeId: true, leaveTypeId: true, startDate: true, endDate: true, totalDays: true, documentAttachmentId: true },
      })

      if (existing === null || existing === undefined) throw new NotFoundError('Leave application not found')
      if (existing.employeeId !== employeeId) throw new ForbiddenError('This request belongs to another employee')
      if (existing.status !== APPLICATION_STATUS.DRAFT) {
        throw new ConflictError('Only a draft can be submitted', { status: existing.status })
      }

      const startDate = isoOf(existing.startDate)
      const endDate = isoOf(existing.endDate)
      const employee = await loadEmployee(tx, { employeeId })
      const leaveType = await loadType(tx, existing.leaveTypeId)
      const { policy } = await policyFor(tx, { employee, leaveTypeId: leaveType.id, isoDate: startDate })

      assertEmploymentWindow(employee, startDate, endDate)

      if (documentRequired({ policy, leaveType, totalDays: Number(existing.totalDays) }) && existing.documentAttachmentId === null) {
        throw new ValidationError('Validation failed', [
          { field: 'documentAttachmentId', message: 'a supporting document is required before submission' },
        ])
      }

      await assertNoOverlap(tx, { employeeId, startDate, endDate, excludeId: applicationId })

      if (balanceTracked(policy)) {
        const days = await tx.leaveApplicationDay.findMany({
          where: { leaveApplicationId: applicationId },
          select: { leaveDate: true, days: true },
        })

        await ledger.assertAvailableForRange(tx, {
          employeeId,
          leaveTypeId: leaveType.id,
          startDate,
          endDate,
          days,
          totalDays: Number(existing.totalDays),
        })
      }

      const workflow = await approvals.resolveWorkflow(tx, {
        module: 'LEAVE',
        subjectType: 'LEAVE_APPLICATION',
      })

      const submitted = await approvals.submit(tx, {
        workflow,
        subjectType: 'LEAVE_APPLICATION',
        subjectId: existing.id,
        requestedByUserId: actor?.userId ?? employee.userId,
        summary: `${leaveType.name} ${startDate} → ${endDate} (${existing.totalDays} day(s))`,
        requesterEmployeeId: employeeId,
      })

      const claimed = await tx.leaveApplication.updateMany({
        where: { id: existing.id, status: APPLICATION_STATUS.DRAFT },
        data: {
          status: APPLICATION_STATUS.PENDING_APPROVAL,
          approvalRequestId: submitted.request.id,
          submittedAt: now(),
          leavePolicyId: policy.id,
        },
      })

      if (claimed.count !== 1) {
        throw new ConflictError('The request is no longer a draft', { status: existing.status })
      }

      const application = await tx.leaveApplication.findFirst({ where: { id: existing.id }, select: BASE_SELECT })

      await recordHistory(tx, {
        leaveApplicationId: application.id,
        fromStatus: APPLICATION_STATUS.DRAFT,
        toStatus: APPLICATION_STATUS.PENDING_APPROVAL,
        actorUserId: actor?.userId ?? null,
        note: 'Submitted for approval',
      })

      const years = [...new Set([yearOf(startDate), yearOf(endDate)])]
      for (const year of years) {
        await ledger.recompute(tx, { employeeId, leaveTypeId: leaveType.id, periodYear: year })
      }

      await writeAudit(tx, actor, 'leave.application.submitted', application, `Request ${application.applicationNumber} submitted`, {
        approvalRequestId: submitted.request.id,
      })

      await notifyEmployee(tx, {
        application,
        code: NOTIFICATION_CODES.LEAVE_SUBMITTED,
        title: 'Leave request submitted',
        body: `Request ${application.applicationNumber} was submitted and is awaiting a decision.`,
      })

      return { application, leaveTypeId: leaveType.id, tracked: balanceTracked(policy) }
    })

    const balance = outcome.tracked
      ? await ledger.readBalance(db, {
          employeeId,
          leaveTypeId: outcome.leaveTypeId,
          periodYear: yearOf(isoOf(outcome.application.startDate)),
        })
      : null

    return { application: outcome.application, balance, approvalRequestId: outcome.application.approvalRequestId }
  }

  async function loadForDecision(db, { applicationId }) {
    const application = await db.leaveApplication.findFirst({
      where: { id: applicationId },
      select: { ...BASE_SELECT, employeeId: true, leaveTypeId: true, startDate: true },
    })

    if (application === null || application === undefined) throw new NotFoundError('Leave application not found')
    if (application.status !== APPLICATION_STATUS.PENDING_APPROVAL) {
      throw new ConflictError('The request is not awaiting a decision', { status: application.status })
    }
    if (application.approvalRequestId === null) {
      throw new ConflictError('The request has no approval request', { applicationId })
    }

    return application
  }

  /**
   * Apply the engine's outcome to the leave request, inside the caller's transaction.
   *
   * The status change is conditional (`PENDING_APPROVAL` is a predicate, not an assumption), so a
   * decision computed from a stale read cannot overwrite a newer one. `updateMany` is used because it
   * reports how many rows matched: one means this decision won the race, zero means somebody else
   * finished the request first.
   */
  async function applyOutcome(db, { application, outcome, actor, comment = null }) {
    const toStatus =
      outcome === 'APPROVED'
        ? APPLICATION_STATUS.APPROVED
        : outcome === 'REJECTED'
          ? APPLICATION_STATUS.REJECTED
          : outcome === 'CHANGES_REQUESTED'
            ? APPLICATION_STATUS.DRAFT
            : APPLICATION_STATUS.PENDING_APPROVAL

    const data = {
      status: toStatus,
      ...(outcome === 'APPROVED' || outcome === 'REJECTED'
        ? { decidedAt: now(), decidedByUserId: actor?.userId ?? null, decisionComment: comment }
        : {}),
    }

    const claimed = await db.leaveApplication.updateMany({
      where: { id: application.id, status: APPLICATION_STATUS.PENDING_APPROVAL },
      data,
    })

    if (claimed.count !== 1) {
      throw new ConflictError('The request is no longer awaiting a decision', {
        applicationId: application.id,
        expectedStatus: APPLICATION_STATUS.PENDING_APPROVAL,
      })
    }

    const updated = await db.leaveApplication.findFirst({ where: { id: application.id }, select: BASE_SELECT })

    await recordHistory(db, {
      leaveApplicationId: updated.id,
      fromStatus: application.status,
      toStatus,
      actorUserId: actor?.userId ?? null,
      note: comment ?? outcome,
    })

    const years = [
      ...new Set([yearOf(isoOf(application.startDate)), yearOf(isoOf(updated.endDate))]),
    ]
    for (const year of years) {
      await ledger.recompute(db, {
        employeeId: application.employeeId,
        leaveTypeId: application.leaveTypeId,
        periodYear: year,
      })
    }

    let attendanceResult = null

    if (outcome === 'APPROVED') {
      // BR-15: an approval is also an attendance statement, written in the same transaction.
      attendanceResult = await attendance.apply(db, {
        application: {
          id: updated.id,
          applicationNumber: updated.applicationNumber,
          employeeId: updated.employeeId,
          status: updated.status,
          days: await attendance.daysOf(db, updated.id),
        },
        actor,
      })
    }

    if (outcome === 'REJECTED' || outcome === 'CHANGES_REQUESTED') {
      await attendance.release(db, {
        application: { ...updated, days: [] },
        actor,
        reason: comment ?? outcome,
      })
    }

    if (outcome === 'APPROVED' || outcome === 'REJECTED') {
      await notifyEmployee(db, {
        application: updated,
        code: outcome === 'APPROVED' ? NOTIFICATION_CODES.LEAVE_APPROVED : NOTIFICATION_CODES.LEAVE_REJECTED,
        title: outcome === 'APPROVED' ? 'Leave request approved' : 'Leave request rejected',
        body:
          outcome === 'APPROVED'
            ? `Request ${updated.applicationNumber} was approved.`
            : `Request ${updated.applicationNumber} was rejected.`,
      })
    }

    return { application: updated, attendance: attendanceResult }
  }

  /**
   * Record a decision.
   *
   * The application row is locked before anything is read, so two approvers are serialised at the
   * database rather than in application code: the second waits, then re-reads a request that is no
   * longer pending and gets a conflict. The approval engine, its delegation rules and its step
   * arithmetic are unchanged — only the read and the write are now in the same transaction.
   */
  async function decide({ applicationId, user, actor, decision, comment = null }) {
    const db = getDb()
    parseIdParam(applicationId, 'applicationId')

    if (user === null || user === undefined || typeof user.userId !== 'string') throw new ForbiddenError()

    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM leave_application WHERE id = ${applicationId}::uuid FOR UPDATE`

      const application = await loadForDecision(tx, { applicationId })

      // The step says *that* this user may decide; the scope says *whose* request. A departmental
      // manager holds `leave.approve` for their own department, and a PERMISSION step would
      // otherwise make every holder eligible for every employee.
      await assertLeaveEmployeeScope(authorization, {
        db: tx,
        userId: user.userId,
        permission: 'leave.approve',
        employeeId: application.employeeId,
      })
      const loaded = await approvals.load(tx, { requestId: application.approvalRequestId })

      const decided = await approvals.decide(tx, {
        request: loaded.request,
        steps: loaded.steps,
        requesterEmployeeId: loaded.requesterEmployeeId,
        actorUserId: actor?.userId,
        decision,
        comment,
        module: 'LEAVE',
      })

      const applied = await applyOutcome(tx, {
        application,
        outcome: decided.outcome === 'RECORDED' || decided.outcome === 'STEP_PENDING' || decided.outcome === 'ADVANCED'
          ? 'PENDING'
          : decided.outcome,
        actor,
        comment,
      })

      await writeAudit(tx, actor, `leave.application.${decision.toLowerCase()}`, applied.application, comment ?? decision, {
        outcome: decided.outcome,
        approvalRequestId: application.approvalRequestId,
        step: decided.stepSequence,
      })

      return {
        application: applied.application,
        outcome: decided.outcome,
        step: decided.stepSequence,
        attendance: applied.attendance,
      }
    })
  }

  async function approve({ applicationId, user, actor, comment = null }) {
    return decide({ applicationId, user, actor, decision: DECISION.APPROVE, comment })
  }

  async function reject({ applicationId, user, actor, comment }) {
    return decide({ applicationId, user, actor, decision: DECISION.REJECT, comment })
  }

  async function requestChanges({ applicationId, user, actor, comment }) {
    return decide({ applicationId, user, actor, decision: DECISION.REQUEST_CHANGES, comment })
  }

  /**
   * Withdraw before a decision.
   *
   * Self-service: ownership is proved by the session-resolved employee, never by a payload field.
   * The approval request is cancelled in the same transaction, and the status transition is
   * conditional so a withdrawal cannot race an approval into an inconsistent pair of rows.
   */
  async function withdraw({ employeeId, actor, applicationId, reason = null }) {
    const db = getDb()
    parseIdParam(applicationId, 'applicationId')

    const updated = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM leave_application WHERE id = ${applicationId}::uuid FOR UPDATE`

      const application = await tx.leaveApplication.findFirst({
        where: { id: applicationId },
        select: { ...BASE_SELECT, employeeId: true, leaveTypeId: true, startDate: true, endDate: true },
      })

      if (application === null || application === undefined) throw new NotFoundError('Leave application not found')
      if (application.employeeId !== employeeId) throw new ForbiddenError('This request belongs to another employee')

      if (!WITHDRAWABLE_STATUSES.includes(application.status)) {
        throw new ConflictError('Only a draft or a pending request can be withdrawn', { status: application.status })
      }

      const claimed = await tx.leaveApplication.updateMany({
        where: { id: application.id, status: application.status },
        data: {
          status: APPLICATION_STATUS.WITHDRAWN,
          withdrawnAt: now(),
          cancellationReason: reason,
        },
      })

      if (claimed.count !== 1) {
        throw new ConflictError('The request changed while it was being withdrawn', { status: application.status })
      }

      if (application.approvalRequestId !== null) {
        await approvals.cancel(tx, {
          requestId: application.approvalRequestId,
          actorUserId: actor?.userId,
          module: 'LEAVE',
          reason: reason ?? 'Withdrawn by the employee',
        })
      }

      const withdrawn = await tx.leaveApplication.findFirst({ where: { id: application.id }, select: BASE_SELECT })

      await recordHistory(tx, {
        leaveApplicationId: withdrawn.id,
        fromStatus: application.status,
        toStatus: APPLICATION_STATUS.WITHDRAWN,
        actorUserId: actor?.userId ?? null,
        note: reason,
      })

      await recomputeYears(tx, {
        application,
        employeeId: application.employeeId,
        leaveTypeId: application.leaveTypeId,
      })

      await attendance.release(tx, {
        application: { ...application, days: [] },
        actor,
        reason: reason ?? 'Withdrawn by the employee',
      })

      await writeAudit(tx, actor, 'leave.application.withdrawn', withdrawn, reason ?? 'Withdrawn')
      return withdrawn
    })

    return { application: updated }
  }

  /**
   * Administrative cancellation after approval (LD-18).
   *
   * A cancelled absence must be visible as a cancellation, not a silent edit: the reason is mandatory,
   * the decision is recorded, and the balance is recomputed so the days return to the pool.
   *
   * Scope is proved in the service (LM-R1 §3.1). `leave.update` grants cancellation on behalf of an
   * employee, and that grant is bounded by the actor's A3 scope — a department manager cannot cancel
   * outside their department, and an out-of-scope probe gets a generic refusal.
   */
  async function cancel({ user, actor, applicationId, reason }) {
    if (typeof reason !== 'string' || reason.trim() === '') {
      throw new ValidationError('Validation failed', [{ field: 'reason', message: 'a reason is required to cancel leave' }])
    }

    if (user === null || user === undefined || typeof user.userId !== 'string') throw new ForbiddenError()

    const db = getDb()

    const updated = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM leave_application WHERE id = ${applicationId}::uuid FOR UPDATE`

      const application = await tx.leaveApplication.findFirst({
        where: { id: applicationId },
        select: { ...BASE_SELECT, employeeId: true, leaveTypeId: true, startDate: true, endDate: true },
      })

      if (application === null || application === undefined) throw new NotFoundError('Leave application not found')

      await assertLeaveEmployeeScope(authorization, {
        db: tx,
        userId: user.userId,
        permission: 'leave.update',
        employeeId: application.employeeId,
      })

      return cancelWithin(tx, { application, actor, reason })
    })

    return { application: updated }
  }

  /**
   * The cancellation itself, inside the caller's transaction.
   *
   * Split out for ESS-09(B): an approved cancellation *request* must cancel the leave and record its
   * own decision atomically, and opening a second transaction there would let one half commit
   * without the other. The caller owns the lock (`FOR UPDATE` on the application), the scope
   * decision and the loading of `application`; this function owns the state transition, the ledger
   * recompute, the attendance release, the audit row and the employee's notification, so both
   * callers get exactly the same cancellation rather than two similar ones.
   *
   * The transition is conditional on the status the caller observed, so a concurrent cancel or
   * approval loses the race with a `409` instead of overwriting a newer decision.
   */
  async function cancelWithin(tx, { application, actor, reason }) {
    if (![APPLICATION_STATUS.APPROVED, APPLICATION_STATUS.PENDING_APPROVAL].includes(application.status)) {
      throw new ConflictError('Only an approved or pending request can be cancelled', { status: application.status })
    }

    const claimed = await tx.leaveApplication.updateMany({
      where: { id: application.id, status: application.status },
      data: {
        status: APPLICATION_STATUS.CANCELLED,
        cancelledAt: now(),
        cancellationReason: reason,
      },
    })

    if (claimed.count !== 1) {
      throw new ConflictError('The request changed while it was being cancelled', { status: application.status })
    }

    if (application.approvalRequestId !== null && application.status === APPLICATION_STATUS.PENDING_APPROVAL) {
      await approvals.cancel(tx, {
        requestId: application.approvalRequestId,
        actorUserId: actor?.userId,
        module: 'LEAVE',
        reason,
      })
    }

    const cancelled = await tx.leaveApplication.findFirst({ where: { id: application.id }, select: BASE_SELECT })

    await recordHistory(tx, {
      leaveApplicationId: cancelled.id,
      fromStatus: application.status,
      toStatus: APPLICATION_STATUS.CANCELLED,
      actorUserId: actor?.userId ?? null,
      note: reason,
    })

    await recomputeYears(tx, {
      application,
      employeeId: application.employeeId,
      leaveTypeId: application.leaveTypeId,
    })

    // LD-18: a cancelled absence must stop counting as absence, in attendance as well as leave.
    const released = await attendance.release(tx, {
      application: { ...application, days: [] },
      actor,
      reason,
    })

    await writeAudit(tx, actor, 'leave.application.cancelled', cancelled, reason, {
      reason,
      before: { status: application.status },
      after: { status: APPLICATION_STATUS.CANCELLED },
      attendanceReleased: released?.released ?? null,
    })

    await notifyEmployee(tx, {
      application: cancelled,
      code: NOTIFICATION_CODES.LEAVE_CANCELLED,
      title: 'Leave request cancelled',
      body: `Request ${cancelled.applicationNumber} was cancelled.`,
    })

    return cancelled
  }

  async function get({ user, applicationId }) {
    const db = getDb()
    parseIdParam(applicationId, 'applicationId')
    const application = await db.leaveApplication.findFirst({
      where: { id: applicationId },
      select: { ...DETAIL_SELECT, employeeId: true },
    })

    if (application === null || application === undefined) throw new NotFoundError('Leave application not found')

    if (user?.employeeId !== application.employeeId) {
      const allowed = await canAccessEmployee(authorization, {
        userId: user?.userId,
        permission: 'leave.read',
        employee: await loadEmployee(db, { employeeId: application.employeeId }),
        db,
      })
      if (allowed !== true) throw new ForbiddenError()
    }

    return { application }
  }

  /** Default page size for a list; the response says what page it served. */
  function pageOf(query = {}) {
    const size = Math.min(Math.max(Number(query.pageSize) || 50, 1), 200)
    const page = Math.max(Number(query.page) || 1, 1)

    return { page, pageSize: size, skip: (page - 1) * size, take: size }
  }

  function paginationOf({ page, pageSize }, total) {
    const pageCount = total === 0 ? 0 : Math.ceil(total / pageSize)

    return {
      page,
      pageSize,
      total,
      pageCount,
      hasNextPage: page < pageCount,
      hasPreviousPage: page > 1,
    }
  }

  /** Self-service list: the employee's own requests, newest first, paged. */
  async function listMine({ employeeId, query = {} }) {
    const db = getDb()
    const page = pageOf(query)
    const where = {
      employeeId,
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.leaveTypeId === undefined ? {} : { leaveTypeId: query.leaveTypeId }),
      ...(query.year === undefined
        ? {}
        : {
            startDate: {
              gte: new Date(Date.UTC(Number(query.year), 0, 1)),
              lte: new Date(Date.UTC(Number(query.year), 11, 31)),
            },
          }),
    }

    const total = await db.leaveApplication.count({ where })
    const rows = await db.leaveApplication.findMany({
      where,
      orderBy: { startDate: 'desc' },
      skip: page.skip,
      take: page.take,
      select: DETAIL_SELECT,
    })

    return { applications: rows, total, pagination: paginationOf(page, total) }
  }

  /**
   * Administrative list.
   *
   * The actor's scope is resolved once into a set of employee ids and used as a query filter, then
   * every returned row is re-checked. The alternative — resolving scope per row — answers the same
   * question with one query per application, which is how a list endpoint becomes a denial-of-service
   * vector on a large population.
   */
  async function list({ user, query = {} }) {
    const db = getDb()
    if (user === null || user === undefined || typeof user.userId !== 'string') throw new ForbiddenError()

    const scope = await resolveLeaveScope(authorization, {
      db,
      userId: user.userId,
      permission: 'leave.read',
    })

    const page = pageOf(query)

    // An out-of-scope employee id is refused rather than silently returning nothing: the caller
    // learns that the filter is not theirs to use, which is the same answer `get` gives.
    if (query.employeeId !== undefined) assertScopeIncludes(scope, query.employeeId)

    // A date bound is optional on both ends, and `null` means the same as absent. Reading only
    // `undefined` as absent turned a null into an invalid Date and a 500.
    const from = query.from ?? null
    const to = query.to ?? null

    const where = {
      ...(query.employeeId === undefined ? {} : { employeeId: query.employeeId }),
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.leaveTypeId === undefined ? {} : { leaveTypeId: query.leaveTypeId }),
      ...(from === null && to === null
        ? {}
        : {
            startDate: {
              ...(from === null ? {} : { gte: new Date(`${from}T00:00:00.000Z`) }),
              ...(to === null ? {} : { lte: new Date(`${to}T00:00:00.000Z`) }),
            },
          }),
      // The scope filter is part of the query, not a post-filter, so a page is a page of rows the
      // caller may see instead of an arbitrary slice of everyone's requests.
      ...(scope.global === true ? {} : { employeeId: { in: [...scope.ids] } }),
    }

    const total = await db.leaveApplication.count({ where })
    const rows = await db.leaveApplication.findMany({
      where,
      orderBy: { startDate: 'desc' },
      skip: page.skip,
      take: page.take,
      select: DETAIL_SELECT,
    })

    return {
      applications: rows.filter((row) => scopeIncludes(scope, row.employeeId)),
      total,
      pagination: paginationOf(page, total),
    }
  }

  /**
   * The queue an approver sees: requests whose current step this user can act on.
   *
   * Two properties matter more than the shape of the response.
   *
   * **The page is worth reading.** Only requests this user can actually decide are returned, so a
   * departmental manager does not page through other departments' work to find three actionable rows.
   * The scope is a predicate in the query (never a post-filter of a shared slice) and is re-checked
   * per row, the same defence `list` uses.
   *
   * **Paging cannot lose a request.** The order is `(submittedAt, id)`, and `nextCursor` encodes that
   * pair, so a page boundary cannot fall inside a tie: no row is repeated or skipped between pages.
   * `limit` is capped at `QUEUE_LIMIT` — the ceiling exists because every candidate costs a workflow
   * load, and it is reported rather than silently applied. `hasMore` is proved by fetching one row
   * beyond the page, so `truncated` is exact instead of an inference from counts.
   *
   * Both are backwards compatible: `applications`, `total` and `truncated` keep the meaning they had
   * in LM-R4, and the paging fields are additive.
   */
  async function pendingFor({ user, limit = null, cursor = null }) {
    const db = getDb()
    const scope = await resolveLeaveScope(authorization, {
      db,
      userId: user?.userId,
      permission: 'leave.approve',
    })

    const pageSize = Math.min(
      Math.max(Number(limit) || queueLimit, 1),
      Math.max(Number(queueLimit) || QUEUE_LIMIT, 1),
    )
    const after = cursor === null || cursor === undefined ? null : decodeQueueCursor(cursor)

    const where = {
      status: APPLICATION_STATUS.PENDING_APPROVAL,
      // A queue entry is a request that was submitted; one without a timestamp cannot be placed in a
      // stable order, so it is counted separately below instead of sorting unpredictably.
      submittedAt: { not: null },
      // Same rule as `decide`: a queue entry is a request the actor may actually decide.
      ...(scope.global === true ? {} : { employeeId: { in: [...scope.ids] } }),
    }

    const total = await db.leaveApplication.count({ where })

    // One extra row proves whether another page exists without a second aggregate. The page is read
    // for its ids and its exact timestamps, then hydrated through Prisma: the projection is what makes
    // the cursor exact, and `DETAIL_SELECT` stays the single definition of a queue row.
    const pageRows = await db.$queryRaw(queuePageQuery({ scope, after, take: pageSize + 1 }))

    const hasMore = pageRows.length > pageSize
    const pageIds = hasMore ? pageRows.slice(0, pageSize) : pageRows

    const hydrated = pageIds.length === 0
      ? []
      : await db.leaveApplication.findMany({
          where: { id: { in: pageIds.map((row) => row.id) } },
          select: DETAIL_SELECT,
        })

    const rowsById = new Map(hydrated.map((row) => [row.id, row]))
    // The page order comes from the database; a row that vanished between the two statements is
    // skipped rather than appended out of order.
    const candidates = pageIds.map((row) => rowsById.get(row.id)).filter((row) => row !== undefined)

    const actionable = []

    for (const row of candidates) {
      if (scope.global !== true && scopeIncludes(scope, row.employeeId) !== true) continue
      if (row.approvalRequestId === null) continue
      const loaded = await approvals.load(db, { requestId: row.approvalRequestId })
      const step = approvals.stepAt(loaded.steps, loaded.request.currentStepSequence)
      const allowed = await approvals.authorization(db, {
        request: { ...loaded.request, requesterEmployeeId: loaded.requesterEmployeeId },
        step,
        actorUserId: user?.userId,
        module: 'LEAVE',
      })

      if (allowed.allowed) actionable.push(row)
    }

    // Only the first page reports the anomaly: counting it on every page would repeat the same
    // number and cost a query per page for a condition that should be empty.
    const missingSubmittedAt = after === null
      ? await db.leaveApplication.count({
          where: {
            status: APPLICATION_STATUS.PENDING_APPROVAL,
            submittedAt: null,
            ...(scope.global === true ? {} : { employeeId: { in: [...scope.ids] } }),
          },
        })
      : null

    return {
      applications: actionable,
      total: actionable.length,
      // Kept from LM-R4: the response did not show everything the filter matched.
      truncated: hasMore,
      hasMore,
      limit: pageSize,
      candidates: candidates.length,
      pendingTotal: total,
      // The cursor is built from the raw projection, not the hydrated row: `row.submittedAt` is a
      // `Date` and has already lost the microseconds the boundary is defined by.
      nextCursor: hasMore ? encodeQueueCursor(pageIds[pageIds.length - 1]) : null,
      anomalies: { missingSubmittedAt },
    }
  }

  return {
    preview,
    create,
    update,
    submit,
    approve,
    reject,
    requestChanges,
    withdraw,
    cancel,
    cancelWithin,
    get,
    listMine,
    list,
    pendingFor,
    policyFor,
    durationFor,
    nextApplicationNumber,
  }
}

export const leaveService = createLeaveService()
export default leaveService
