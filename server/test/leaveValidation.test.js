import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseRequestDays,
  validateLeaveAccrualRunPayload,
  validateLeaveAdjustmentPayload,
  validateLeaveCancellationPayload,
  validateLeaveDecisionPayload,
  validateLeaveListQuery,
  validateLeavePolicyPayload,
  validateLeaveQueueQuery,
  validateLeaveRequestPayload,
  validateLeaveStatutoryAssessmentPayload,
  validateLeaveTypePayload,
} from '../src/validation/leave.validation.js'

/**
 * LM-1 groundwork: the structural validation layer.
 *
 * These tests pin the contract a client cannot negotiate: which fields exist, which are required,
 * which enum values are accepted, and that a payload cannot smuggle in a field the server computes
 * (duration, balance, status, entitlement). Policy thresholds — notice periods, retro windows,
 * half-day permission, document rules — are deliberately absent here; they are service checks once
 * the decision package is approved.
 */

const LEAVE_TYPE_ID = '00000000-0000-4000-8000-000000000001'
const EMPLOYEE_ID = '00000000-0000-4000-8000-000000000002'

const validRequest = () => ({
  leaveTypeId: LEAVE_TYPE_ID,
  startDate: '2026-12-21',
  endDate: '2026-12-23',
  reason: 'family visit abroad',
})

// Matches the implemented `leave_policy` table (LM-2): the company grant and the statutory floor
// are separate, and `allowNegativeDays` no longer exists (LD-09 forbids negative balances).
const validPolicy = () => ({
  code: 'ANNUAL-DEFAULT',
  name: 'Annual leave, global default',
  leaveTypeId: LEAVE_TYPE_ID,
  establishmentType: 'OFFICE',
  entitlementUnit: 'WORKING_DAY',
  annualEntitlementDays: 21,
  statutoryMinimumDays: 14,
  legalVerificationStatus: 'PENDING_VERIFICATION',
  statutoryNote: 'Statutory figure awaits counsel confirmation',
  accrualFrequency: 'MONTHLY',
  accrualAmount: 1.75,
  maxBalanceDays: 30,
  carryForwardLimitDays: 5,
  carryForwardExpiryMonths: 6,
  minServiceDays: 0,
  noticeDays: 7,
  maxDaysPerRequest: 20,
  allowHalfDay: true,
  requiresDocument: false,
  documentRequiredAfterDays: null,
  branchId: null,
  departmentId: null,
  employmentTypeId: null,
  effectiveFrom: '2026-01-01',
  effectiveTo: null,
  isActive: true,
})

// --- request payload ----------------------------------------------------------------------

test('a complete request is accepted and its dates are normalised to ISO', () => {
  const { values, dates, portions } = validateLeaveRequestPayload(validRequest())

  assert.equal(dates.startDate, '2026-12-21')
  assert.equal(dates.endDate, '2026-12-23')
  assert.equal(values.reason, 'family visit abroad')
  assert.deepEqual(portions, {})
})

test('the server never accepts a client-computed duration, balance or status', () => {
  for (const field of ['totalDays', 'availableDays', 'status', 'pendingDays', 'entitledDays']) {
    assert.throws(
      () => validateLeaveRequestPayload({ ...validRequest(), [field]: 3 }),
      (error) => error.statusCode === 400 && error.details[0].field === field,
      field,
    )
  }
})

test('a reversed range, a short reason and a malformed identifier are refused', () => {
  assert.throws(
    () => validateLeaveRequestPayload({ ...validRequest(), startDate: '2026-12-24' }),
    (error) => error.statusCode === 400 && error.details[0].field === 'endDate',
  )
  assert.throws(
    () => validateLeaveRequestPayload({ ...validRequest(), reason: 'sick' }),
    (error) => error.statusCode === 400 && error.details[0].field === 'reason',
  )
  assert.throws(
    () => validateLeaveRequestPayload({ ...validRequest(), leaveTypeId: 'annual' }),
    (error) => error.statusCode === 400 && error.details[0].field === 'leaveTypeId',
  )
})

