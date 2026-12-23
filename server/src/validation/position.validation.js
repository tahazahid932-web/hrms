import { ValidationError } from '../utils/AppError.js'
import { validatePayload } from './common.js'

/**
 * A position is an approved headcount slot: one designation inside one department with a
 * reporting line.
 *
 * `isApproved` is intentionally not writable. The schema documents that approval is set by
 * an approval workflow (P8-B), and that workflow does not exist yet, so the API exposes the
 * flag read-only instead of offering a bypass.
 */
export const POSITION_CREATE_RULES = {
  departmentId: { type: 'uuid', required: true },
  designationId: { type: 'uuid', required: true },
  reportsToPositionId: { type: 'uuid', nullable: true },
  code: { type: 'string', required: true, max: 32 },
  titleOverride: { type: 'string', max: 120, nullable: true },
  headcount: { type: 'integer', min: 0, max: 32767 },
  isActive: { type: 'boolean' },
}

export const POSITION_UPDATE_RULES = {
  departmentId: { type: 'uuid' },
  designationId: { type: 'uuid' },
  reportsToPositionId: { type: 'uuid', nullable: true },
  code: { type: 'string', max: 32 },
  titleOverride: { type: 'string', max: 120, nullable: true },
  headcount: { type: 'integer', min: 0, max: 32767 },
  isActive: { type: 'boolean' },
}

export const POSITION_LIST_FILTERS = {
  departmentId: { type: 'uuid' },
  designationId: { type: 'uuid' },
  reportsToPositionId: { type: 'uuid' },
  isApproved: { type: 'boolean' },
  isActive: { type: 'boolean' },
  q: { type: 'string', max: 120 },
}

function rejectApprovalFields(payload) {
  if (payload !== null && typeof payload === 'object' && Object.hasOwn(payload, 'isApproved')) {
    throw new ValidationError('Validation failed', [
      {
        field: 'isApproved',
        message:
          'is read-only; a position is approved by the approval workflow, which is not implemented yet',
      },
    ])
  }
}

export function validatePositionCreate(payload) {
  rejectApprovalFields(payload)
  return validatePayload(payload, POSITION_CREATE_RULES)
}

export function validatePositionUpdate(payload) {
  rejectApprovalFields(payload)
  return validatePayload(payload, POSITION_UPDATE_RULES, { partial: true })
}
