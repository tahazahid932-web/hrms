import { ValidationError } from '../utils/AppError.js'
import { roundDays } from './leaveDays.js'

/**
 * Statutory applicability of a leave policy (LM-R5-A).
 *
 * Four states, and the difference between them is a *claim*, not a workflow position:
 *
 * - `UNDER_REVIEW` — nobody has determined yet whether a statutory floor applies. No figure is on
 *   the row.
 * - `NOT_APPLICABLE` — an assessment established that no statutory floor applies to this type and
 *   establishment. No figure is on the row.
 * - `PENDING_VERIFICATION` — a specific figure is claimed (the client's brief states it) and awaits
 *   documentary evidence. The figure is stored, and is deliberately not operative.
 * - `VERIFIED` — the figure and the evidence behind it have been recorded by an authorised user.
 *
 * `UNDER_REVIEW` and `NOT_APPLICABLE` used to be the same row: both carried no figure, so a policy
 * nobody had assessed was indistinguishable from one assessed as having no obligation. Unknown is
 * not a finding, so this module refuses to read an absent state as "no obligation": an unrecognised
 * or missing status is treated as `UNDER_REVIEW`, which is the fail-closed direction.
 *
 * Nothing here grants days. The statutory figure is a floor on the company grant, and it becomes
 * operative only when `VERIFIED`; `entitlementBasis` therefore reports both numbers and never
 * substitutes a claimed figure for a verified one.
 */

export const STATUTORY_STATE = Object.freeze({
  UNDER_REVIEW: 'UNDER_REVIEW',
  NOT_APPLICABLE: 'NOT_APPLICABLE',
  PENDING_VERIFICATION: 'PENDING_VERIFICATION',
  VERIFIED: 'VERIFIED',
})

/** The states that carry no figure, and the states an assessment may move between. */
export const NO_FIGURE_STATES = Object.freeze([
  STATUTORY_STATE.UNDER_REVIEW,
  STATUTORY_STATE.NOT_APPLICABLE,
])

const KNOWN_STATES = new Set(Object.values(STATUTORY_STATE))

/**
 * The state of a policy row.
 *
 * A missing or unrecognised status reads as `UNDER_REVIEW`. Rows written before the state existed,
 * or by a client that invented a value, are unknown — and unknown must never be reported as "no
 * statutory obligation".
 */
export function statutoryStateOf(policy) {
  const raw = policy?.legalVerificationStatus

  return KNOWN_STATES.has(raw) ? raw : STATUTORY_STATE.UNDER_REVIEW
}

/** True only when the figure has been verified with evidence. */
export function isStatutoryVerified(policy) {
  return statutoryStateOf(policy) === STATUTORY_STATE.VERIFIED
}

function positiveOrNull(value) {
  if (value === null || value === undefined) return null

  const days = Number(value)

  return Number.isFinite(days) && days > 0 ? roundDays(days) : null
}

/** The verified statutory floor, or null. A claim is not a floor. */
export function verifiedStatutoryFloor(policy) {
  return isStatutoryVerified(policy) ? positiveOrNull(policy?.statutoryMinimumDays) : null
}

/** The figure a `PENDING_VERIFICATION` row claims, or null. Never operative. */
export function claimedStatutoryFloor(policy) {
  return statutoryStateOf(policy) === STATUTORY_STATE.PENDING_VERIFICATION
    ? positiveOrNull(policy?.statutoryMinimumDays)
    : null
}

/**
 * The numbers behind an entitlement decision.
 *
 * `effectiveDays` is the company grant raised to the verified floor if, for any reason, the grant is
 * lower: a verified floor is a minimum the employer may not go below. Policy verification refuses to
 * create that state (`assertGrantCoversFloor`), so this is a defence against data written outside the
 * service rather than a routine adjustment.
 */
export function entitlementBasis({ policy, grantDays = null }) {
  const state = statutoryStateOf(policy)
  const grant = roundDays(Number(grantDays ?? policy?.annualEntitlementDays ?? 0))
  const floor = verifiedStatutoryFloor(policy)

  return {
    state,
    grantDays: grant,
    verifiedFloorDays: floor,
    claimedFloorDays: claimedStatutoryFloor(policy),
    effectiveDays: floor === null ? grant : roundDays(Math.max(grant, floor)),
    floorBinds: floor !== null && floor > grant,
    underReview: state === STATUTORY_STATE.UNDER_REVIEW,
  }
}

/**
 * Refuse a grant that does not cover the statutory figure being verified.
 *
 * Verifying a floor above the company grant would leave the system granting less than the law
 * requires. The remedy is a new policy version with the correct grant, verified afterwards — not a
 * verification that quietly contradicts the entitlement it is attached to.
 */
export function assertGrantCoversFloor({ policy, statutoryMinimumDays, field = 'statutoryMinimumDays' }) {
  const grant = roundDays(Number(policy?.annualEntitlementDays ?? 0))
  const floor = positiveOrNull(statutoryMinimumDays)

  if (floor === null) return grant

  if (floor > grant) {
    throw new ValidationError('Validation failed', [
      {
        field,
        message:
          `the company grant (${grant} day(s)) is below the statutory figure being verified (${floor}); ` +
          'publish a new policy version with the correct grant, then verify it',
      },
    ])
  }

  return grant
}
