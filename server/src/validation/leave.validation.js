import { isPlainObject, parseListQuery, parseSortQuery, validatePayload } from './common.js'
import { parseDateRange } from './attendance.validation.js'
import { DAY_PORTION_VALUES } from '../leave/leaveDays.js'
import { ValidationError } from '../utils/AppError.js'

/**
 * Structural validation for leave (LM-1 groundwork).
 *
 * Shape only: field presence, type, length, enum membership, unknown-field rejection, and the two
 * sanity rules that are arithmetic rather than policy (a range cannot run backwards; a day list
 * cannot name the same date twice). Anything a company may vary — entitlement, accrual, notice,
 * negative balances, half-day permissions, document thresholds — is a policy row read by a service,
 * not a rule here.
 *
 * Field sets follow the implemented `leave_*` tables (LM-2). `allowNegativeDays` is gone: LD-09
 * approved that no leave balance may go negative in v1, and a policy field that could permit it
 * would contradict the CHECK constraint on `leave_balance`.
 */

export const ACCRUAL_FREQUENCIES = Object.freeze([
  'NONE',
  'MONTHLY',
  'QUARTERLY',
  'HALF_YEARLY',
  'YEARLY',
])

export const GENDER_VALUES = Object.freeze(['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'])

export const LEAVE_APPLICATION_STATUSES = Object.freeze([
  'DRAFT',
  'SUBMITTED',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'WITHDRAWN',
])

export const LEAVE_DECISIONS = Object.freeze(['APPROVE', 'REJECT', 'REQUEST_CHANGES'])

const CODE_RULE = { type: 'string', required: true, min: 2, max: 24 }
const REASON_RULE = { type: 'string', required: true, min: 10, max: 500 }

export const LEAVE_TYPE_RULES = Object.freeze({
  code: CODE_RULE,
  name: { type: 'string', required: true, min: 2, max: 80 },
  isPaid: { type: 'boolean', required: true },
  requiresDocument: { type: 'boolean', required: true },
  requiresApproval: { type: 'boolean', required: true },
  allowHalfDay: { type: 'boolean', required: true },
  genderRestriction: { type: 'enum', nullable: true, values: GENDER_VALUES },
  maxConsecutiveDays: { type: 'integer', nullable: true, min: 1, max: 365 },
  isActive: { type: 'boolean', required: true },
})

export const ESTABLISHMENT_TYPES = Object.freeze(['OFFICE', 'FACTORY'])
export const ENTITLEMENT_UNITS = Object.freeze(['WORKING_DAY', 'CALENDAR_DAY'])
/**
 * Statutory states a client may name.
 *
 * `UNDER_REVIEW` exists so "not assessed" is distinguishable from "assessed as no floor" (LM-R5-A).
 * Which of these a client may *set* is narrower and enforced by the service: `VERIFIED` is never
 * settable, and `PENDING_VERIFICATION` is derived from a figure rather than requested.
 */
export const LEGAL_VERIFICATION_STATUSES = Object.freeze([
  'UNDER_REVIEW',
  'PENDING_VERIFICATION',
  'VERIFIED',
  'NOT_APPLICABLE',
])

export const LEAVE_POLICY_RULES = Object.freeze({
  code: { type: 'string', required: true, min: 2, max: 32 },
  name: { type: 'string', required: true, min: 2, max: 120 },
  leaveTypeId: { type: 'uuid', required: true },
  establishmentType: { type: 'enum', nullable: true, values: ESTABLISHMENT_TYPES },
  entitlementUnit: { type: 'enum', required: true, values: ENTITLEMENT_UNITS },
  /// The company grant for a full year, in `entitlementUnit`.
  annualEntitlementDays: { type: 'number', required: true, min: 0, max: 366 },
  /// Statutory floor, kept apart from the company grant; null means "not established".
  statutoryMinimumDays: { type: 'number', nullable: true, min: 0, max: 366 },
  legalVerificationStatus: { type: 'enum', nullable: true, values: LEGAL_VERIFICATION_STATUSES },
  statutoryNote: { type: 'string', nullable: true, max: 300 },
  accrualFrequency: { type: 'enum', required: true, values: ACCRUAL_FREQUENCIES },
  /// Days per accrual period. `0` is legitimate: a type that carries no entitlement.
  accrualAmount: { type: 'number', required: true, min: 0, max: 366 },
  maxBalanceDays: { type: 'number', nullable: true, min: 0, max: 366 },
  carryForwardLimitDays: { type: 'number', nullable: true, min: 0, max: 366 },
  carryForwardExpiryMonths: { type: 'integer', nullable: true, min: 1, max: 24 },
  minServiceDays: { type: 'integer', nullable: true, min: 0, max: 3650 },
  /// Probation gate (LD-07): the employee must be confirmed before this type is available.
  requiresConfirmation: { type: 'boolean', nullable: true },
  noticeDays: { type: 'integer', nullable: true, min: 0, max: 365 },
  maxDaysPerRequest: { type: 'number', nullable: true, min: 0, max: 366 },
  allowHalfDay: { type: 'boolean', required: true },
  requiresDocument: { type: 'boolean', required: true },
  documentRequiredAfterDays: { type: 'integer', nullable: true, min: 0, max: 365 },
  branchId: { type: 'uuid', nullable: true },
  departmentId: { type: 'uuid', nullable: true },
  employmentTypeId: { type: 'uuid', nullable: true },
  effectiveFrom: { type: 'date', required: true },
  effectiveTo: { type: 'date', nullable: true },
  isActive: { type: 'boolean', required: true },
})

