import { serialiseQuery } from '../../lib/query.js'

/**
 * Leave administration routes, and the two self-service ones the module adds.
 *
 * Eight administration destinations and one employee screen:
 *
 * - `/leave/requests` and `/leave/requests/:applicationId` — every application in scope, and one in
 *   full. A request has a detail page because its days, its history and its decisions do not fit a
 *   table row.
 * - `/leave/queue` — the cursor-based approval queue. It is a screen of its own rather than a filter
 *   over `/leave/requests` because it is a different read with a different permission: reading the
 *   list needs `leave.read`, seeing what is waiting on you needs `leave.approve`.
 * - `/leave/types` — leave types, the policies under them, and the per-employee policy assignments.
 *   One screen, not three: a policy is meaningless without the type it belongs to, and the override
 *   dialog needs both.
 * - `/leave/balances` — one employee's balance statement, keyed by `?employeeId=` for the same reason
 *   the schedule assignments screen is: the API's balance read is per employee and the screen without
 *   the parameter is the same screen asking who.
 * - `/leave/accrual` — the monthly run and the four ledger operations, plus reconciliation.
 * - `/leave/reports` — the four reports, one tab each.
 * - `/leave/cancellations` — the review queue for requests to cancel an approved leave.
 *
 * The employee screen is `/employee/leave`: balances, an application and its preview, and the
 * employee's own requests. It lives under `/employee` because that is where self-service lives, and
 * every path is built from these constants so a screen cannot link somewhere else by accident.
 */

export const LEAVE_ROUTES = Object.freeze({
  REQUESTS: '/leave/requests',
  REQUEST_DETAIL: '/leave/requests/:applicationId',
  QUEUE: '/leave/queue',
  TYPES: '/leave/types',
  POLICIES: '/leave/policies',
  BALANCES: '/leave/balances',
  ACCRUAL: '/leave/accrual',
  REPORTS: '/leave/reports',
  CANCELLATIONS: '/leave/cancellations',
  MY_LEAVE: '/employee/leave',
})

export const LEAVE_PREFIX = '/leave'

/** One application's page, or `null` when the row carries no identifier to link with. */
export function leaveRequestPath(application) {
  const id = typeof application === 'string' ? application : application?.id
  if (typeof id !== 'string' || id === '') return null
  return `/leave/requests/${encodeURIComponent(id)}`
}

/**
 * The balances screen, optionally for one employee.
 *
 * The employee is a query parameter and not a path segment: it is a filter over one per-employee
 * read, and `/leave/balances?employeeId=…` is a link somebody can paste into a message.
 *
 * @param {{ employeeId?: string|null, periodYear?: number|string|null }} [filters]
 */
export function leaveBalancesPath(filters = {}) {
  const query = serialiseQuery({
    employeeId: filters.employeeId ?? null,
    periodYear: filters.periodYear ?? null,
  })

  return query === '' ? LEAVE_ROUTES.BALANCES : `${LEAVE_ROUTES.BALANCES}?${query}`
}

/** True for a path inside leave administration. */
export function isLeaveAdminPath(pathname) {
  return (
    typeof pathname === 'string' &&
    (pathname === LEAVE_PREFIX || pathname.startsWith(`${LEAVE_PREFIX}/`))
  )
}

export default LEAVE_ROUTES
