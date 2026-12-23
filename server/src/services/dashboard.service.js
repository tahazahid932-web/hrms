import { ForbiddenError } from '../utils/AppError.js'
import { authorizationService as defaultAuthorization } from './authorization.service.js'
import { employeeService as defaultEmployeeService } from './employee.service.js'
import { leaveService as defaultLeaveService } from './leave.service.js'

/**
 * The dashboard summary (roadmap phase 4).
 *
 * A dashboard is where a product is most tempted to invent numbers, so this endpoint has one rule:
 * **every value comes from an existing service that already enforces its own permission and its own
 * scope.** Nothing is counted here that another module would refuse to show on its own screen.
 *
 * Two sections exist because two endpoints can support one truthfully:
 *
 * | Section | Permission | Source | Value |
 * | --- | --- | --- | --- |
 * | `workforce` | `employee.read` | `employeeService.list` | employees in the caller's scope |
 * | `leave` | `leave.approve` | `leaveService.pendingFor` | requests awaiting a decision in scope |
 *
 * Each is reported as `included: true` with `data`, or `included: false` with a `reason`. The
 * difference matters to the client: an omitted section renders as an explanation, while a `0` is a
 * fact the server stands behind. A section is never omitted because it was empty.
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
 * Deliberately absent: trends, totals across modules, charts, "attendance today" and anything that
 * would need a query written here instead of in the module that owns the rule. A section arrives
 * with the screen that can act on it.
 */

export const DASHBOARD_SECTION = Object.freeze({
  WORKFORCE: 'workforce',
  LEAVE: 'leave',
})

export const SECTION_OMISSION = Object.freeze({
  PERMISSION_NOT_HELD: 'PERMISSION_NOT_HELD',
  FORBIDDEN: 'FORBIDDEN',
  UNAVAILABLE: 'UNAVAILABLE',
})

/** The permission each section needs. Exported so a client can be tested against one list. */
export const SECTION_PERMISSION = Object.freeze({
  [DASHBOARD_SECTION.WORKFORCE]: 'employee.read',
  [DASHBOARD_SECTION.LEAVE]: 'leave.approve',
})

export function createDashboardService({
  authorization = defaultAuthorization,
  employees = defaultEmployeeService,
  leave = defaultLeaveService,
  now = () => new Date(),
  logger = console,
} = {}) {
  async function section({ key, userId, read }) {
    const permission = SECTION_PERMISSION[key]

    const held = await authorization.hasPermission(userId, permission)
    if (held !== true) {
      return { key, permission, included: false, reason: SECTION_OMISSION.PERMISSION_NOT_HELD }
    }

    try {
      return { key, permission, included: true, data: await read() }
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
    const sections = []

    sections.push(
      await section({
        key: DASHBOARD_SECTION.WORKFORCE,
        userId,
        // The directory applies the employee scope filter and re-checks every row it returns, so
        // this total is the same number `GET /employees` would report to the same caller.
        read: async () => {
          const page = await employees.list({ page: 1, pageSize: 1 }, { userId })
          return { employees: page?.pagination?.total ?? 0 }
        },
      }),
    )

    sections.push(
      await section({
        key: DASHBOARD_SECTION.LEAVE,
        userId,
        // `pendingFor` resolves the approver's scope and counts what the filter matched; `limit: 1`
        // keeps the read small while the count stays the whole in-scope queue.
        read: async () => {
          const queue = await leave.pendingFor({ user: { userId }, limit: 1 })
          return { pendingApprovals: queue?.pendingTotal ?? 0 }
        },
      }),
    )

    return { generatedAt: now().toISOString(), sections }
  }

  return { summary }
}

export const dashboardService = createDashboardService()

export default dashboardService
