/**
 * Server-side descriptions of the scope a request touches.
 *
 * A route declares the scope of the resource it operates on; a client never supplies one. Values
 * come from the route parameter or from a body field the route names, and are only ever used to
 * *narrow* access: a scope the caller does not hold is refused, and an unknown reference simply
 * fails containment.
 */

import { SCOPE_TYPE } from '../services/authorization.service.js'

/** Scope type names, re-exported so a route never spells one as a string literal. */
export const SCOPE = SCOPE_TYPE

export const globalScope = () => ({ type: SCOPE.GLOBAL })

export const branchScope = (branchId) => ({ type: SCOPE.BRANCH, branchId })
export const departmentScope = (departmentId) => ({ type: SCOPE.DEPARTMENT, departmentId })
export const locationScope = (locationId) => ({ type: SCOPE.LOCATION, locationId })
export const selfScope = () => ({ type: SCOPE.SELF })

/**
 * Scope taken from a route parameter, for routes whose resource *is* the scope entity.
 *
 * @param {'BRANCH'|'DEPARTMENT'|'LOCATION'} type
 * @param {string} param route parameter name
 */
export function scopeFromParam(type, param = 'id') {
  const build = { BRANCH: branchScope, DEPARTMENT: departmentScope, LOCATION: locationScope }[type]
  if (build === undefined) throw new Error(`Unsupported scope type: ${type}`)

  return (req) => build(req.params?.[param])
}

/**
 * Scope taken from a validated body field, for creation routes whose resource will live inside an
 * existing branch or department. A missing value means the record would be global, so the caller
 * needs a global grant.
 *
 * @param {'BRANCH'|'DEPARTMENT'} type
 * @param {string} field
 */
export function scopeFromBody(type, field) {
  const key = type === SCOPE.BRANCH ? 'branchId' : 'departmentId'

  return (req) => {
    const value = req.body?.[field]
    if (typeof value !== 'string' || value === '') return globalScope()
    return { type, [key]: value }
  }
}

/**
 * A scope descriptor safe to put in an audit payload: identifiers only, no personal data.
 */
export function describeScope(scope) {
  if (scope === null || scope === undefined) return null

  return {
    type: scope.type,
    branchId: scope.branchId ?? null,
    departmentId: scope.departmentId ?? null,
    locationId: scope.locationId ?? null,
  }
}
