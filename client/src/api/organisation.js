import { collectionOf, itemOf, request } from './client.js'
import { buildListQuery, pickFilters } from '../lib/query.js'

/**
 * Organisation structure: the organisation row itself, branches, locations, departments,
 * designations and positions.
 *
 * Three facts about this group shape every function here:
 *
 * - **None of these lists sorts.** The server fixes the order (by code, mostly) and its validators
 *   never read a `sort` parameter, so this module offers no sort argument. Passing one would be a
 *   control that does nothing.
 * - **The organisation is a single row.** `GET /organisation` answers with one object, not a list,
 *   so there is no pagination and no filter to offer.
 * - **A tree is read one level at a time.** `children` and `parent` are the only hierarchy
 *   endpoints; there is no whole-tree call, so an org chart is built by expanding, one request per
 *   expanded node.
 *
 * Writes are plain `POST`/`PATCH` with the body the server validates. A `DELETE` exists only for
 * locations and departments; everything else is closed with `isActive: false`.
 */

const BRANCH_FILTERS = ['organizationId', 'branchType', 'isActive', 'q']
const LOCATION_FILTERS = ['locationType', 'branchId', 'parentLocationId', 'isActive', 'q']
const DEPARTMENT_FILTERS = ['branchId', 'parentDepartmentId', 'departmentType', 'isActive', 'q']
const DESIGNATION_FILTERS = ['jobFamily', 'gradeLevel', 'isManagerial', 'isActive', 'q']
const POSITION_FILTERS = ['departmentId', 'designationId', 'reportsToPositionId', 'isApproved', 'isActive', 'q']

// ------------------------------------------------------------------ organisation

/**
 * `GET /organisation` — the active organisation. One row, not a list, so there is nothing to page.
 *
 * A deployment with no organisation configured answers `404`, not `data: null`; the screen reads
 * that as "not set up yet" and says so, because it cannot tell it apart from a record outside the
 * caller's scope — and the server deliberately does not say which it is.
 */
export async function fetchOrganisation({ signal } = {}) {
  return itemOf(await request('/organisation', { signal }))
}

/** `POST /organisation` — the body is validated by the server. */
export async function createOrganisation(body) {
  return itemOf(await request('/organisation', { method: 'POST', body }))
}

/** `PATCH /organisation/:id` — a subset of the create fields. */
export async function updateOrganisation(id, body) {
  return itemOf(await request(`/organisation/${encodeURIComponent(id)}`, { method: 'PATCH', body }))
}

// ---------------------------------------------------------------------- branches

/** `GET /branches?organizationId&branchType&isActive&q&page&pageSize` */
export async function fetchBranches({ filters, page, pageSize, signal } = {}) {
  const query = buildListQuery({ filters: pickFilters(filters, BRANCH_FILTERS), page, pageSize })
  return collectionOf(await request(`/branches${query}`, { signal }))
}

/** `GET /branches/:id` */
export async function fetchBranch(id, { signal } = {}) {
  return itemOf(await request(`/branches/${encodeURIComponent(id)}`, { signal }))
}

/** `POST /branches` */
export async function createBranch(body) {
  return itemOf(await request('/branches', { method: 'POST', body }))
}

/** `PATCH /branches/:id` — a branch is closed with `{ isActive: false }`, never deleted. */
export async function updateBranch(id, body) {
  return itemOf(await request(`/branches/${encodeURIComponent(id)}`, { method: 'PATCH', body }))
}

// --------------------------------------------------------------------- locations

/** `GET /locations?locationType&branchId&parentLocationId&isActive&q&page&pageSize` */
export async function fetchLocations({ filters, page, pageSize, signal } = {}) {
  const query = buildListQuery({ filters: pickFilters(filters, LOCATION_FILTERS), page, pageSize })
  return collectionOf(await request(`/locations${query}`, { signal }))
}

/** `GET /locations/:id` */
export async function fetchLocation(id, { signal } = {}) {
  return itemOf(await request(`/locations/${encodeURIComponent(id)}`, { signal }))
}

/** `GET /locations/:id/children?page&pageSize` — one level of the tree. */
export async function fetchLocationChildren(id, { page, pageSize, signal } = {}) {
  const query = buildListQuery({ page, pageSize })
  return collectionOf(await request(`/locations/${encodeURIComponent(id)}/children${query}`, { signal }))
}

/** `GET /locations/:id/parent` — `data: null` at the root of the tree. */
export async function fetchLocationParent(id, { signal } = {}) {
  return itemOf(await request(`/locations/${encodeURIComponent(id)}/parent`, { signal }))
}

/** `POST /locations` */
export async function createLocation(body) {
  return itemOf(await request('/locations', { method: 'POST', body }))
}

/** `PATCH /locations/:id` */
export async function updateLocation(id, body) {
  return itemOf(await request(`/locations/${encodeURIComponent(id)}`, { method: 'PATCH', body }))
}

