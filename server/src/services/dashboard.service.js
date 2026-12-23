import { ForbiddenError } from '../utils/AppError.js'
import { businessToday } from '../utils/businessDate.js'
import { authorizationService as defaultAuthorization } from './authorization.service.js'
import { attendanceService as defaultAttendanceService } from './attendance.service.js'
import { attendanceCorrectionService as defaultCorrectionService } from './attendanceCorrection.service.js'
import { employeeService as defaultEmployeeService } from './employee.service.js'
import { essLeaveCancellationService as defaultCancellationService } from './essLeaveCancellation.service.js'
import { essProfileChangeService as defaultProfileChangeService } from './essProfileChange.service.js'
import { leaveReportService as defaultLeaveReportService } from './leaveReport.service.js'
import { leaveService as defaultLeaveService } from './leave.service.js'

/**
 * The dashboard summary (roadmap phase 4).
 *
 * A dashboard is where a product is most tempted to invent numbers, so this endpoint has one rule:
 * **every value comes from an existing service that already enforces its own permission and its own
 * scope.** Nothing is counted here that another module would refuse to show on its own screen.
 *
 * | Section | Permission | Source | Value |
 * | --- | --- | --- | --- |
 * | `workforce` | `employee.read` | `employeeService.list` | employees in the caller's scope |
 * | `attendanceToday` | `attendance.read` | `attendanceService.summary` | today's records by status, in scope |
 * | `leave` | `leave.approve` | `leaveService.pendingFor` | requests awaiting a decision in scope |
 * | `leaveCancellations` | `leave.update` | `essLeaveCancellationService.listForReview` | cancellation requests awaiting a decision |
 * | `attendanceCorrections` | `attendance.approve` | `attendanceCorrectionService.queue` | corrections awaiting a decision |
 * | `profileChanges` | `employee.update` | `essProfileChangeService.listForReview` | profile changes awaiting a decision |
 * | `leaveBalances` | `leave_balance.read` | `leaveReportService.liability` | available days per balance, in scope |
 *
 * Each section is reported as `included: true` with `data`, or `included: false` with a `reason`.
 * The difference matters to the client: an omitted section renders as an explanation, while a `0` is
 * a fact the server stands behind. A section is never omitted because it was empty.
 *
 * Every permission above is the one that the screen behind the count requires, so no section can be
 * counted from a queue its holder could not open:
 *
 * - `workforce` — `GET /employees` needs `employee.read`.
 * - `attendanceToday` — `GET /attendance/summary` needs `attendance.read`.
 * - `leave` — `GET /leave/queue` needs `leave.approve`.
 * - `leaveCancellations` — `GET /leave-cancellation-requests` needs `leave.update`.
 * - `attendanceCorrections` — the *decision* needs `attendance.approve`. The queue itself is
 *   readable with `attendance.read`, but this section counts work waiting for the caller's decision,
 *   so it is offered only to accounts that can decide. An operations manager reads the queue from its
 *   own screen and gets today's attendance here instead.
 * - `profileChanges` — `GET /profile-change-requests` needs `employee.update`.
 * - `leaveBalances` — `GET /leave/reports/liability` needs `leave_balance.read`.
 *
 * Scope is not re-implemented. Each reader is the module's own query, so the numbers are the ones
 * that module would report to the same caller: a department manager counts their department, an
 * operations manager their branch, an administrator everything. No section returns a named employee,
 * a value an employee proposed, or any other personal detail — counts and an aggregate of days.
 *
 * Three refusals are distinguished:
 *
 * - `PERMISSION_NOT_HELD` — the account does not hold the permission. Reported before any service is
 *   called, using the same resolver the route guards use.
 * - `FORBIDDEN` — the permission is held but the service still refused (its scope rule reaches
 *   nothing, or the row filter found nothing it would let through). Reported, not raised.
 * - `UNAVAILABLE` — the section failed for another reason. The reason is logged and the rest of the
 *   dashboard still answers, because one broken panel should not blank the page.
 *
 * Deliberately absent: trends, charts, monetary figures and anything that would need a query written
 * here instead of in the module that owns the rule.
 */

export const DASHBOARD_SECTION = Object.freeze({
  WORKFORCE: 'workforce',
  ATTENDANCE_TODAY: 'attendanceToday',
  LEAVE: 'leave',
  LEAVE_CANCELLATIONS: 'leaveCancellations',
  ATTENDANCE_CORRECTIONS: 'attendanceCorrections',
  PROFILE_CHANGES: 'profileChanges',
  LEAVE_BALANCES: 'leaveBalances',
})

export const SECTION_OMISSION = Object.freeze({
  PERMISSION_NOT_HELD: 'PERMISSION_NOT_HELD',
  FORBIDDEN: 'FORBIDDEN',
  UNAVAILABLE: 'UNAVAILABLE',
})

/** The permission each section needs. Exported so a client can be tested against one list. */
export const SECTION_PERMISSION = Object.freeze({
  [DASHBOARD_SECTION.WORKFORCE]: 'employee.read',
  [DASHBOARD_SECTION.ATTENDANCE_TODAY]: 'attendance.read',
  [DASHBOARD_SECTION.LEAVE]: 'leave.approve',
  [DASHBOARD_SECTION.LEAVE_CANCELLATIONS]: 'leave.update',
  [DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS]: 'attendance.approve',
  [DASHBOARD_SECTION.PROFILE_CHANGES]: 'employee.update',
  [DASHBOARD_SECTION.LEAVE_BALANCES]: 'leave_balance.read',
})

