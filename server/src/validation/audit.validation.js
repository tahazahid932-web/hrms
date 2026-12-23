import { isIP } from 'node:net'
import {
  ACTOR_TYPE,
  ACTOR_TYPES,
  AUDIT_ACTION,
  AUDIT_ACTIONS as AUDIT_ACTION_VALUES,
  MODULE_CODES,
} from '../domain/enums.js'
import { ValidationError } from '../utils/AppError.js'
import { validatePayload } from './common.js'

/**
 * Validation for `core_audit_log` writes.
 *
 * The rule table mirrors the columns of `AuditLog` in `prisma/schema.prisma`; every bound
 * (64, 300, 500) is the column length, not a policy. Fields that the database fills
 * (`id`, `occurredAt`, `createdAt`, `updatedAt`) are deliberately absent, so a caller
 * cannot backdate or re-key an audit row: `validatePayload` rejects unknown fields.
 */

export const AUDIT_ACTOR_TYPES = [...ACTOR_TYPES]
export const AUDIT_ACTIONS = [...AUDIT_ACTION_VALUES]
export const AUDIT_MODULES = [...MODULE_CODES]

/** Actor types that carry a `auth_user` principal. Only a real user may. */
const USER_ACTOR = ACTOR_TYPE.USER

/** An AI actor records what a model attempted; it never authorises anything. */
const AI_ACTOR = ACTOR_TYPE.AI_ASSISTANT

export const AUDIT_EVENT_RULES = {
  actorType: { type: 'enum', required: true, values: AUDIT_ACTOR_TYPES },
  actorUserId: { type: 'uuid', nullable: true },
  action: { type: 'enum', required: true, values: AUDIT_ACTIONS },
  module: { type: 'enum', required: true, values: AUDIT_MODULES },
  entityType: { type: 'string', required: true, max: 64 },
  entityId: { type: 'uuid', required: true },
  beforeData: { type: 'json', nullable: true },
  afterData: { type: 'json', nullable: true },
  changedFields: { type: 'stringArray', maxItems: 64 },
  reason: { type: 'string', max: 500, nullable: true },
  ipAddress: { type: 'string', max: 45, nullable: true },
  userAgent: { type: 'string', max: 300, nullable: true },
  requestId: { type: 'uuid', nullable: true },
  aiExecutionId: { type: 'uuid', nullable: true },
}

/**
 * Validate one audit event and normalise it into a `core_audit_log` insert payload.
 *
 * Trust boundary: `actorUserId` is a value the server obtained from an authenticated
 * session. This function enforces its shape and its relationship to `actorType`; it
 * cannot prove provenance, so callers must never forward a client-supplied actor id.
 *
 * @param {object} payload
 * @returns {{
 *   actorType: string, actorUserId: string|null, action: string, module: string,
 *   entityType: string, entityId: string, beforeData: unknown, afterData: unknown,
 *   changedFields: string[], reason: string|null, ipAddress: string|null,
 *   userAgent: string|null, requestId: string|null, aiExecutionId: string|null
 * }}
 * @throws {ValidationError} with one `details` entry per problem
 */
export function validateAuditEvent(payload) {
  const values = validatePayload(payload, AUDIT_EVENT_RULES)
  const errors = []

  const actorType = values.actorType
  const actorUserId = values.actorUserId ?? null

  if (actorType === USER_ACTOR && actorUserId === null) {
    errors.push({ field: 'actorUserId', message: 'is required when actorType is USER' })
  }

  if (actorType !== USER_ACTOR && actorUserId !== null) {
    errors.push({
      field: 'actorUserId',
      message: `must be null when actorType is ${actorType}: only a USER actor has a user principal`,
    })
  }

  if (actorType === AI_ACTOR && values.action === AUDIT_ACTION.APPROVE) {
    errors.push({
      field: 'action',
      message: 'is not allowed for an AI_ASSISTANT actor: record AI_ACTION_BLOCKED instead',
    })
  }

  const ipAddress = values.ipAddress ?? null
  if (ipAddress !== null && isIP(ipAddress) === 0) {
    errors.push({ field: 'ipAddress', message: 'must be an IPv4 or IPv6 address' })
  }

  if (errors.length > 0) {
    throw new ValidationError('Validation failed', errors)
  }

  return {
    actorType,
    actorUserId,
    action: values.action,
    module: values.module,
    entityType: values.entityType,
    entityId: values.entityId,
    beforeData: values.beforeData ?? null,
    afterData: values.afterData ?? null,
    changedFields: values.changedFields ?? [],
    reason: values.reason ?? null,
    ipAddress,
    userAgent: values.userAgent ?? null,
    requestId: values.requestId ?? null,
    aiExecutionId: values.aiExecutionId ?? null,
  }
}