export const LEAVE_REQUEST_RULES = Object.freeze({
  leaveTypeId: { type: 'uuid', required: true },
  startDate: { type: 'date', required: true },
  endDate: { type: 'date', required: true },
  reason: REASON_RULE,
  contactDuringLeave: { type: 'string', nullable: true, min: 1, max: 120 },
  handoverToEmployeeId: { type: 'uuid', nullable: true },
  documentAttachmentId: { type: 'uuid', nullable: true },
  /// Per-day portions, parsed by `parseRequestDays` after the shape check above.
  days: { type: 'json', nullable: true },
})

export const LEAVE_DECISION_RULES = Object.freeze({
  decision: { type: 'enum', required: true, values: LEAVE_DECISIONS },
  comment: { type: 'string', nullable: true, max: 500 },
})

export const LEAVE_ADJUSTMENT_RULES = Object.freeze({
  employeeId: { type: 'uuid', required: true },
  leaveTypeId: { type: 'uuid', required: true },
  periodYear: { type: 'integer', required: true, min: 2000, max: 2100 },
  /// Signed: a positive number grants days, a negative number removes them.
  days: { type: 'number', required: true, min: -366, max: 366 },
  reason: REASON_RULE,
  /// Client-chosen idempotency key. The ledger key is derived from it, so a retried request replays
  /// instead of granting twice (LM-R2 §4.2).
  operationKey: { type: 'string', required: true, min: 8, max: 64 },
})

/** Opening balances are keyed by year already; an optional key lets a client replay deterministically. */
export const LEAVE_OPENING_BALANCE_RULES = Object.freeze({
  employeeId: { type: 'uuid', required: true },
  leaveTypeId: { type: 'uuid', required: true },
  periodYear: { type: 'integer', required: true, min: 2000, max: 2100 },
  days: { type: 'number', required: true, min: 0, max: 366 },
  note: { type: 'string', nullable: true, max: 300 },
  operationKey: { type: 'string', nullable: true, min: 8, max: 64 },
})

/**
 * Statutory verification: evidence is mandatory, the status is not client-settable.
 *
 * `statutoryMinimumDays` is supplied when the policy carries no figure — the seed leaves the
 * statutory amount to counsel and records the open question in `statutoryNote`. The confirmed figure
 * travels with the evidence so the row never records "verified" against a number nobody set.
 */
export const LEAVE_POLICY_VERIFICATION_RULES = Object.freeze({
  reference: { type: 'string', required: true, min: 8, max: 120 },
  note: { type: 'string', nullable: true, max: 300 },
  statutoryMinimumDays: { type: 'number', nullable: true, min: 0, max: 366 },
})

/**
 * A statutory assessment says whether a floor applies at all.
 *
 * Only the two figure-less states are offered. Declaring `NOT_APPLICABLE` is a legal finding and needs
 * both administrator permissions, which the service checks; the note is the basis of the finding and is
 * mandatory, so a bare status change cannot masquerade as an assessment.
 */
export const LEAVE_STATUTORY_ASSESSMENT_RULES = Object.freeze({
  status: { type: 'enum', required: true, values: ['UNDER_REVIEW', 'NOT_APPLICABLE'] },
  note: { type: 'string', required: true, min: 10, max: 300 },
})

/**
 * Approver queue paging.
 *
 * `limit` may not exceed the service's safety ceiling; the service clamps and reports the effective
 * value rather than trusting the caller. The cursor is an opaque token from the previous page and is
 * passed through untouched — its content is checked by the decoder, which is the only code that
 * understands it.
 */
export const LEAVE_QUEUE_FILTERS = Object.freeze({
  limit: { type: 'integer', min: 1, max: 500 },
  cursor: { type: 'string', max: 512 },
})

