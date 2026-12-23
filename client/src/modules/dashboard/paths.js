/**
 * The dashboard destinations.
 *
 * Six screens, one per audience: five system roles and employee self-service. They are separate
 * pages, not one page with a different heading, so they are separate paths — a role's own address is
 * something a person can bookmark, and a bookmark that lands on someone else's dashboard would be a
 * bug rather than a convenience.
 *
 * The neutral route is the one destination that belongs to no role. It is where an account lands
 * when no dashboard can be resolved for it (no role and no employee record, a role this build has no
 * dashboard for, or two roles that leave the choice ambiguous). Failing closed needs a real place to
 * fail to, and a 404 is not it.
 *
 * These are addresses, not authority: every number on every one of these screens still comes from an
 * endpoint that checks the caller's permissions and scope.
 */

export const DASHBOARD_ROUTES = Object.freeze({
  SYSTEM_ADMIN: '/admin/dashboard',
  HR_ADMIN: '/hr/dashboard',
  HR_MANAGER: '/hr-manager/dashboard',
  OPERATIONS_MANAGER: '/operations/dashboard',
  DEPARTMENT_MANAGER: '/department/dashboard',
  /** Employee self-service, for an account that owns an employee record and no system role. */
  EMPLOYEE_SELF_SERVICE: '/employee/dashboard',
  /** No dashboard could be resolved. Explains why and offers what the session can reach. */
  NEUTRAL: '/dashboard',
})

/** Every path above, for the router and the tests that check each one is declared. */
export const DASHBOARD_PATHS = Object.freeze(Object.values(DASHBOARD_ROUTES))

export default DASHBOARD_ROUTES
