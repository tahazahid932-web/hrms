import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { createAuditService } from './audit.service.js'
import { createLeaveAudit } from './leaveAudit.js'
import { roundDays } from '../leave/leaveDays.js'
import {
  NO_FIGURE_STATES,
  STATUTORY_STATE,
  assertGrantCoversFloor,
  entitlementBasis,
  statutoryStateOf,
} from '../leave/statutory.js'
import { authorizationService } from './authorization.service.js'

/**
 * Leave configuration (LM-3).
 *
 * Leave types, effective-dated policy versions, per-employee overrides, and the approved seed set.
 *
 * Two rules are structural rather than policy:
 *
 * - **A policy change is a new version.** `createPolicy` never edits a live row that an application
 *   already points at: it closes the previous version the day before and inserts `version + 1`.
 *   That is what makes "historical requests keep the policy they were decided under" true.
 * - **Statutory amounts are configuration, and the row says what is actually known.** A policy that
 *   claims a figure is `PENDING_VERIFICATION` until evidence is recorded; a policy nobody has assessed
 *   is `UNDER_REVIEW`; one assessed as having no statutory floor is `NOT_APPLICABLE`. An unassessed
 *   type is not evidence of no obligation, so `UNDER_REVIEW` — not `NOT_APPLICABLE` — is the default
 *   for a policy created without a figure (LM-R5-A).
 *
 * The seeded figures come from the client's establishment table (LD-01). They are the company's
 * grant; the statutory column is kept separate so a later legal confirmation can move one number
 * without touching the other.
 */

export const LEAVE_TYPE_SEED = Object.freeze([
  Object.freeze({
    code: 'ANNUAL',
    name: 'Annual leave',
    isPaid: true,
    requiresDocument: false,
    requiresApproval: true,
    allowHalfDay: true,
    genderRestriction: null,
    maxConsecutiveDays: 21,
  }),
  Object.freeze({
    code: 'SICK',
    name: 'Sick leave',
    isPaid: true,
    requiresDocument: true,
    requiresApproval: true,
    allowHalfDay: true,
    genderRestriction: null,
    maxConsecutiveDays: 14,
  }),
  Object.freeze({
    code: 'CASUAL',
    name: 'Casual leave',
    isPaid: true,
    requiresDocument: false,
    requiresApproval: true,
    allowHalfDay: true,
    genderRestriction: null,
    maxConsecutiveDays: 5,
  }),
  Object.freeze({
    code: 'MATERNITY',
    name: 'Maternity leave',
    isPaid: true,
    requiresDocument: true,
    requiresApproval: true,
    allowHalfDay: false,
    genderRestriction: 'FEMALE',
    maxConsecutiveDays: 90,
  }),
  Object.freeze({
    code: 'PATERNITY',
    name: 'Paternity leave',
    isPaid: true,
    requiresDocument: true,
    requiresApproval: true,
    allowHalfDay: false,
    genderRestriction: 'MALE',
    maxConsecutiveDays: 7,
  }),
  Object.freeze({
    code: 'UNPAID',
    name: 'Unpaid leave',
    isPaid: false,
    requiresDocument: false,
    requiresApproval: true,
    allowHalfDay: true,
    genderRestriction: null,
    maxConsecutiveDays: null,
  }),
])

/**
 * One policy per type and establishment (LD-26). `accrualFrequency: 'NONE'` with a positive
 * `annualEntitlementDays` means "granted on approval, not accrued": maternity and paternity are
 * statutory events, not monthly accruals, and the request is checked against the statutory maximum.
 */