/** `DELETE /locations/:id` — answers `204` with no body; there is nothing to return. */
export async function deleteLocation(id) {
  await request(`/locations/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

// -------------------------------------------------------------------- departments

/** `GET /departments?branchId&parentDepartmentId&departmentType&isActive&q&page&pageSize` */
export async function fetchDepartments({ filters, page, pageSize, signal } = {}) {
  const query = buildListQuery({ filters: pickFilters(filters, DEPARTMENT_FILTERS), page, pageSize })
  return collectionOf(await request(`/departments${query}`, { signal }))
}

/** `GET /departments/:id` */
export async function fetchDepartment(id, { signal } = {}) {
  return itemOf(await request(`/departments/${encodeURIComponent(id)}`, { signal }))
}

/** `GET /departments/:id/children?page&pageSize` */
export async function fetchDepartmentChildren(id, { page, pageSize, signal } = {}) {
  const query = buildListQuery({ page, pageSize })
  return collectionOf(await request(`/departments/${encodeURIComponent(id)}/children${query}`, { signal }))
}

/** `GET /departments/:id/parent` — `data: null` at the top of the tree. */
export async function fetchDepartmentParent(id, { signal } = {}) {
  return itemOf(await request(`/departments/${encodeURIComponent(id)}/parent`, { signal }))
}

/** `POST /departments` */
export async function createDepartment(body) {
  return itemOf(await request('/departments', { method: 'POST', body }))
}

/** `PATCH /departments/:id` */
export async function updateDepartment(id, body) {
  return itemOf(await request(`/departments/${encodeURIComponent(id)}`, { method: 'PATCH', body }))
}

/** `DELETE /departments/:id` — `204`, no body. */
export async function deleteDepartment(id) {
  await request(`/departments/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

// -------------------------------------------------------------------- designations

/** `GET /designations?jobFamily&gradeLevel&isManagerial&isActive&q&page&pageSize` */
export async function fetchDesignations({ filters, page, pageSize, signal } = {}) {
  const query = buildListQuery({ filters: pickFilters(filters, DESIGNATION_FILTERS), page, pageSize })
  return collectionOf(await request(`/designations${query}`, { signal }))
}

/** `GET /designations/:id` */
export async function fetchDesignation(id, { signal } = {}) {
  return itemOf(await request(`/designations/${encodeURIComponent(id)}`, { signal }))
}

/** `POST /designations` */
export async function createDesignation(body) {
  return itemOf(await request('/designations', { method: 'POST', body }))
}

/** `PATCH /designations/:id` */
export async function updateDesignation(id, body) {
  return itemOf(await request(`/designations/${encodeURIComponent(id)}`, { method: 'PATCH', body }))
}

// ----------------------------------------------------------------------- positions

/**
 * `GET /positions?departmentId&designationId&reportsToPositionId&isApproved&isActive&q&page&pageSize`
 *
 * `isApproved` is a readable filter even though no endpoint can set it: a position is created
 * unapproved and nothing in this API approves one, so the value is shown, never toggled.
 */
export async function fetchPositions({ filters, page, pageSize, signal } = {}) {
  const query = buildListQuery({ filters: pickFilters(filters, POSITION_FILTERS), page, pageSize })
  return collectionOf(await request(`/positions${query}`, { signal }))
}

/** `GET /positions/:id` */
export async function fetchPosition(id, { signal } = {}) {
  return itemOf(await request(`/positions/${encodeURIComponent(id)}`, { signal }))
}

/** `GET /positions/:id/reports?page&pageSize` — the posts reporting into this one. */
export async function fetchPositionReports(id, { page, pageSize, signal } = {}) {
  const query = buildListQuery({ page, pageSize })
  return collectionOf(await request(`/positions/${encodeURIComponent(id)}/reports${query}`, { signal }))
}

/** `GET /positions/:id/reports-to` — `data: null` for a top post. */
export async function fetchPositionReportsTo(id, { signal } = {}) {
  return itemOf(await request(`/positions/${encodeURIComponent(id)}/reports-to`, { signal }))
}

/**
 * `POST /positions`
 *
 * `isApproved` is refused by the server with a `400` that names the field, because there is no
 * approval workflow to drive it. Sending it would be a request that cannot succeed, so a body that
 * carries it is rejected here first, with the same meaning.
 */
export async function createPosition(body) {
  if (body !== null && typeof body === 'object' && Object.hasOwn(body, 'isApproved')) {
    throw new Error('isApproved cannot be set: the position approval workflow is not implemented')
  }
  return itemOf(await request('/positions', { method: 'POST', body }))
}

/** `PATCH /positions/:id` — same rule: the approval flag is not writable. */
export async function updatePosition(id, body) {
  if (body !== null && typeof body === 'object' && Object.hasOwn(body, 'isApproved')) {
    throw new Error('isApproved cannot be set: the position approval workflow is not implemented')
  }
  return itemOf(await request(`/positions/${encodeURIComponent(id)}`, { method: 'PATCH', body }))
}

export const organisationApi = {
  fetchOrganisation,
  createOrganisation,
  updateOrganisation,
  fetchBranches,
  fetchBranch,
  createBranch,
  updateBranch,
  fetchLocations,
  fetchLocation,
  fetchLocationChildren,
  fetchLocationParent,
  createLocation,
  updateLocation,
  deleteLocation,
  fetchDepartments,
  fetchDepartment,
  fetchDepartmentChildren,
  fetchDepartmentParent,
  createDepartment,
  updateDepartment,
  deleteDepartment,
  fetchDesignations,
  fetchDesignation,
  createDesignation,
  updateDesignation,
  fetchPositions,
  fetchPosition,
  fetchPositionReports,
  fetchPositionReportsTo,
  createPosition,
  updatePosition,
}

export default organisationApi