test('a partial update is allowed to name one field, and a full create is not', () => {
  const update = validateLeaveRequestPayload({ endDate: '2026-12-28' }, { partial: true })
  assert.equal(update.dates.endDate, '2026-12-28')
  assert.equal(update.dates.startDate, undefined)

  assert.throws(
    () => validateLeaveRequestPayload({}), // create with nothing
    (error) => error.statusCode === 400 && error.details.length >= 3,
  )
})

test('the per-day portion list is a map, and a repeated date is refused', () => {
  const payload = {
    ...validRequest(),
    days: [
      { leaveDate: '2026-12-21', dayPortion: 'HALF_AM' },
      { leaveDate: '2026-12-22', dayPortion: 'FULL' },
    ],
  }

  assert.deepEqual(validateLeaveRequestPayload(payload).portions, {
    '2026-12-21': 'HALF_AM',
    '2026-12-22': 'FULL',
  })

  assert.throws(
    () =>
      validateLeaveRequestPayload({
        ...validRequest(),
        days: [
          { leaveDate: '2026-12-21', dayPortion: 'FULL' },
          { leaveDate: '2026-12-21', dayPortion: 'HALF_AM' },
        ],
      }),
    (error) => error.statusCode === 400 && String(error.details[0].message).includes('more than once'),
  )

  assert.throws(
    () => validateLeaveRequestPayload({ ...validRequest(), days: [{ leaveDate: '2026-12-21', dayPortion: 'QUARTER' }] }),
    (error) => error.statusCode === 400,
  )
  assert.throws(() => parseRequestDays('2026-12-21'), (error) => error.statusCode === 400)
})

test('a day entry cannot smuggle an extra field such as its own day count', () => {
  assert.throws(
    () =>
      validateLeaveRequestPayload({
        ...validRequest(),
        days: [{ leaveDate: '2026-12-21', dayPortion: 'FULL', days: 1 }],
      }),
    (error) => error.statusCode === 400 && error.details[0].field === 'days',
  )
})

// --- leave type and policy ----------------------------------------------------------------

test('a leave type requires an explicit paid/document/approval/half-day decision', () => {
  const type = {
    code: 'ANNUAL',
    name: 'Annual leave',
    isPaid: true,
    requiresDocument: false,
    requiresApproval: true,
    allowHalfDay: true,
    genderRestriction: null,
    maxConsecutiveDays: 21,
    isActive: true,
  }

  const parsed = validateLeaveTypePayload(type)
  assert.equal(parsed.isPaid, true)

  const { isPaid, ...withoutPaid } = type
  assert.throws(
    () => validateLeaveTypePayload(withoutPaid),
    (error) => error.details.some((detail) => detail.field === 'isPaid'),
  )

  assert.throws(
    () => validateLeaveTypePayload({ ...type, genderRestriction: 'ANY' }),
    (error) => error.details[0].field === 'genderRestriction',
  )
  assert.throws(
    () => validateLeaveTypePayload({ ...type, maxConsecutiveDays: 0 }),
    (error) => error.details[0].field === 'maxConsecutiveDays',
  )
})

test('a policy is accepted with a full scope and refuses an inverted effective range', () => {
  assert.equal(validateLeavePolicyPayload(validPolicy()).accrualAmount, 1.75)

  assert.throws(
    () => validateLeavePolicyPayload({ ...validPolicy(), effectiveTo: '2025-12-31' }),
    (error) => error.details[0].field === 'effectiveTo',
  )
  assert.throws(
    () => validateLeavePolicyPayload({ ...validPolicy(), accrualFrequency: 'WEEKLY' }),
    (error) => error.details[0].field === 'accrualFrequency',
  )
  assert.throws(
    () => validateLeavePolicyPayload({ ...validPolicy(), accrualAmount: -1 }),
    (error) => error.details[0].field === 'accrualAmount',
  )
  assert.throws(
    () => validateLeavePolicyPayload({ ...validPolicy(), carryForwardLimitDays: 'five' }),
    (error) => error.details[0].field === 'carryForwardLimitDays',
  )
})

