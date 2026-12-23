import { serialiseQuery } from '../../lib/query.js'

/**
 * Organisation structure routes.
 *
 * The router builds its paths from these constants, so a screen cannot link somewhere else by
 * accident, and a test can assert that every one of them is declared and that the navigation
 * registry points at the same strings.
 *
 * Being a path is not access. The API answers `403` or `404` to an account whose scope does not reach
 * the record, whatever the browser shows.
 */

export const ORGANISATION_ROUTES = Object.freeze({
  PROFILE: '/organisation',
  BRANCHES: '/organisation/branches',
  DEPARTMENTS: '/organisation/departments',
  LOCATIONS: '/organisation/locations',
  DESIGNATIONS: '/organisation/designations',
  POSITIONS: '/organisation/positions',
})

function detailPath(base, id) {
  if (typeof id !== 'string' || id === '') return null
  return `${base}/${encodeURIComponent(id)}`
}

/** One branch, or `null` when the row has no id to link with. */
export function branchPath(branch) {
  return detailPath(ORGANISATION_ROUTES.BRANCHES, branch?.id)
}

/** One department. */
export function departmentPath(department) {
  return detailPath(ORGANISATION_ROUTES.DEPARTMENTS, department?.id)
}

/** One location. */
export function locationPath(location) {
  return detailPath(ORGANISATION_ROUTES.LOCATIONS, location?.id)
}

/** One designation. */
export function designationPath(designation) {
  return detailPath(ORGANISATION_ROUTES.DESIGNATIONS, designation?.id)
}

/** One position. */
export function positionPath(position) {
  return detailPath(ORGANISATION_ROUTES.POSITIONS, position?.id)
}

/**
 * A list with filters already applied.
 *
 * Used for relationship navigation: "the locations of this branch" is the location list with
 * `branchId` set, not a second screen that would have to reimplement its filters.
 *
 * @param {string} base one of `ORGANISATION_ROUTES`
 * @param {Record<string, string|number|boolean|null|undefined>} [filters]
 * @returns {string}
 */
export function listPath(base, filters = {}) {
  const query = serialiseQuery(filters)
  return query === '' ? base : `${base}?${query}`
}

/** The branches of one organisation. */
export function branchesOfOrganisationPath(organisationId) {
  return listPath(ORGANISATION_ROUTES.BRANCHES, { organizationId: organisationId ?? null })
}

/** The departments of one branch. */
export function departmentsOfBranchPath(branchId) {
  return listPath(ORGANISATION_ROUTES.DEPARTMENTS, { branchId: branchId ?? null })
}

/** The locations of one branch. */
export function locationsOfBranchPath(branchId) {
  return listPath(ORGANISATION_ROUTES.LOCATIONS, { branchId: branchId ?? null })
}

/** The positions of one department. */
export function positionsOfDepartmentPath(departmentId) {
  return listPath(ORGANISATION_ROUTES.POSITIONS, { departmentId: departmentId ?? null })
}

/** The positions carrying one designation. */
export function positionsOfDesignationPath(designationId) {
  return listPath(ORGANISATION_ROUTES.POSITIONS, { designationId: designationId ?? null })
}

/** The prefix every organisation path shares. */
export const ORGANISATION_PREFIX = '/organisation'

/** True for a path inside organisation structure. */
export function isOrganisationPath(pathname) {
  return typeof pathname === 'string' && (pathname === ORGANISATION_PREFIX || pathname.startsWith(`${ORGANISATION_PREFIX}/`))
}
