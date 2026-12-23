import { ValidationError } from '../utils/AppError.js'
import { isPlainObject, parseIdParam, parseListQuery } from './common.js'

/**
 * Approved-leave cancellation requests (ESS-09).
 *
 * An employee may name **which of their own approved applications** to cancel and **why**. Nothing
 * else: an `employeeId`, a `status`, a decision, a leave balance or a date range in the body is
 * refused as `is not a writable field`, so the request cannot become a second way to edit a leave.
 *
 * The reason is mandatory and bounded. It is the only part of the submission a reviewer reads as
 * prose, and it is stored on the row rather than on the leave application, so a rejected request
 * leaves no trace on the leave itself.
 */

export const CANCELLATION_STATUS = Object.freeze({
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  WITHDRAWN: 'WITHDRAWN',
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const REASON_MIN = 10
export const REASON_MAX = 500
const COMMENT_MAX = 500

/** What the employee sends. */
export const CANCELLATION_PAYLOAD_RULES = Object.freeze({
  leaveApplicationId: { type: 'string', required: true, max: 36 },
  reason: { type: 'string', required: true, max: REASON_MAX },
})

/**
 * Validate a submission.
 *
 * The body is walked key by key so an unknown property is refused by name rather than ignored: a
 * client that sends `employeeId` finds out, instead of quietly having it dropped.
 *
 * @returns {{ leaveApplicationId: string, reason: string }}
 */
export function parseCancellationPayload(payload) {
  if (!isPlainObject(payload)) {
    throw new ValidationError('Request body must be a JSON object')
  }

  const errors = []

  for (const key of Object.keys(payload)) {
    if (!Object.hasOwn(CANCELLATION_PAYLOAD_RULES, key)) {
      errors.push({ field: key, message: 'is not a writable field' })
    }
  }

  for (const [key, rule] of Object.entries(CANCELLATION_PAYLOAD_RULES)) {
    if (!Object.hasOwn(payload, key)) {
      errors.push({ field: key, message: 'is required' })
      continue
    }

    const value = payload[key]
    if (typeof value !== 'string') {
      errors.push({ field: key, message: 'must be a string' })
      continue
    }
    if (rule.max !== undefined && value.length > rule.max) {
      errors.push({ field: key, message: `must be at most ${rule.max} characters` })
    }
  }

  if (typeof payload.leaveApplicationId === 'string' && !UUID.test(payload.leaveApplicationId)) {
    errors.push({ field: 'leaveApplicationId', message: 'must be a UUID' })
  }

  if (typeof payload.reason === 'string') {
    const reason = payload.reason.trim()
    if (reason === '') {
      errors.push({ field: 'reason', message: 'is required' })
    } else if (reason.length < REASON_MIN) {
      errors.push({ field: 'reason', message: `must be at least ${REASON_MIN} characters` })
    } else if (reason.length > REASON_MAX) {
      errors.push({ field: 'reason', message: `must be at most ${REASON_MAX} characters` })
    }
  }

  if (errors.length > 0) throw new ValidationError('Validation failed', errors)

  return {
    leaveApplicationId: payload.leaveApplicationId,
    reason: payload.reason.trim(),
  }
}

/** The reviewer's payload: a comment may accompany a decision, and nothing else. */
export function parseCancellationDecision(payload = {}) {
  if (!isPlainObject(payload)) {
    throw new ValidationError('Request body must be a JSON object')
  }

  const errors = []
  for (const key of Object.keys(payload)) {
    if (key !== 'comment') errors.push({ field: key, message: 'is not a writable field' })
  }

  let comment = null
  if (Object.hasOwn(payload, 'comment')) {
    if (typeof payload.comment !== 'string') {
      errors.push({ field: 'comment', message: 'must be a string' })
    } else if (payload.comment.trim() === '') {
      errors.push({ field: 'comment', message: 'must not be empty' })
    } else if (payload.comment.trim().length > COMMENT_MAX) {
      errors.push({ field: 'comment', message: `must be at most ${COMMENT_MAX} characters` })
    } else {
      comment = payload.comment.trim()
    }
  }

  if (errors.length > 0) throw new ValidationError('Validation failed', errors)

  return { comment }
}

/** A request identifier from the path. */
export function parseCancellationId(value) {
  return parseIdParam(value)
}

/** `?status=` on either list. */
export function parseCancellationListQuery(query = {}) {
  return parseListQuery(query, {
    filters: {
      status: { type: 'enum', values: Object.values(CANCELLATION_STATUS) },
    },
  })
}