test('a policy refuses a document threshold that says no document is needed', () => {
  // The pair contradicts itself and the database refuses it with `chk_leave_policy_document`, so a
  // client that sent it used to get a 500. The refusal belongs on the field the client got wrong.
  assert.throws(
    () => validateLeavePolicyPayload({ ...validPolicy(), requiresDocument: false, documentRequiredAfterDays: 2 }),
    (error) => error.details[0].field === 'documentRequiredAfterDays',
  )

  assert.equal(
    validateLeavePolicyPayload({ ...validPolicy(), requiresDocument: true, documentRequiredAfterDays: 2 })
      .documentRequiredAfterDays,
    2,
  )

  // A partial that names the threshold alone cannot judge the flag: the service merges the stored
  // row and re-runs this validator over the merged payload.
  assert.equal(
    validateLeavePolicyPayload({ documentRequiredAfterDays: 2 }, { partial: true }).documentRequiredAfterDays,
    2,
  )
})

test('a policy PATCH may carry a subset, and the merged range is checked by the service', () => {
  const patched = validateLeavePolicyPayload({ noticeDays: 14 }, { partial: true })
  assert.equal(patched.noticeDays, 14)

  // One end of the range cannot be judged alone: the service merges the stored values and re-runs
  // this validator over the result, which is where an inverted merged range is refused.
  const halfRange = validateLeavePolicyPayload({ effectiveFrom: '2026-06-01' }, { partial: true })
  assert.equal(halfRange.effectiveFrom.toISOString(), '2026-06-01T00:00:00.000Z')
})

// --- adjustments, decisions, accrual runs -------------------------------------------------

test('an adjustment must move a non-zero number of days, state a reason and carry an operation key', () => {
  const adjustment = {
    employeeId: EMPLOYEE_ID,
    leaveTypeId: LEAVE_TYPE_ID,
    periodYear: 2026,
    days: 2.5,
    reason: 'opening balance migration',
    operationKey: 'adj-migration-0001',
  }

  assert.equal(validateLeaveAdjustmentPayload(adjustment).days, 2.5)

  // Without a key a retried request would grant the same days twice (LM-R2 §4.2).
  assert.throws(
    () => validateLeaveAdjustmentPayload({ ...adjustment, operationKey: undefined }),
    (error) => error.details[0].field === 'operationKey',
  )

  assert.throws(
    () => validateLeaveAdjustmentPayload({ ...adjustment, days: 0 }),
    (error) => error.details[0].field === 'days',
  )
  assert.throws(
    () => validateLeaveAdjustmentPayload({ ...adjustment, reason: 'fix' }),
    (error) => error.details[0].field === 'reason',
  )
  assert.throws(
    () => validateLeaveAdjustmentPayload({ ...adjustment, periodYear: 1999 }),
    (error) => error.details[0].field === 'periodYear',
  )
})

test('a decision is one of three values and a comment is optional', () => {
  assert.equal(validateLeaveDecisionPayload({ decision: 'APPROVE' }).decision, 'APPROVE')
  assert.equal(
    validateLeaveDecisionPayload({ decision: 'REJECT', comment: 'peak season' }).comment,
    'peak season',
  )
  assert.throws(
    () => validateLeaveDecisionPayload({ decision: 'APPROVED' }),
    (error) => error.details[0].field === 'decision',
  )
  assert.throws(
    () => validateLeaveDecisionPayload({ decision: 'APPROVE', comment: 'x'.repeat(501) }),
    (error) => error.details[0].field === 'comment',
  )
})

test('an accrual run names a year and may narrow to a month, type or employee', () => {
  assert.deepEqual(validateLeaveAccrualRunPayload({ periodYear: 2026 }), { periodYear: 2026 })
  assert.equal(validateLeaveAccrualRunPayload({ periodYear: 2026, periodMonth: 3 }).periodMonth, 3)
  assert.equal(
    validateLeaveAccrualRunPayload({ periodYear: 2026, employeeId: EMPLOYEE_ID }).employeeId,
    EMPLOYEE_ID,
  )

  assert.throws(
    () => validateLeaveAccrualRunPayload({ periodYear: 2026, periodMonth: 13 }),
    (error) => error.details[0].field === 'periodMonth',
  )
  assert.throws(
    () => validateLeaveAccrualRunPayload({ periodYear: 2026, dryRun: 'yes' }),
    (error) => error.details[0].field === 'dryRun',
  )
})

test('a cancellation states a reason and may take effect from a later date', () => {
  const parsed = validateLeaveCancellationPayload({
    reason: 'project deadline moved',
    cancelFrom: '2026-12-23',
  })
  assert.equal(parsed.cancelFrom.toISOString(), '2026-12-23T00:00:00.000Z')

  assert.throws(
    () => validateLeaveCancellationPayload({ reason: 'busy' }),
    (error) => error.details[0].field === 'reason',
  )
})