export const LEAVE_POLICY_SEED = Object.freeze([
  Object.freeze({
    code: 'ANNUAL-OFFICE',
    name: 'Annual leave — office establishment',
    typeCode: 'ANNUAL',
    establishmentType: 'OFFICE',
    entitlementUnit: 'WORKING_DAY',
    annualEntitlementDays: 21,
    requiresConfirmation: true,
    statutoryMinimumDays: 14,
    statutoryNote: 'Client brief states a 14-day statutory floor; awaiting written confirmation',
    accrualFrequency: 'MONTHLY',
    accrualAmount: roundDays(21 / 12),
    carryForwardLimitDays: 5,
    carryForwardExpiryMonths: 6,
    maxDaysPerRequest: 21,
    allowHalfDay: true,
    requiresDocument: false,
  }),
  Object.freeze({
    code: 'SICK-OFFICE',
    name: 'Sick leave — office establishment',
    typeCode: 'SICK',
    establishmentType: 'OFFICE',
    entitlementUnit: 'WORKING_DAY',
    annualEntitlementDays: 12,
    statutoryMinimumDays: 12,
    statutoryNote: 'Client brief states 12 days; awaiting written confirmation',
    accrualFrequency: 'MONTHLY',
    accrualAmount: 1,
    carryForwardLimitDays: 0,
    carryForwardExpiryMonths: null,
    maxDaysPerRequest: 12,
    allowHalfDay: true,
    // A threshold only says *when* the note is needed; the flag has to be on, which is also what the
    // `chk_leave_policy_document` constraint requires. `documentRequired()` reads the threshold first,
    // so a one-day absence still needs no note.
    requiresDocument: true,
    documentRequiredAfterDays: 2,
  }),
  Object.freeze({
    code: 'CASUAL-OFFICE',
    name: 'Casual leave — office establishment',
    typeCode: 'CASUAL',
    establishmentType: 'OFFICE',
    entitlementUnit: 'WORKING_DAY',
    annualEntitlementDays: 7,
    statutoryMinimumDays: null,
    statutoryApplicability: 'NOT_APPLICABLE',
    statutoryNote: 'Company benefit; no statutory floor claimed',
    accrualFrequency: 'MONTHLY',
    accrualAmount: roundDays(7 / 12),
    carryForwardLimitDays: 0,
    carryForwardExpiryMonths: null,
    maxDaysPerRequest: 3,
    allowHalfDay: true,
    requiresDocument: false,
  }),
  Object.freeze({
    code: 'MATERNITY-STATUTORY',
    name: 'Maternity leave — statutory grant',
    typeCode: 'MATERNITY',
    establishmentType: 'OFFICE',
    entitlementUnit: 'CALENDAR_DAY',
    annualEntitlementDays: 90,
    statutoryMinimumDays: 90,
    statutoryNote: 'Client brief states 90 calendar days; awaiting written confirmation',
    accrualFrequency: 'NONE',
    accrualAmount: 0,
    carryForwardLimitDays: 0,
    carryForwardExpiryMonths: null,
    maxDaysPerRequest: 90,
    allowHalfDay: false,
    requiresDocument: true,
  }),
  Object.freeze({
    code: 'PATERNITY-STATUTORY',
    name: 'Paternity leave — statutory grant',
    typeCode: 'PATERNITY',
    establishmentType: 'OFFICE',
    entitlementUnit: 'CALENDAR_DAY',
    annualEntitlementDays: 7,
    statutoryMinimumDays: 7,
    statutoryNote: 'Client brief states 7 calendar days; awaiting written confirmation',
    accrualFrequency: 'NONE',
    accrualAmount: 0,
    carryForwardLimitDays: 0,
    carryForwardExpiryMonths: null,
    maxDaysPerRequest: 7,
    allowHalfDay: false,
    requiresDocument: true,
  }),
  Object.freeze({
    code: 'ANNUAL-FACTORY',
    name: 'Annual leave — factory establishment',
    typeCode: 'ANNUAL',
    establishmentType: 'FACTORY',
    entitlementUnit: 'WORKING_DAY',
    annualEntitlementDays: 21,
    requiresConfirmation: true,
    statutoryMinimumDays: null,
    // Nobody has established the factory statutory position yet, so the row says so instead of
    // claiming that no floor applies (LM-R5-A).
    statutoryApplicability: 'UNDER_REVIEW',
    statutoryNote: 'Company policy for the factory establishment; factory statutory amounts await counsel',
    accrualFrequency: 'MONTHLY',
    accrualAmount: roundDays(21 / 12),
    carryForwardLimitDays: 5,
    carryForwardExpiryMonths: 6,
    maxDaysPerRequest: 21,
    allowHalfDay: true,
    requiresDocument: false,
  }),
  Object.freeze({
    code: 'SICK-FACTORY',
    name: 'Sick leave — factory establishment',
    typeCode: 'SICK',
    establishmentType: 'FACTORY',
    entitlementUnit: 'WORKING_DAY',
    annualEntitlementDays: 12,
    statutoryMinimumDays: null,
    statutoryApplicability: 'UNDER_REVIEW',
    statutoryNote: 'Company policy for the factory establishment; factory statutory amounts await counsel',
    accrualFrequency: 'MONTHLY',
    accrualAmount: 1,
    carryForwardLimitDays: 0,
    carryForwardExpiryMonths: null,
    maxDaysPerRequest: 12,
    allowHalfDay: true,
    // A threshold only says *when* the note is needed; the flag has to be on, which is also what the
    // `chk_leave_policy_document` constraint requires. `documentRequired()` reads the threshold first,
    // so a one-day absence still needs no note.
    requiresDocument: true,
    documentRequiredAfterDays: 2,
  }),
  Object.freeze({
    code: 'CASUAL-FACTORY',
    name: 'Casual leave — factory establishment',
    typeCode: 'CASUAL',
    establishmentType: 'FACTORY',
    entitlementUnit: 'WORKING_DAY',
    annualEntitlementDays: 7,
    statutoryMinimumDays: null,
    statutoryApplicability: 'NOT_APPLICABLE',
    statutoryNote: 'Company policy for the factory establishment; no statutory floor claimed',
    accrualFrequency: 'MONTHLY',
    accrualAmount: roundDays(7 / 12),
    carryForwardLimitDays: 0,
    carryForwardExpiryMonths: null,
    maxDaysPerRequest: 3,
    allowHalfDay: true,
    requiresDocument: false,
  }),
  Object.freeze({
    code: 'UNPAID-DEFAULT',
    name: 'Unpaid leave',
    typeCode: 'UNPAID',
    establishmentType: null,
    entitlementUnit: 'WORKING_DAY',
    annualEntitlementDays: 0,
    statutoryMinimumDays: null,
    statutoryApplicability: 'NOT_APPLICABLE',
    statutoryNote: 'No entitlement; used when no paid balance is available',
    accrualFrequency: 'NONE',
    accrualAmount: 0,
    carryForwardLimitDays: 0,
    carryForwardExpiryMonths: null,
    maxDaysPerRequest: null,
    allowHalfDay: true,
    requiresDocument: false,
  }),
])