/** Pagination for ledger history and reconciliation reads. */
export const LEAVE_PAGINATION_RULES = Object.freeze({
  page: { type: 'integer', nullable: true, min: 1, max: 100000 },
  pageSize: { type: 'integer', nullable: true, min: 1, max: 500 },
})

/// `periodYear`/`periodMonth` name the month the run is executed in; LD-02 accrues the month before.
/// The month is optional so "run last month" needs no argument; the service fills it from the
/// business date and always accrues the month before.
export const LEAVE_ACCRUAL_RUN_RULES = Object.freeze({
  periodYear: { type: 'integer', required: true, min: 2000, max: 2100 },
  periodMonth: { type: 'integer', nullable: true, min: 1, max: 12 },
  leaveTypeId: { type: 'uuid', nullable: true },
  employeeId: { type: 'uuid', nullable: true },
  dryRun: { type: 'boolean', nullable: true },
})

export const LEAVE_PREVIEW_RULES = Object.freeze({
  leaveTypeId: { type: 'uuid', required: true },
  startDate: { type: 'date', required: true },
  endDate: { type: 'date', required: true },
  days: { type: 'json', nullable: true },
})

export const LEAVE_OVERRIDE_RULES = Object.freeze({
  employeeId: { type: 'uuid', required: true },
  leavePolicyId: { type: 'uuid', required: true },
  effectiveFrom: { type: 'date', required: true },
  effectiveTo: { type: 'date', nullable: true },
  overrideReason: { type: 'string', nullable: true, max: 300 },
})

export const LEAVE_CANCELLATION_RULES = Object.freeze({
  reason: REASON_RULE,
  cancelFrom: { type: 'date', nullable: true },
})

export const LEAVE_LIST_FILTERS = Object.freeze({
  status: { type: 'enum', values: LEAVE_APPLICATION_STATUSES },
  leaveTypeId: { type: 'uuid' },
  employeeId: { type: 'uuid' },
  departmentId: { type: 'uuid' },
  branchId: { type: 'uuid' },
})

export const LEAVE_SORT_FIELDS = Object.freeze(['startDate', 'submittedAt', 'status', 'createdAt'])

/**
 * Parse the optional per-day portion list.
 *
 * Returns a map keyed by date, which is what the day builder consumes. A duplicate date is refused
 * rather than collapsed: two rows for one day would make the stored duration disagree with the
 * computed one.
 */
export function parseRequestDays(raw) {
  if (raw === undefined || raw === null) return {}

  if (!Array.isArray(raw)) {
    throw new ValidationError('Validation failed', [{ field: 'days', message: 'must be an array' }])
  }
  if (raw.length > 366) {
    throw new ValidationError('Validation failed', [
      { field: 'days', message: 'must contain at most 366 entries' },
    ])
  }

  const portions = {}
  for (const item of raw) {
    if (!isPlainObject(item)) {
      throw new ValidationError('Validation failed', [
        { field: 'days', message: 'entries must be objects with leaveDate and dayPortion' },
      ])
    }

    const parsed = validatePayload(item, {
      leaveDate: { type: 'date', required: true },
      dayPortion: { type: 'enum', required: true, values: DAY_PORTION_VALUES },
    })

    const leaveDate = parsed.leaveDate.toISOString().slice(0, 10)
    if (Object.hasOwn(portions, leaveDate)) {
      throw new ValidationError('Validation failed', [
        { field: 'days', message: `names ${leaveDate} more than once` },
      ])
    }

    portions[leaveDate] = parsed.dayPortion
  }

  return portions
}

function assertRange(values) {
  if (values.startDate > values.endDate) {
    throw new ValidationError('Validation failed', [
      { field: 'endDate', message: 'must not be before "startDate"' },
    ])
  }
}

/** Validate a create or update body for a leave request; returns ISO dates plus the portion map. */
export function validateLeaveRequestPayload(payload = {}, { partial = false } = {}) {
  const values = validatePayload(payload, LEAVE_REQUEST_RULES, { partial })
  const portions = parseRequestDays(values.days)
  delete values.days

  if (!partial) {
    assertRange(values)
  }

  return {
    values,
    portions,
    dates: {
      startDate: values.startDate ? values.startDate.toISOString().slice(0, 10) : undefined,
      endDate: values.endDate ? values.endDate.toISOString().slice(0, 10) : undefined,
    },
  }
}

export function validateLeaveTypePayload(payload = {}, { partial = false } = {}) {
  return validatePayload(payload, LEAVE_TYPE_RULES, { partial })
}

