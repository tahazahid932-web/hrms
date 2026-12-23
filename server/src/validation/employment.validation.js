import { ValidationError } from '../utils/AppError.js'
import { validatePayload } from './common.js'

/**
 * Request bodies for the employment lifecycle operations (A6).
 *
 * Every operation takes an `effectiveDate` as `YYYY-MM-DD` and an optional `reason`, which lands in
 * `hr_employment_history.change_reason` (max 300 characters).
 *
 * What is deliberately absent from every rule table: `branchId`, `departmentId` on promotion and
 * status changes, `employmentStatusId` on promotion, and any structural column on termination.
 * `validatePayload` rejects unknown fields, so a client cannot smuggle a branch into a transfer or
 * a position into a status change — the shape of the body is part of the authorisation boundary.
 */

const effectiveDate = { type: 'date', required: true }
const reason = { type: 'string', max: 300, nullable: true }

export const CONFIRMATION_RULES = {
  employmentStatusId: { type: 'uuid', required: true },
  effectiveDate,
  reason,
}

export const TRANSFER_RULES = {
  // BR-03 still holds: the position decides the department, and the branch is never accepted. A
  // `departmentId` is allowed only as a declaration that must agree with the position.
  positionId: { type: 'uuid', required: true },
  departmentId: { type: 'uuid', nullable: true },
  effectiveDate,
  reason,
}

export const PROMOTION_RULES = {
  positionId: { type: 'uuid', required: true },
  effectiveDate,
  reason,
}

export const STATUS_CHANGE_RULES = {
  employmentStatusId: { type: 'uuid', required: true },
  effectiveDate,
  reason,
}

export const TERMINATION_RULES = {
  employmentStatusId: { type: 'uuid', nullable: true },
  effectiveDate,
  reason,
}

/**
 * Reject a body whose declared department contradicts the position it names.
 *
 * Kept apart from the rule table because the comparison needs the resolved position, which only the
 * service can load.
 *
 * @param {{ departmentId?: string }} values
 * @param {string} positionDepartmentId
 */
export function assertDepartmentMatchesPosition(values, positionDepartmentId) {
  // `null` is "not declared", exactly like an omitted field: the comparison below is about a
  // declaration that contradicts the position, and null declares nothing.
  if (values.departmentId === undefined || values.departmentId === null) return

  if (values.departmentId !== positionDepartmentId) {
    throw new ValidationError('Validation failed', [
      {
        field: 'departmentId',
        message: 'does not match the department of the position',
      },
    ])
  }
}

/** Re-exported so the service validates with one import. */
export { validatePayload }
