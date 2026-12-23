import { collectionOf, itemOf, request } from './client.js'
import { buildListQuery, pickFilters } from '../lib/query.js'

/**
 * Employees and the five employment lifecycle operations.
 *
 * The scope of an employee is a property of the row — its branch and department — not of the URL.
 * Every route here is `PERMISSION_ONLY`: the guard checks the permission and the service resolves
 * and re-checks the row. A record outside the caller's scope answers `404`, not `403`, and that is
 * deliberate: the API does not confirm that an employee exists outside your reach. A screen must
 * therefore read `404` as "not found, or not yours" rather than "the id is wrong".
 *
 * Lifecycle operations are separate calls for a reason. Each carries its own permission, its own
 * effective date and its own reason, and each writes an `EmploymentHistory` row that **no endpoint
 * reads back**. There is nothing here to fetch a history with, so no screen may offer a history tab.
 */

/** The columns `GET /employees` may sort by; anything else is a `400` from the server. */
export const EMPLOYEE_SORT_FIELDS = Object.freeze([
  'employeeNumber',
  'firstName',
  'lastName',
  'hireDate',
  'createdAt',
  'updatedAt',
])

const EMPLOYEE_FILTERS = [
  'q',
  'branchId',
  'departmentId',
  'positionId',
  'employmentTypeId',
  'employmentStatusId',
  'managerEmployeeId',
  'employeeCategory',
  'isActive',
]

/**
 * `GET /employees?q&branchId&departmentId&positionId&employmentTypeId&employmentStatusId` +
 * `&managerEmployeeId&employeeCategory&isActive&sort&order&page&pageSize`
 *
 * Answers `DirectoryEntry[]`: personal data (date of birth, gender, marital status, nationality,
 * personal contact) is omitted from the list on purpose. Reading it needs the detail call.
 */
export async function fetchEmployees({ filters, page, pageSize, sort, order, signal } = {}) {
  const query = buildListQuery({
    filters: pickFilters(filters, EMPLOYEE_FILTERS),
    page,
    pageSize,
    sort,
    order,
    sortable: EMPLOYEE_SORT_FIELDS,
  })

  return collectionOf(await request(`/employees${query}`, { signal }))
}

/** `GET /employees/:id` — `EmployeeProfile`, including the personal block the list omits. */
export async function fetchEmployee(id, { signal } = {}) {
  return itemOf(await request(`/employees/${encodeURIComponent(id)}`, { signal }))
}

/**
 * `POST /employees`
 *
 * The server derives `branchId` and `departmentId` from the position and refuses both in the body,
 * along with `userId`, `isActive`, the timestamps and the create-only assignment fields on update.
 * The body is passed through and the refusal, when it comes, names the field.
 */
export async function createEmployee(body) {
  return itemOf(await request('/employees', { method: 'POST', body }))
}

/** `PATCH /employees/:id` — personal and contact fields only. */
export async function updateEmployee(id, body) {
  return itemOf(await request(`/employees/${encodeURIComponent(id)}`, { method: 'PATCH', body }))
}

/**
 * `POST /employees/:id/confirmation` — `{ employmentStatusId, effectiveDate, reason? }`.
 */
export async function confirmEmployee(id, body) {
  return itemOf(await request(`/employees/${encodeURIComponent(id)}/confirmation`, { method: 'POST', body }))
}

/**
 * `POST /employees/:id/transfer` — `{ positionId, departmentId?, effectiveDate, reason? }`.
 *
 * `departmentId` is a declaration that must equal the position's department, never a choice: the
 * position decides. A form for this operation shows the department the position implies and offers
 * no picker.
 */
export async function transferEmployee(id, body) {
  return itemOf(await request(`/employees/${encodeURIComponent(id)}/transfer`, { method: 'POST', body }))
}

/** `POST /employees/:id/promotion` — `{ positionId, effectiveDate, reason? }`; status is untouched. */
export async function promoteEmployee(id, body) {
  return itemOf(await request(`/employees/${encodeURIComponent(id)}/promotion`, { method: 'POST', body }))
}

/** `POST /employees/:id/status` — `{ employmentStatusId, effectiveDate, reason? }`; position is untouched. */
export async function changeEmployeeStatus(id, body) {
  return itemOf(await request(`/employees/${encodeURIComponent(id)}/status`, { method: 'POST', body }))
}

/** `POST /employees/:id/termination` — `{ employmentStatusId?, effectiveDate, reason? }`; no structural field. */
export async function terminateEmployee(id, body) {
  return itemOf(await request(`/employees/${encodeURIComponent(id)}/termination`, { method: 'POST', body }))
}

export const employeesApi = {
  EMPLOYEE_SORT_FIELDS,
  fetchEmployees,
  fetchEmployee,
  createEmployee,
  updateEmployee,
  confirmEmployee,
  transferEmployee,
  promoteEmployee,
  changeEmployeeStatus,
  terminateEmployee,
}

export default employeesApi
