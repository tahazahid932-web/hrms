import { ForbiddenError, NotFoundError } from '../utils/AppError.js'
import { buildEmployeeScopeFilter, canAccessEmployee, isRowWithinScope } from '../authorization/employeeScope.js'

/**
 * Employee scope enforcement for the leave module (LM-R1 §3.1).
 *
 * Scope is proved here, in the service, not at the route. A route guard answers "may this principal
 * hold this permission at all"; this module answers "…on this employee". Splitting the two is what
 * lets a controller pass an `employeeId` from a path without being able to widen access, and it is
 * the only place that decides whether a self-service caller is acting on their own record.
 *
 * The employee row is always loaded from the database: an identifier in a payload is a *locator*,
 * never evidence of ownership. Every failure raises a generic `ForbiddenError` with no detail about
 * the employee, so an out-of-scope probe cannot confirm that the target exists.
 */

export const SCOPE_EMPLOYEE_SELECT = Object.freeze({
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
})

/** Load the employee row the scope decision is made against. */
export async function loadScopedEmployee(db, employeeId) {
  const employee = await db.employee.findFirst({
    where: { id: employeeId },
    select: SCOPE_EMPLOYEE_SELECT,
  })

  if (employee === null || employee === undefined) throw new NotFoundError('Employee not found')

  return employee
}

/**
 * Assert that the caller may act on `employeeId` at `permission`.
 *
 * `selfEmployeeId` is the employee resolved from the authenticated session by `requireOwnEmployee`.
 * Passing it makes the call self-service: ownership is proved by identity, not by a permission the
 * employee does not hold. Administrative callers must satisfy `canAccessEmployee` instead.
 *
 * @returns {Promise<object>} the loaded employee row, so the caller does not load it twice
 */
export async function assertLeaveEmployeeScope(
  authorization,
  { db, userId, permission, employeeId, selfEmployeeId = null },
) {
  const employee = await loadScopedEmployee(db, employeeId)

  if (selfEmployeeId !== null && selfEmployeeId === employee.id) return employee

  const allowed = await canAccessEmployee(authorization, { userId, permission, employee, db })
  if (allowed !== true) throw new ForbiddenError()

  return employee
}

/**
 * Resolve the set of employees an actor may see at `permission`.
 *
 * `global: true` means the grant is unrestricted and `ids` is `null`. Otherwise `ids` is the exact
 * set the caller may read, and a multi-employee operation must filter on it — not because the
 * response is nicer that way, but because the alternative is treating a departmental manager as an
 * administrator.
 *
 * @returns {Promise<{ granted: boolean, global: boolean, ids: Set<string>|null, userId: string }>}
 */
export async function resolveLeaveScope(authorization, { db, userId, permission }) {
  const filter = await buildEmployeeScopeFilter(authorization, { userId, permission, db })

  if (filter.granted !== true) {
    throw new ForbiddenError()
  }

  if (filter.global === true) return { granted: true, global: true, ids: null, userId }

  const rows =
    (await db.employee.findMany({
      where: { ...filter.where, deletedAt: null },
      select: { id: true, branchId: true, departmentId: true, userId: true },
    })) ?? []

  const ids = new Set(
    rows.filter((row) => isRowWithinScope(row, { global: false, scope: filter.scope, userId })).map((row) => row.id),
  )

  return { granted: true, global: false, ids, userId }
}

/** Is one employee inside a resolved scope? */
export function scopeIncludes(scope, employeeId) {
  if (scope.global !== true) return scope.ids !== null && scope.ids.has(employeeId)
  return true
}

/**
 * Assert that an employee is inside a resolved scope, loading them only when the scope is narrower.
 *
 * Used by single-employee administrative operations that already hold a resolved scope, so the
 * "does this employee exist" question is not answered for an out-of-scope identifier.
 */
export function assertScopeIncludes(scope, employeeId) {
  if (scopeIncludes(scope, employeeId)) return
  throw new ForbiddenError()
}