/** A queue read by its first row only: the count covers the whole queue, the row is discarded. */
const FIRST_PENDING = Object.freeze({ page: 1, pageSize: 1, status: 'PENDING' })

/** Status keys in a stable order, so two identical counts serialize identically. */
function sortCounts(counts) {
  return Object.fromEntries(
    Object.entries(counts ?? {}).sort(([left], [right]) => (left < right ? -1 : 1)),
  )
}

export function createDashboardService({
  authorization = defaultAuthorization,
  employees = defaultEmployeeService,
  leave = defaultLeaveService,
  attendance = defaultAttendanceService,
  corrections = defaultCorrectionService,
  cancellations = defaultCancellationService,
  profileChanges = defaultProfileChangeService,
  leaveReports = defaultLeaveReportService,
  now = () => new Date(),
  logger = console,
} = {}) {
  /**
   * The readers, in the order they are reported: the population, the state of today, the queues that
   * hold work, then the balance behind it.
   */
  const sections = [
    {
      key: DASHBOARD_SECTION.WORKFORCE,
      // The directory applies the employee scope filter and re-checks every row it returns, so this
      // total is the same number `GET /employees` would report to the same caller.
      read: async ({ userId }) => {
        const page = await employees.list({ page: 1, pageSize: 1 }, { userId })
        return { employees: page?.pagination?.total ?? 0 }
      },
    },
    {
      key: DASHBOARD_SECTION.ATTENDANCE_TODAY,
      // One day, grouped by status, through the report the attendance screen reads. A status with no
      // record is absent from `byStatus` rather than present as a zero.
      read: async ({ userId, today }) => {
        const report = await attendance.summary({ from: today, to: today, groupBy: 'status' }, { userId })
        return {
          date: report?.from ?? today,
          records: report?.totals?.records ?? 0,
          byStatus: sortCounts(report?.byStatus),
        }
      },
    },
    {
      key: DASHBOARD_SECTION.LEAVE,
      // `pendingFor` resolves the approver's scope and counts what the filter matched; `limit: 1`
      // keeps the read small while the count stays the whole in-scope queue.
      read: async ({ userId }) => {
        const queue = await leave.pendingFor({ user: { userId }, limit: 1 })
        return { pendingApprovals: queue?.pendingTotal ?? 0 }
      },
    },
    {
      key: DASHBOARD_SECTION.LEAVE_CANCELLATIONS,
      read: async ({ userId }) => {
        const queue = await cancellations.listForReview({ user: { id: userId }, query: FIRST_PENDING })
        return { pendingCancellations: queue?.pagination?.total ?? 0 }
      },
    },
    {
      key: DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS,
      read: async ({ userId }) => {
        const queue = await corrections.queue(FIRST_PENDING, { userId })
        return { pendingCorrections: queue?.pagination?.total ?? 0 }
      },
    },
    {
      key: DASHBOARD_SECTION.PROFILE_CHANGES,
      read: async ({ userId }) => {
        const queue = await profileChanges.listForReview({ user: { id: userId }, query: FIRST_PENDING })
        return { pendingProfileChanges: queue?.pagination?.total ?? 0 }
      },
    },
    {
      key: DASHBOARD_SECTION.LEAVE_BALANCES,
      // The liability report derives every balance from the ledger, which is the only figure a stale
      // cache row cannot inflate. It is reduced here to two totals; the per-employee rows stay on the
      // report that owns them. `balances` counts employee/leave-type pairs, not employees.
      read: async ({ userId, year }) => {
        const report = await leaveReports.liability({ user: { userId }, periodYear: year })
        return {
          periodYear: report?.periodYear ?? year,
          balances: report?.rows?.length ?? 0,
          availableDays: report?.totalDays ?? 0,
        }
      },
    },
  ]

  async function section({ key, userId, today, year, read }) {
    const permission = SECTION_PERMISSION[key]

    const held = await authorization.hasPermission(userId, permission)
    if (held !== true) {
      return { key, permission, included: false, reason: SECTION_OMISSION.PERMISSION_NOT_HELD }
    }

    try {
      return { key, permission, included: true, data: await read({ userId, today, year }) }
    } catch (error) {
      if (error instanceof ForbiddenError) {
        return { key, permission, included: false, reason: SECTION_OMISSION.FORBIDDEN }
      }

      logger.warn(`Dashboard section ${key} is unavailable: ${error?.message ?? error}`)
      return { key, permission, included: false, reason: SECTION_OMISSION.UNAVAILABLE }
    }
  }

  /**
   * The panels this account may see, in a fixed order.
   *
   * @param {{ userId: string }} input the authenticated account, from the session
   * @returns {Promise<{ generatedAt: string, sections: object[] }>}
   */
  async function summary({ userId }) {
    const instant = now()
    const today = businessToday(instant)
    const year = Number(today.slice(0, 4))

    const result = []

    for (const { key, read } of sections) {
      result.push(await section({ key, userId, today, year, read }))
    }

    return { generatedAt: instant.toISOString(), sections: result }
  }

  return { summary }
}

export const dashboardService = createDashboardService()

export default dashboardService
