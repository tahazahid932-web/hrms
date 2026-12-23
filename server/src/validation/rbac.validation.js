import { ValidationError } from '../utils/AppError.js'
import { validatePayload } from './common.js'

/**
 * Validation for authorization configuration (Milestone A3).
 *
 * The rules encode what the schema's one-scope CHECK already implies: a `GLOBAL` or `SELF`
 * assignment carries no scope column, a `BRANCH` assignment carries exactly `branch_id`, and so
 * on. Rejecting the mismatch here keeps a malformed grant out of the database entirely.
 */

export const SCOPE_TYPES = Object.freeze(['GLOBAL', 'BRANCH', 'DEPARTMENT', 'LOCATION', 'SELF'])

/** Which scope column each scope type must carry, and which it must leave empty. */
const SCOPE_COLUMN = Object.freeze({
  GLOBAL: null,
  SELF: null,
  BRANCH: 'branchId',
  DEPARTMENT: 'departmentId',
  LOCATION: 'locationId',
})

const SCOPE_IDS = ['branchId', 'departmentId', 'locationId']

const ASSIGNMENT_RULES = {
  userId: { type: 'uuid', required: true },
  roleId: { type: 'uuid', required: true },
  scopeType: { type: 'enum', values: SCOPE_TYPES, required: true },
  branchId: { type: 'uuid' },
  departmentId: { type: 'uuid' },
  locationId: { type: 'uuid' },
  effectiveFrom: { type: 'string', required: true, max: 40 },
  effectiveTo: { type: 'string', max: 40 },
  reason: { type: 'string', max: 500 },
}

const ASSIGNMENT_UPDATE_RULES = {
  isActive: { type: 'boolean' },
  effectiveFrom: { type: 'string', max: 40 },
  effectiveTo: { type: 'string', max: 40 },
  reason: { type: 'string', max: 500 },
}

const ROLE_PERMISSION_RULES = {
  roleId: { type: 'uuid', required: true },
  permissionId: { type: 'uuid', required: true },
  reason: { type: 'string', max: 500 },
}

const REVOKE_RULES = {
  reason: { type: 'string', max: 500 },
}

/** Drop keys whose value is `undefined` so an absent optional field is not read as null. */
function compact(payload) {
  if (payload === null || typeof payload !== 'object') return payload ?? {}

  return Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined))
}

function parseTimestamp(value, field) {
  const parsed = new Date(value)

  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError('Validation failed', [
      { field, message: 'must be an ISO 8601 timestamp' },
    ])
  }

  return parsed
}

/**
 * Validate and normalise a role assignment request.
 *
 * @returns {{ userId: string, roleId: string, scopeType: string, branchId: string|null,
 *   departmentId: string|null, locationId: string|null, effectiveFrom: Date,
 *   effectiveTo: Date|null, reason: string|null }}
 */
export function validateAssignment(payload) {
  const values = validatePayload(compact(payload), ASSIGNMENT_RULES)
  const scopeType = values.scopeType
  const required = SCOPE_COLUMN[scopeType]

  const ids = {}
  const problems = []

  for (const field of SCOPE_IDS) {
    const value = values[field] ?? null

    if (value !== null && field !== required) {
      problems.push({ field, message: `must be empty for a ${scopeType} assignment` })
      ids[field] = null
      continue
    }

    ids[field] = value
  }

  if (required !== null && ids[required] === null) {
    problems.push({ field: required, message: `is required for a ${scopeType} assignment` })
  }

  if (problems.length > 0) throw new ValidationError('Validation failed', problems)

  const effectiveFrom = parseTimestamp(values.effectiveFrom, 'effectiveFrom')
  const effectiveTo = values.effectiveTo ? parseTimestamp(values.effectiveTo, 'effectiveTo') : null

  if (effectiveTo !== null && effectiveTo.getTime() <= effectiveFrom.getTime()) {
    throw new ValidationError('Validation failed', [
      { field: 'effectiveTo', message: 'must be later than effectiveFrom' },
    ])
  }

  return {
    userId: values.userId,
    roleId: values.roleId,
    scopeType,
    ...ids,
    effectiveFrom,
    effectiveTo,
    reason: values.reason ?? null,
  }
}

/** Validate a modification of an existing assignment. At least one field must be present. */
export function validateAssignmentUpdate(payload) {
  const values = validatePayload(compact(payload), ASSIGNMENT_UPDATE_RULES)

  const effectiveFrom =
    values.effectiveFrom === undefined ? undefined : parseTimestamp(values.effectiveFrom, 'effectiveFrom')
  const effectiveTo =
    values.effectiveTo === undefined ? undefined : parseTimestamp(values.effectiveTo, 'effectiveTo')

  const changes = { effectiveFrom, effectiveTo, isActive: values.isActive, reason: values.reason ?? null }
  const touched = [effectiveFrom, effectiveTo, values.isActive].some((value) => value !== undefined)

  if (touched !== true) {
    throw new ValidationError('Validation failed', [
      { field: 'isActive', message: 'provide isActive, effectiveFrom or effectiveTo' },
    ])
  }

  return changes
}

export function validateRolePermission(payload) {
  const values = validatePayload(compact(payload), ROLE_PERMISSION_RULES)

  return {
    roleId: values.roleId,
    permissionId: values.permissionId,
    reason: values.reason ?? null,
  }
}

export function validateRevocation(payload) {
  const values = validatePayload(compact(payload), REVOKE_RULES)
  return { reason: values.reason ?? null }
}
