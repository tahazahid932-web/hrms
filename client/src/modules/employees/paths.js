import { serialiseQuery } from '../../lib/query.js'

/**
 * Employee module routes.
 *
 * Two destinations, because the API has two screens: a directory and a profile. Creating and editing
 * are dialogs on those screens, the same as every other HR module in this build — a form is not a
 * place you navigate to, and a modal that owns its own save keeps the list behind it in view.
 *
 * Being a path is not access. `/employees/:employeeId` answers `404` for a record outside the
 * caller's branch or department, whatever the browser shows.
 */

export const EMPLOYEE_ROUTES = Object.freeze({
  DIRECTORY: '/employees',
})

/** The prefix every employee path shares. */
export const EMPLOYEE_PREFIX = '/employees'

function detailPath(id) {
  if (typeof id !== 'string' || id === '') return null
  return `${EMPLOYEE_PREFIX}/${encodeURIComponent(id)}`
}

/** One employee's profile, or `null` when the row has no id to link with. */
export function employeePath(employee) {
  return detailPath(employee?.id)
}

/**
 * The directory with filters already applied.
 *
 * Used for relationship navigation: "the people in this department" is the directory with
 * `departmentId` set, rather than a second screen that would have to reimplement its filters.
 *
 * @param {Record<string, string|number|boolean|null|undefined>} [filters]
 * @returns {string}
 */
export function directoryPath(filters = {}) {
  const query = serialiseQuery(filters)
  return query === '' ? EMPLOYEE_ROUTES.DIRECTORY : `${EMPLOYEE_ROUTES.DIRECTORY}?${query}`
}

/** The people in one department. */
export function employeesOfDepartmentPath(departmentId) {
  return directoryPath({ departmentId: departmentId ?? null })
}

/** The people in one branch. */
export function employeesOfBranchPath(branchId) {
  return directoryPath({ branchId: branchId ?? null })
}

/** True for a path inside the employee module. */
export function isEmployeePath(pathname) {
  return typeof pathname === 'string' && (pathname === EMPLOYEE_PREFIX || pathname.startsWith(`${EMPLOYEE_PREFIX}/`))
}

export default EMPLOYEE_ROUTES