export const LEAVE_WORKFLOW_SEED = Object.freeze({
  code: 'LEAVE_APPLICATION_DEFAULT',
  name: 'Leave application — department head then HR',
  module: 'LEAVE',
  subjectType: 'LEAVE_APPLICATION',
  description:
    'Sequential: the department head decides first when the employee has one, then any holder of leave.approve confirms. The first step is optional so an employee without a head recorded is not blocked.',
  steps: Object.freeze([
    Object.freeze({
      sequence: 1,
      name: 'Department head review',
      approverType: 'DEPARTMENT_HEAD',
      minApprovals: 1,
      isOptional: true,
      slaHours: 24,
    }),
    Object.freeze({
      sequence: 2,
      name: 'HR confirmation',
      approverType: 'PERMISSION',
      permissionCode: 'leave.approve',
      minApprovals: 1,
      isOptional: false,
      slaHours: 48,
    }),
  ]),
})

function isoOf(value) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10)
}

/**
 * The state a seed row is written with.
 *
 * A figure means a claim awaiting evidence. Without a figure the row states its own position, and a
 * row that states none is `UNDER_REVIEW`: the seed may not assert "no statutory floor" on behalf of a
 * jurisdiction nobody has checked.
 */
function statutoryStateForSeed(seed) {
  if (seed.statutoryMinimumDays !== null && seed.statutoryMinimumDays !== undefined) {
    return STATUTORY_STATE.PENDING_VERIFICATION
  }

  return NO_FIGURE_STATES.includes(seed.statutoryApplicability)
    ? seed.statutoryApplicability
    : STATUTORY_STATE.UNDER_REVIEW
}

/** Reference must be long enough to identify a document, and is stored verbatim for audit. */
const VERIFICATION_REFERENCE_MIN = 8
const VERIFICATION_REFERENCE_MAX = 120

/** A statutory assessment records its basis, so a bare status change cannot be the whole audit trail. */
const ASSESSMENT_NOTE_MIN = 10
const ASSESSMENT_NOTE_MAX = 300

/**
 * Which permissions a transition needs.
 *
 * Declaring that no statutory floor applies is a legal finding, so it needs both administrators'
 * grants. Recording that the question is open withdraws a claim and needs only policy configuration.
 */
const ASSESSMENT_PERMISSIONS = Object.freeze({
  NOT_APPLICABLE: Object.freeze(['leave_type.update', 'leave_balance.update']),
  UNDER_REVIEW: Object.freeze(['leave_type.update']),
})