// --- list query ---------------------------------------------------------------------------

test('a leave list query narrows its filters and bounds its pagination', () => {
  const query = validateLeaveListQuery({
    status: 'APPROVED',
    leaveTypeId: LEAVE_TYPE_ID,
    from: '2026-12-01',
    to: '2026-12-31',
    page: '2',
    pageSize: '10',
    sort: 'startDate',
    order: 'asc',
  })

  assert.equal(query.filters.status, 'APPROVED')
  assert.equal(query.page, 2)
  assert.equal(query.pageSize, 10)
  assert.deepEqual(query.orderBy, { startDate: 'asc' })
  assert.equal(query.range.from, '2026-12-01')

  assert.throws(
    () => validateLeaveListQuery({ status: 'ON_LEAVE' }),
    (error) => error.details[0].field === 'status',
  )
  assert.throws(
    () => validateLeaveListQuery({ pageSize: '500' }),
    (error) => error.details[0].field === 'pageSize',
  )
  assert.throws(
    () => validateLeaveListQuery({ sort: 'reason' }),
    (error) => error.details[0].field === 'sort',
  )
})

test('a statutory assessment records applicability or an open question, never a verification', () => {
  const basis = 'counsel memo 2026-04 confirms no statutory festival floor'

  assert.equal(
    validateLeaveStatutoryAssessmentPayload({ status: 'NOT_APPLICABLE', note: basis }).status,
    'NOT_APPLICABLE',
  )
  assert.equal(validateLeaveStatutoryAssessmentPayload({ status: 'UNDER_REVIEW', note: basis }).status, 'UNDER_REVIEW')

  // Verification is a separate operation with its own evidence. Letting it through here would record a
  // finding with no reference, no verifier and no figure.
  for (const status of ['VERIFIED', 'PENDING_VERIFICATION', 'APPROVED', 'not_applicable']) {
    assert.throws(
      () => validateLeaveStatutoryAssessmentPayload({ status, note: basis }),
      (error) => error.details[0].field === 'status',
      `${status} must be refused by the assessment payload`,
    )
  }

  // The note is the basis of the finding, so a placeholder is refused.
  assert.throws(
    () => validateLeaveStatutoryAssessmentPayload({ status: 'NOT_APPLICABLE', note: 'n/a' }),
    (error) => error.details[0].field === 'note',
  )
  assert.throws(
    () => validateLeaveStatutoryAssessmentPayload({ status: 'NOT_APPLICABLE', note: 'x'.repeat(301) }),
    (error) => error.details[0].field === 'note',
  )
  assert.throws(
    () => validateLeaveStatutoryAssessmentPayload({ status: 'NOT_APPLICABLE', note: basis, reference: 'memo' }),
    (error) => error.details[0].field === 'reference',
  )
})

test('a queue query takes a bounded limit and an opaque cursor', () => {
  // Absent values are reported as `null`, which is how the controller distinguishes "no cursor yet"
  // from a cursor that happens to be empty.
  assert.deepEqual(validateLeaveQueueQuery({}), { limit: null, cursor: null })
  assert.equal(validateLeaveQueueQuery({ limit: '25' }).limit, 25)
  assert.equal(validateLeaveQueueQuery({ cursor: 'eyJhdCI6IjIwMjYtMTItMjFUMDk6MDA6MDAuMDAwWiJ9' }).cursor.length > 0, true)

  // The shape is checked here; the content is checked by the decoder, which is the only code that
  // understands the token. Rejecting the shape early keeps a bad `limit` from reaching the service.
  assert.throws(() => validateLeaveQueueQuery({ limit: '0' }), (error) => error.details[0].field === 'limit')
  assert.throws(() => validateLeaveQueueQuery({ limit: '501' }), (error) => error.details[0].field === 'limit')
  assert.throws(() => validateLeaveQueueQuery({ limit: '2.5' }), (error) => error.details[0].field === 'limit')
  assert.throws(() => validateLeaveQueueQuery({ cursor: 'x'.repeat(513) }), (error) => error.details[0].field === 'cursor')
})