export function validateLeavePolicyPayload(payload = {}, { partial = false } = {}) {
  const values = validatePayload(payload, LEAVE_POLICY_RULES, { partial })

  if (values.effectiveFrom && values.effectiveTo && values.effectiveTo < values.effectiveFrom) {
    throw new ValidationError('Validation failed', [
      { field: 'effectiveTo', message: 'must not be before "effectiveFrom"' },
    ])
  }

  // A threshold says *when* a document is needed, never *whether*: the pair
  // `documentRequiredAfterDays` + `requiresDocument: false` contradicts itself and the database
  // refuses the row with a check constraint. Refusing it here turns a `500` into a field message.
  if (values.documentRequiredAfterDays !== undefined && values.documentRequiredAfterDays !== null
    && values.requiresDocument === false) {
    throw new ValidationError('Validation failed', [
      {
        field: 'documentRequiredAfterDays',
        message: 'requires "requiresDocument" to be true: a threshold says when the document is needed, not whether',
      },
    ])
  }

  return values
}

export function validateLeavePreviewPayload(payload = {}) {
  const values = validatePayload(payload, LEAVE_PREVIEW_RULES)
  const portions = parseRequestDays(values.days)
  delete values.days

  if (values.startDate > values.endDate) {
    throw new ValidationError('Validation failed', [
      { field: 'endDate', message: 'must not be before "startDate"' },
    ])
  }

  return {
    values,
    portions,
    dates: {
      startDate: values.startDate.toISOString().slice(0, 10),
      endDate: values.endDate.toISOString().slice(0, 10),
    },
  }
}

export function validateLeaveOverridePayload(payload = {}) {
  const values = validatePayload(payload, LEAVE_OVERRIDE_RULES)

  if (values.effectiveTo && values.effectiveTo < values.effectiveFrom) {
    throw new ValidationError('Validation failed', [
      { field: 'effectiveTo', message: 'must not be before "effectiveFrom"' },
    ])
  }

  return values
}

export function validateLeaveDecisionPayload(payload = {}) {
  return validatePayload(payload, LEAVE_DECISION_RULES)
}

export function validateLeaveAdjustmentPayload(payload = {}) {
  const values = validatePayload(payload, LEAVE_ADJUSTMENT_RULES)

  if (values.days === 0) {
    throw new ValidationError('Validation failed', [
      { field: 'days', message: 'must not be zero' },
    ])
  }

  return values
}

export function validateLeaveOpeningBalancePayload(payload = {}) {
  const values = validatePayload(payload, LEAVE_OPENING_BALANCE_RULES)

  if (values.days === 0) {
    throw new ValidationError('Validation failed', [
      { field: 'days', message: 'must not be zero' },
    ])
  }

  return values
}

export function validateLeavePolicyVerificationPayload(payload = {}) {
  return validatePayload(payload, LEAVE_POLICY_VERIFICATION_RULES)
}

export function validateLeaveQueueQuery(query = {}) {
  // Query strings arrive as text, so this uses the query parser; unknown parameters are ignored, the
  // way every other list endpoint treats them.
  const parsed = parseListQuery(query, { filters: LEAVE_QUEUE_FILTERS })

  return { limit: parsed.filters.limit ?? null, cursor: parsed.filters.cursor ?? null }
}

export function validateLeaveStatutoryAssessmentPayload(payload = {}) {
  return validatePayload(payload, LEAVE_STATUTORY_ASSESSMENT_RULES)
}

export function validateLeavePaginationQuery(query = {}) {
  return validatePayload(query, LEAVE_PAGINATION_RULES)
}

export function validateLeaveAccrualRunPayload(payload = {}) {
  return validatePayload(payload, LEAVE_ACCRUAL_RUN_RULES)
}

export function validateLeaveCancellationPayload(payload = {}) {
  return validatePayload(payload, LEAVE_CANCELLATION_RULES)
}

/**
 * The window a leave report covers.
 *
 * A leave report answers "how much leave in this period", so the period is the question: both ends
 * are required and a missing or unparseable one is a `400`, not a server error from an invalid
 * `Date` reaching the query (the reports used to build the range with string interpolation).
 */
export function validateLeaveReportQuery(query = {}) {
  return parseDateRange(query, { required: true })
}

export function validateLeaveListQuery(query = {}) {
  const parsed = parseListQuery(query, { filters: LEAVE_LIST_FILTERS })
  const orderBy = parseSortQuery(query, {
    fields: LEAVE_SORT_FIELDS,
    defaultField: 'startDate',
    defaultOrder: 'desc',
  })

  return { ...parsed, orderBy, range: parseDateRange(query) }
}