export function createLeaveConfigurationService({
  getDb = getPrismaClient,
  auditService = createAuditService(),
  authorization = authorizationService,
  now = () => new Date(),
  today = () => new Date().toISOString().slice(0, 10),
} = {}) {
  const audit = createLeaveAudit(auditService)
  function writeAudit(db, actor, action, entity, summary, metadata = {}, reason = null) {
    return audit.record(
      {
        actorUserId: actor?.userId ?? null,
        module: 'LEAVE',
        action,
        entityType: entity.type,
        entityId: entity.id,
        summary,
        reason,
        metadata,
        ipAddress: actor?.ipAddress ?? null,
        userAgent: actor?.userAgent ?? null,
      },
      { db },
    )
  }

  /**
   * Authority for a statement about the law.
   *
   * `NOT_APPLICABLE` asserts that no statutory floor applies, and `VERIFIED` asserts what the floor is
   * — the same kind of claim, so both need `leave_type.update` (may configure policy) *and*
   * `leave_balance.update` (may move balances). Only the two administrator roles hold the pair, so no
   * single grant can both write a statutory number and declare it law. Moving a row *back* to
   * `UNDER_REVIEW` withdraws a claim and needs only `leave_type.update`.
   */
  async function assertStatutoryAuthority({ db, user, permissions }) {
    if (user === null || user === undefined || typeof user.userId !== 'string') throw new ForbiddenError()

    for (const permission of permissions) {
      const grant = await authorization.permissionScopes(user.userId, permission, { db })
      if (grant.granted !== true) throw new ForbiddenError()
    }
  }

  async function listTypes({ activeOnly = false } = {}) {
    const db = getDb()

    return db.leaveType.findMany({
      where: activeOnly ? { isActive: true } : {},
      orderBy: { code: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        isPaid: true,
        requiresDocument: true,
        requiresApproval: true,
        allowHalfDay: true,
        genderRestriction: true,
        maxConsecutiveDays: true,
        isActive: true,
      },
    })
  }

  async function createType({ actor, input }) {
    const db = getDb()
    const existing = await db.leaveType.findFirst({ where: { code: input.code }, select: { id: true } })

    if (existing !== null && existing !== undefined) {
      throw new ConflictError('A leave type with this code already exists', { code: input.code })
    }

    const type = await db.leaveType.create({
      data: {
        code: input.code,
        name: input.name,
        isPaid: input.isPaid,
        requiresDocument: input.requiresDocument,
        requiresApproval: input.requiresApproval,
        allowHalfDay: input.allowHalfDay,
        genderRestriction: input.genderRestriction ?? null,
        maxConsecutiveDays: input.maxConsecutiveDays ?? null,
        isActive: input.isActive,
      },
      select: { id: true, code: true, name: true, isPaid: true, isActive: true },
    })

    await writeAudit(db, actor, 'leave.type.created', { type: 'leave_type', id: type.id }, `Leave type ${type.code} created`, {
      code: type.code,
    })

    return { leaveType: type }
  }

  async function updateType({ actor, leaveTypeId, input }) {
    const db = getDb()
    const existing = await db.leaveType.findFirst({ where: { id: leaveTypeId }, select: { id: true, code: true } })

    if (existing === null || existing === undefined) throw new NotFoundError('Leave type not found')

    const updated = await db.leaveType.update({
      where: { id: leaveTypeId },
      data: {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.isPaid === undefined ? {} : { isPaid: input.isPaid }),
        ...(input.requiresDocument === undefined ? {} : { requiresDocument: input.requiresDocument }),
        ...(input.requiresApproval === undefined ? {} : { requiresApproval: input.requiresApproval }),
        ...(input.allowHalfDay === undefined ? {} : { allowHalfDay: input.allowHalfDay }),
        ...(input.genderRestriction === undefined ? {} : { genderRestriction: input.genderRestriction }),
        ...(input.maxConsecutiveDays === undefined ? {} : { maxConsecutiveDays: input.maxConsecutiveDays }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
      },
      select: { id: true, code: true, name: true, isPaid: true, isActive: true },
    })

    await writeAudit(db, actor, 'leave.type.updated', { type: 'leave_type', id: updated.id }, `Leave type ${updated.code} updated`, {
      fields: Object.keys(input),
    })

    return { leaveType: updated }
  }

  /**
   * Policies, with the statutory figure only where it has actually been verified.
   *
   * An unverified figure is still stored (the client's brief states it) but it is reported as
   * `pendingStatutoryMinimumDays` and `legallyVerified: false`, so no client can render it as a legal
   * entitlement. `statutoryState` and the entitlement basis restate the four states in the terms a
   * reader needs: `UNDER_REVIEW` means the position is unknown, `NOT_APPLICABLE` means it was assessed
   * and found empty, and only `VERIFIED` yields a `statutoryMinimumDays`.
   */
  async function listPolicies({ leaveTypeId = null } = {}) {
    const db = getDb()

    const rows = await db.leavePolicy.findMany({
      where: leaveTypeId === null ? {} : { leaveTypeId },
      orderBy: [{ leaveTypeId: 'asc' }, { effectiveFrom: 'desc' }],
      select: {
        id: true,
        code: true,
        name: true,
        version: true,
        leaveTypeId: true,
        establishmentType: true,
        branchId: true,
        departmentId: true,
        employmentTypeId: true,
        entitlementUnit: true,
        annualEntitlementDays: true,
        statutoryMinimumDays: true,
        legalVerificationStatus: true,
        legalVerifiedAt: true,
        legalVerifiedByUserId: true,
        legalReference: true,
        statutoryNote: true,
        accrualFrequency: true,
        accrualAmount: true,
        maxBalanceDays: true,
        carryForwardLimitDays: true,
        carryForwardExpiryMonths: true,
        minServiceDays: true,
        requiresConfirmation: true,
        effectiveFrom: true,
        effectiveTo: true,
        isActive: true,
      },
    })

    return rows.map((row) => {
      const basis = entitlementBasis({ policy: row })

      return {
        ...row,
        legalVerificationStatus: basis.state,
        statutoryState: basis.state,
        statutoryMinimumDays: basis.verifiedFloorDays,
        pendingStatutoryMinimumDays: basis.claimedFloorDays,
        effectiveEntitlementDays: basis.effectiveDays,
        statutoryUnderReview: basis.underReview,
        legallyVerified: basis.state === STATUTORY_STATE.VERIFIED,
      }
    })
  }

  /**
   * Verify a statutory figure.
   *
   * Verification is a separate, evidence-backed operation, not a field on a policy edit. Two existing
   * permissions are required together — `leave_type.update` (may configure policy) and
   * `leave_balance.update` (may move balances) — which only the two administrator roles hold, so no
   * new permission identifier is invented and no single grant can both write a statutory number and
   * declare it law. A dedicated `leave_policy.verify` permission would be cleaner; that is a
   * permission-decision requiring approval, recorded in the leave documentation.
   *
   * The reference is mandatory and stored, together with who verified it and when, because "verified"
   * without a traceable document is exactly the state this workflow exists to prevent.
   */
  async function verifyPolicy({ actor, user, policyId, reference, note = null, statutoryMinimumDays = null }) {
    const db = getDb()

    await assertStatutoryAuthority({ db, user, permissions: ASSESSMENT_PERMISSIONS.NOT_APPLICABLE })

    if (typeof reference !== 'string' || reference.trim().length < VERIFICATION_REFERENCE_MIN) {
      throw new ValidationError('Validation failed', [
        {
          field: 'reference',
          message: `a verification reference of at least ${VERIFICATION_REFERENCE_MIN} characters is required`,
        },
      ])
    }

    if (reference.trim().length > VERIFICATION_REFERENCE_MAX) {
      throw new ValidationError('Validation failed', [
        { field: 'reference', message: `a verification reference may not exceed ${VERIFICATION_REFERENCE_MAX} characters` },
      ])
    }

    const policy = await db.leavePolicy.findFirst({
      where: { id: policyId },
      select: {
        id: true,
        code: true,
        version: true,
        statutoryMinimumDays: true,
        annualEntitlementDays: true,
        legalVerificationStatus: true,
        legalVerifiedAt: true,
        legalVerifiedByUserId: true,
        legalReference: true,
        effectiveFrom: true,
        effectiveTo: true,
        isActive: true,
      },
    })

    if (policy === null || policy === undefined) throw new NotFoundError('Leave policy not found')

    // A policy in either figure-less state can still be given a floor: counsel confirming an amount
    // turns "not assessed" or "assessed as none" into "floor verified", and the figure travels with
    // the evidence. A reference with no figure leaves nothing to verify, so that request is refused.
    const state = statutoryStateOf(policy)

    if (NO_FIGURE_STATES.includes(state) && (statutoryMinimumDays === null || statutoryMinimumDays === undefined)) {
      throw new ValidationError('Validation failed', [
        {
          field: 'policyId',
          message:
            'this policy claims no statutory minimum, so there is nothing to verify; state the figure counsel confirmed if a floor applies',
        },
      ])
    }

    const storedMinimum = policy.statutoryMinimumDays === null || policy.statutoryMinimumDays === undefined
      ? null
      : Number(policy.statutoryMinimumDays)
    const confirmedMinimum = statutoryMinimumDays === null || statutoryMinimumDays === undefined
      ? null
      : Number(statutoryMinimumDays)

    if (storedMinimum === null) {
      // The seed leaves the figure to counsel; verification is where that figure is stated.
      if (confirmedMinimum === null || Number.isNaN(confirmedMinimum) || confirmedMinimum <= 0) {
        throw new ValidationError('Validation failed', [
          {
            field: 'statutoryMinimumDays',
            message: 'this policy has no statutory figure yet, so verification must state one',
          },
        ])
      }
    } else if (confirmedMinimum !== null && roundDays(confirmedMinimum) !== roundDays(storedMinimum)) {
      // Evidence for a different number cannot verify this row; publish a new version instead.
      throw new ConflictError('The verification figure does not match the policy statutory minimum', {
        policyId,
        storedMinimum,
        confirmedMinimum,
      })
    }

    if (state === STATUTORY_STATE.VERIFIED) {
      throw new ConflictError('This policy version is already verified', {
        policyId,
        verifiedAt: policy.legalVerifiedAt,
      })
    }

    // The floor is a minimum the employer may not go below, so it may not exceed the grant the policy
    // actually makes available. Verifying a larger number would create an entitlement that contradicts
    // its own legal basis; the remedy is a corrected version, verified afterwards.
    assertGrantCoversFloor({
      policy,
      statutoryMinimumDays: storedMinimum === null ? confirmedMinimum : storedMinimum,
    })

    const verifiedAt = now()

    const updated = await db.leavePolicy.update({
      where: { id: policyId },
      data: {
        legalVerificationStatus: 'VERIFIED',
        legalVerifiedAt: verifiedAt,
        legalVerifiedByUserId: user.userId,
        legalReference: reference.trim(),
        statutoryMinimumDays: storedMinimum === null ? roundDays(confirmedMinimum) : undefined,
        statutoryNote: note ?? undefined,
      },
      select: {
        id: true,
        code: true,
        version: true,
        statutoryMinimumDays: true,
        legalVerificationStatus: true,
        legalVerifiedAt: true,
        legalVerifiedByUserId: true,
        legalReference: true,
      },
    })

    await writeAudit(
      db,
      actor,
      'leave.policy.verified',
      { type: 'leave_policy', id: updated.id },
      `Statutory minimum verified for ${updated.code} version ${updated.version}`,
      {
        reference: updated.legalReference,
        before: {
          legalVerificationStatus: policy.legalVerificationStatus,
          legalVerifiedAt: policy.legalVerifiedAt,
          legalVerifiedByUserId: policy.legalVerifiedByUserId,
        },
        after: {
          legalVerificationStatus: updated.legalVerificationStatus,
          legalVerifiedAt: updated.legalVerifiedAt,
          legalVerifiedByUserId: updated.legalVerifiedByUserId,
        },
      },
      note ?? reference.trim(),
    )

    return { leavePolicy: updated }
  }

  /**
   * Record whether a statutory floor applies at all (LM-R5-A).
   *
   * This is the operation the old model lacked. `UNDER_REVIEW` and `NOT_APPLICABLE` both carry no
   * figure, so without an explicit transition a policy nobody had examined was indistinguishable from
   * one examined and found empty — and "we have not established an obligation" read as "there is no
   * obligation". Neither state grants or removes days; the company grant is untouched, so a policy
   * awaiting legal clarification stays usable.
   *
   * Refusals are deliberate:
   *
   * - a row that claims a figure must be verified or superseded by a new version, not relabelled, or
   *   the claim would disappear without evidence;
   * - a `VERIFIED` row keeps its evidence: withdrawing it is a new policy version's job, so the
   *   verification history stays in the audit trail it was written to;
   * - the note is mandatory, because an assessment with no stated basis is a status change pretending
   *   to be a finding.
   */
  async function recordStatutoryAssessment({ actor, user, policyId, status, note }) {
    const db = getDb()

    if (!Object.hasOwn(ASSESSMENT_PERMISSIONS, status)) {
      throw new ValidationError('Validation failed', [
        {
          field: 'status',
          message: `an assessment may record ${Object.keys(ASSESSMENT_PERMISSIONS).join(' or ')}; verification is a separate operation`,
        },
      ])
    }

    if (typeof note !== 'string' || note.trim().length < ASSESSMENT_NOTE_MIN) {
      throw new ValidationError('Validation failed', [
        {
          field: 'note',
          message: `an assessment must state its basis in at least ${ASSESSMENT_NOTE_MIN} characters`,
        },
      ])
    }

    if (note.trim().length > ASSESSMENT_NOTE_MAX) {
      throw new ValidationError('Validation failed', [
        { field: 'note', message: `an assessment note may not exceed ${ASSESSMENT_NOTE_MAX} characters` },
      ])
    }

    await assertStatutoryAuthority({ db, user, permissions: ASSESSMENT_PERMISSIONS[status] })

    const policy = await db.leavePolicy.findFirst({
      where: { id: policyId },
      select: {
        id: true,
        code: true,
        version: true,
        statutoryMinimumDays: true,
        legalVerificationStatus: true,
        legalVerifiedAt: true,
        legalVerifiedByUserId: true,
        legalReference: true,
        statutoryNote: true,
      },
    })

    if (policy === null || policy === undefined) throw new NotFoundError('Leave policy not found')

    const current = statutoryStateOf(policy)

    if (current === STATUTORY_STATE.VERIFIED) {
      throw new ConflictError('This policy version is verified; publish a new version to change its statutory position', {
        policyId,
        legalVerifiedAt: policy.legalVerifiedAt,
      })
    }

    if (policy.statutoryMinimumDays !== null && policy.statutoryMinimumDays !== undefined) {
      throw new ConflictError('This policy claims a statutory figure; verify it or publish a new version', {
        policyId,
        statutoryMinimumDays: Number(policy.statutoryMinimumDays),
      })
    }

    if (current === status && (policy.statutoryNote ?? '') === note.trim()) {
      return { leavePolicy: { ...policy, legalVerificationStatus: current }, changed: false }
    }

    const updated = await db.leavePolicy.update({
      where: { id: policyId },
      data: { legalVerificationStatus: status, statutoryNote: note.trim() },
      select: {
        id: true,
        code: true,
        version: true,
        statutoryMinimumDays: true,
        legalVerificationStatus: true,
        statutoryNote: true,
      },
    })

    await writeAudit(
      db,
      actor,
      'leave.policy.statutory-assessed',
      { type: 'leave_policy', id: updated.id },
      `Statutory applicability of ${updated.code} version ${updated.version} recorded as ${status}`,
      {
        before: { legalVerificationStatus: current, statutoryNote: policy.statutoryNote ?? null },
        after: { legalVerificationStatus: updated.legalVerificationStatus, statutoryNote: updated.statutoryNote },
      },
      note.trim(),
    )

    return { leavePolicy: updated, changed: true }
  }


  /**
   * Publish a new policy version.
   *
   * The previous version is closed the day before the new one starts, which keeps the effective
   * ranges contiguous and non-overlapping for the resolver and for a reader of the table.
   */
  async function createPolicy({ actor, user = null, input }) {
    const db = getDb()
    const leaveType = await db.leaveType.findFirst({
      where: { id: input.leaveTypeId },
      select: { id: true, code: true },
    })

    if (leaveType === null || leaveType === undefined) throw new NotFoundError('Leave type not found')

    const versions = await db.leavePolicy.findMany({
      where: { code: input.code },
      select: { version: true },
    })

    const version = versions.reduce((max, row) => (row.version > max ? row.version : max), 0) + 1
    const effectiveFrom = isoOf(input.effectiveFrom)

    const previous = await db.leavePolicy.findMany({
      where: { code: input.code, isActive: true },
      select: { id: true, effectiveFrom: true, effectiveTo: true },
    })

    for (const row of previous) {
      const start = isoOf(row.effectiveFrom)
      if (start >= effectiveFrom) continue
      const dayBefore = new Date(new Date(`${effectiveFrom}T00:00:00.000Z`).getTime() - 86_400_000)
      const closing = dayBefore.toISOString().slice(0, 10)

      if (row.effectiveTo !== null && isoOf(row.effectiveTo) < closing) continue

      await db.leavePolicy.update({
        where: { id: row.id },
        data: { effectiveTo: new Date(`${closing}T00:00:00.000Z`) },
        select: { id: true },
      })
    }

    const rawStatutory = input.statutoryMinimumDays ?? null
    const statutoryFigure = rawStatutory === null ? null : Number(rawStatutory)
    const statutory = statutoryFigure !== null && Number.isFinite(statutoryFigure) && statutoryFigure > 0

    if (input.legalVerificationStatus === STATUTORY_STATE.VERIFIED) {
      throw new ValidationError('Validation failed', [
        {
          field: 'legalVerificationStatus',
          message: 'a policy cannot be created as verified; statutory verification is a separate, evidence-backed operation',
        },
      ])
    }

    // A figure is a claim, so it cannot be created as "assessed as no floor" or as "not assessed".
    if (statutory && NO_FIGURE_STATES.includes(input.legalVerificationStatus)) {
      throw new ValidationError('Validation failed', [
        {
          field: 'legalVerificationStatus',
          message: 'a policy carrying a statutory figure starts as PENDING_VERIFICATION, not as a settled applicability state',
        },
      ])
    }

    if (!statutory && input.legalVerificationStatus === STATUTORY_STATE.PENDING_VERIFICATION) {
      throw new ValidationError('Validation failed', [
        {
          field: 'statutoryMinimumDays',
          message: 'PENDING_VERIFICATION means a figure is claimed, so the policy must state one',
        },
      ])
    }

    // Creation is not a route to declaring that no statutory floor applies: that is an assessment,
    // and it needs the same evidence authority as a verification because it makes the same kind of
    // legal claim. Weakening a row to `UNDER_REVIEW` needs only policy configuration.
    if (input.legalVerificationStatus === STATUTORY_STATE.NOT_APPLICABLE) {
      await assertStatutoryAuthority({ db, user, permissions: ASSESSMENT_PERMISSIONS.NOT_APPLICABLE })
    }

    const createdState = statutory
      ? STATUTORY_STATE.PENDING_VERIFICATION
      : input.legalVerificationStatus === STATUTORY_STATE.UNDER_REVIEW
        ? STATUTORY_STATE.UNDER_REVIEW
        : input.legalVerificationStatus === STATUTORY_STATE.NOT_APPLICABLE
          ? STATUTORY_STATE.NOT_APPLICABLE
          : STATUTORY_STATE.UNDER_REVIEW

    const policy = await db.leavePolicy.create({
      data: {
        code: input.code,
        name: input.name,
        version,
        leaveTypeId: input.leaveTypeId,
        establishmentType: input.establishmentType ?? null,
        branchId: input.branchId ?? null,
        departmentId: input.departmentId ?? null,
        employmentTypeId: input.employmentTypeId ?? null,
        entitlementUnit: input.entitlementUnit,
        annualEntitlementDays: input.annualEntitlementDays,
        statutoryMinimumDays: statutory ? roundDays(statutoryFigure) : null,
        // A statutory figure starts unverified. Without a figure the row says whether the question was
        // assessed (`NOT_APPLICABLE`) or is still open (`UNDER_REVIEW`, the default): a new policy
        // nobody has examined must not assert that no obligation exists (LM-R5-A).
        legalVerificationStatus: createdState,
        statutoryNote: input.statutoryNote ?? null,
        requiresConfirmation: input.requiresConfirmation ?? false,
        accrualFrequency: input.accrualFrequency,
        accrualAmount: input.accrualAmount,
        maxBalanceDays: input.maxBalanceDays ?? null,
        carryForwardLimitDays: input.carryForwardLimitDays ?? null,
        carryForwardExpiryMonths: input.carryForwardExpiryMonths ?? null,
        minServiceDays: input.minServiceDays ?? 0,
        noticeDays: input.noticeDays ?? 0,
        maxDaysPerRequest: input.maxDaysPerRequest ?? null,
        allowHalfDay: input.allowHalfDay,
        requiresDocument: input.requiresDocument,
        documentRequiredAfterDays: input.documentRequiredAfterDays ?? null,
        effectiveFrom: input.effectiveFrom,
        effectiveTo: input.effectiveTo ?? null,
        isActive: input.isActive,
        createdByUserId: actor?.userId ?? null,
      },
      select: {
        id: true,
        code: true,
        version: true,
        effectiveFrom: true,
        effectiveTo: true,
        statutoryMinimumDays: true,
        legalVerificationStatus: true,
        statutoryNote: true,
      },
    })

    await writeAudit(
      db,
      actor,
      'leave.policy.created',
      { type: 'leave_policy', id: policy.id },
      `Policy ${policy.code} version ${policy.version} published`,
      { leaveTypeId: leaveType.id, version: policy.version },
      'Policy version published',
    )

    return { leavePolicy: policy }
  }

  /** Explicit per-employee override; the resolver gives it priority over scope matching. */
  async function assignOverride({ actor, input }) {
    const db = getDb()
    const employee = await db.employee.findFirst({ where: { id: input.employeeId }, select: { id: true } })
    if (employee === null || employee === undefined) throw new NotFoundError('Employee not found')

    const policy = await db.leavePolicy.findFirst({
      where: { id: input.leavePolicyId },
      select: { id: true, code: true },
    })
    if (policy === null || policy === undefined) throw new NotFoundError('Leave policy not found')

    const duplicate = await db.employeeLeavePolicy.findFirst({
      where: {
        employeeId: input.employeeId,
        leavePolicyId: input.leavePolicyId,
        effectiveFrom: input.effectiveFrom,
      },
      select: { id: true },
    })

    if (duplicate !== null && duplicate !== undefined) {
      throw new ConflictError('This employee already has this policy from that date', {
        employeeLeavePolicyId: duplicate.id,
      })
    }

    const override = await db.employeeLeavePolicy.create({
      data: {
        employeeId: input.employeeId,
        leavePolicyId: input.leavePolicyId,
        effectiveFrom: input.effectiveFrom,
        effectiveTo: input.effectiveTo ?? null,
        overrideReason: input.overrideReason ?? null,
      },
      select: { id: true, employeeId: true, leavePolicyId: true, effectiveFrom: true, effectiveTo: true },
    })

    await writeAudit(
      db,
      actor,
      'leave.override.created',
      { type: 'leave_employee_policy', id: override.id },
      `Policy ${policy.code} assigned to an employee as an override`,
      { employeeId: input.employeeId, leavePolicyId: input.leavePolicyId },
      input.overrideReason ?? null,
    )

    return { override }
  }

  /**
   * The approved seed, idempotent by natural key.
   *
   * Safe to run on an installation that already has rows: each type is matched by code, each
   * policy by code and version, and the workflow by code and version. Running it twice creates
   * nothing the second time and reports what it found.
   */
  async function seedDefaults({ actor }) {
    const db = getDb()
    const report = { types: { created: 0, existing: 0 }, policies: { created: 0, existing: 0 }, workflow: null }

    const typeIdByCode = new Map()
    let firstCreatedId = null

    for (const seed of LEAVE_TYPE_SEED) {
      const existing = await db.leaveType.findFirst({ where: { code: seed.code }, select: { id: true } })

      if (existing !== null && existing !== undefined) {
        typeIdByCode.set(seed.code, existing.id)
        report.types.existing += 1
        continue
      }

      const created = await db.leaveType.create({
        data: {
          code: seed.code,
          name: seed.name,
          isPaid: seed.isPaid,
          requiresDocument: seed.requiresDocument,
          requiresApproval: seed.requiresApproval,
          allowHalfDay: seed.allowHalfDay,
          genderRestriction: seed.genderRestriction,
          maxConsecutiveDays: seed.maxConsecutiveDays,
          isActive: true,
        },
        select: { id: true, code: true },
      })

      typeIdByCode.set(seed.code, created.id)
      firstCreatedId ??= created.id
      report.types.created += 1
    }

    for (const seed of LEAVE_POLICY_SEED) {
      const existing = await db.leavePolicy.findMany({ where: { code: seed.code }, select: { version: true } })

      if (existing.length > 0) {
        report.policies.existing += 1
        continue
      }

      await db.leavePolicy.create({
        data: {
          code: seed.code,
          name: seed.name,
          version: 1,
          leaveTypeId: typeIdByCode.get(seed.typeCode),
          establishmentType: seed.establishmentType,
          entitlementUnit: seed.entitlementUnit,
          annualEntitlementDays: seed.annualEntitlementDays,
          statutoryMinimumDays: seed.statutoryMinimumDays,
          // The status records what the row claims. A figure is a pending claim; no figure is either
          // "assessed as no floor" or "not assessed", which are different rows. The seed says which
          // one it is for each row (`statutoryApplicability`), and defaults to `UNDER_REVIEW` because
          // silence about a statutory question is not a finding (LM-R5-A). A note asking counsel about
          // the factory amounts is not a claim, and probation (`requiresConfirmation`) is an
          // eligibility gate, not evidence of a statutory floor.
          legalVerificationStatus: statutoryStateForSeed(seed),
          requiresConfirmation: seed.requiresConfirmation === true,
          statutoryNote: seed.statutoryNote,
          accrualFrequency: seed.accrualFrequency,
          accrualAmount: seed.accrualAmount,
          carryForwardLimitDays: seed.carryForwardLimitDays,
          carryForwardExpiryMonths: seed.carryForwardExpiryMonths,
          maxDaysPerRequest: seed.maxDaysPerRequest,
          allowHalfDay: seed.allowHalfDay,
          requiresDocument: seed.requiresDocument,
          documentRequiredAfterDays: seed.documentRequiredAfterDays ?? null,
          effectiveFrom: new Date(`${today().slice(0, 4)}-01-01T00:00:00.000Z`),
          isActive: true,
          createdByUserId: actor?.userId ?? null,
        },
        select: { id: true },
      })

      report.policies.created += 1
    }

    const workflows = await db.approvalWorkflow.findMany({
      where: { code: LEAVE_WORKFLOW_SEED.code },
      select: { id: true, version: true },
    })

    if (workflows.length > 0) {
      report.workflow = { created: false, version: workflows[0].version, id: workflows[0].id }
    } else {
      const workflow = await db.approvalWorkflow.create({
        data: {
          code: LEAVE_WORKFLOW_SEED.code,
          name: LEAVE_WORKFLOW_SEED.name,
          module: LEAVE_WORKFLOW_SEED.module,
          subjectType: LEAVE_WORKFLOW_SEED.subjectType,
          version: 1,
          description: LEAVE_WORKFLOW_SEED.description,
          isActive: true,
        },
        select: { id: true, version: true },
      })

      await db.approvalWorkflowStep.createMany({
        data: LEAVE_WORKFLOW_SEED.steps.map((step) => ({
          workflowId: workflow.id,
          sequence: step.sequence,
          name: step.name,
          approverType: step.approverType,
          permissionCode: step.permissionCode ?? null,
          minApprovals: step.minApprovals,
          isOptional: step.isOptional,
          slaHours: step.slaHours ?? null,
          canDelegate: true,
        })),
      })

      report.workflow = { created: true, version: workflow.version, id: workflow.id }
    }

    // The seed is a batch, so the row it names is the workflow it created (or the first type when
    // no workflow was needed). An invented id would be an audit row pointing at nothing.
    const seededEntity =
      report.workflow === null || report.workflow === undefined
        ? { type: 'leave_type', id: firstCreatedId ?? typeIdByCode.values().next().value ?? null }
        : { type: 'approval_workflow', id: report.workflow.id }

    await writeAudit(
      db,
      actor,
      'leave.config.seeded',
      seededEntity,
      'Leave types, policies and approval workflow seeded',
      report,
    )

    return report
  }

  /** Guard against a caller seeding a policy whose frequency and amount contradict the CHECK. */
  function assertAccrualShape(input) {
    const none = input.accrualFrequency === 'NONE'
    if (none && Number(input.accrualAmount) !== 0) {
      throw new ValidationError('Validation failed', [
        { field: 'accrualAmount', message: 'a policy with accrualFrequency NONE must carry 0' },
      ])
    }
    if (!none && Number(input.accrualAmount) <= 0) {
      throw new ValidationError('Validation failed', [
        { field: 'accrualAmount', message: 'an accruing policy must carry a positive amount' },
      ])
    }
  }

  return {
    listTypes,
    createType,
    updateType,
    listPolicies,
    createPolicy,
    assignOverride,
    seedDefaults,
    verifyPolicy,
    recordStatutoryAssessment,
    assertAccrualShape,
  }
}

export const leaveConfigurationService = createLeaveConfigurationService()
export default leaveConfigurationService
