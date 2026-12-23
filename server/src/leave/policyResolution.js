import { ConflictError } from '../utils/AppError.js'

/**
 * Leave policy resolution (LM-3, corrected by LM-R4 §7.1, §7.4, §7.6).
 *
 * Pure functions over rows already loaded, so the order is testable without a database.
 *
 * Resolution follows the same shape as attendance policy resolution (BR-17): an explicit employee
 * override wins, then the most specific scope, then the newest version. Scopes are additive, so a
 * policy scoped to a department *and* an employment type beats one scoped to the department alone.
 * Ties are broken by `effectiveFrom` (newest first) and then by `version`.
 *
 * Establishment is a real eligibility condition, not a weight. `hr_employee.establishment_type`
 * decides it: a policy written for `OFFICE` never matches a `FACTORY` employee, and an employee
 * whose establishment is not recorded matches only policies that are deliberately global
 * (`establishmentType = null`). That is fail-closed: leave is not granted on an assumption about
 * where someone works.
 *
 * Equal-priority candidates are a configuration error, not something to guess at: resolution throws
 * instead of silently taking the newest row, because two policies that are equally specific and
 * effective on the same day produce different entitlements depending on row order.
 */

/** Higher wins. An unscoped policy scores 0; every narrowing field adds its weight. */
export function policySpecificity(policy) {
  let score = 0
  if (policy.departmentId) score += 40
  if (policy.employmentTypeId) score += 20
  if (policy.branchId) score += 10
  if (policy.establishmentType) score += 5

  return score
}

function effectiveFromTime(policy) {
  const value = policy.effectiveFrom instanceof Date ? policy.effectiveFrom : new Date(policy.effectiveFrom)

  return value.getTime()
}

function effectiveToTime(policy) {
  if (policy.effectiveTo === null || policy.effectiveTo === undefined) return Infinity
  const value = policy.effectiveTo instanceof Date ? policy.effectiveTo : new Date(policy.effectiveTo)
  return value.getTime()
}

/** Whether a policy row is active and covers `isoDate`. */
export function isEffectiveOn(policy, isoDate) {
  if (policy.isActive === false) return false

  const date = new Date(`${isoDate}T00:00:00.000Z`).getTime()

  return effectiveFromTime(policy) <= date && date <= effectiveToTime(policy)
}

/**
 * True when the policy's establishment matches the employee's.
 *
 * A policy without an establishment is global and matches everyone. A policy *with* one requires the
 * employee to carry the same value; an employee with no recorded establishment therefore falls back
 * to global policies only.
 */
export function matchesEstablishment(policy, employee) {
  if (!policy.establishmentType) return true
  return employee?.establishmentType === policy.establishmentType
}

/** True when the policy can apply to this employee's organisation placement. */
export function matchesEmployee(policy, employee) {
  if (!matchesEstablishment(policy, employee)) return false
  if (policy.branchId && policy.branchId !== employee.branchId) return false
  if (policy.departmentId && policy.departmentId !== employee.departmentId) return false
  if (policy.employmentTypeId && policy.employmentTypeId !== employee.employmentTypeId) return false

  return true
}

/** The rank a candidate is compared on. Equal ranks cannot be broken deterministically. */
function rankOf(policy) {
  return {
    specificity: policySpecificity(policy),
    from: effectiveFromTime(policy),
    version: Number(policy.version ?? 1),
  }
}

/**
 * Pick the winning policy for one leave type on one date.
 *
 * `policies` may contain every row for the type; the function filters by date, by the employee's
 * placement and by `isActive`. Throws `ConflictError` when two candidates rank identically, which
 * means the configuration has to be corrected rather than resolved by luck.
 */
export function resolvePolicy({ policies = [], employee, isoDate, leaveTypeId = null }) {
  const candidates = policies.filter(
    (policy) =>
      (leaveTypeId === null || policy.leaveTypeId === leaveTypeId) &&
      matchesEmployee(policy, employee) &&
      isEffectiveOn(policy, isoDate),
  )

  if (candidates.length === 0) return null
  if (candidates.length === 1) return candidates[0]

  const ranked = candidates
    .map((policy) => ({ policy, rank: rankOf(policy) }))
    .sort((left, right) => {
      const bySpecificity = right.rank.specificity - left.rank.specificity
      if (bySpecificity !== 0) return bySpecificity

      const byFrom = right.rank.from - left.rank.from
      if (byFrom !== 0) return byFrom

      return right.rank.version - left.rank.version
    })

  const best = ranked[0].rank
  const tied = ranked.filter(
    (entry) =>
      entry.rank.specificity === best.specificity &&
      entry.rank.from === best.from &&
      entry.rank.version === best.version,
  )

  if (tied.length > 1) {
    throw new ConflictError('The leave policy configuration is ambiguous for this employee and date', {
      leaveTypeId,
      isoDate,
      codes: tied.map((entry) => entry.policy.code),
    })
  }

  return ranked[0].policy
}

/**
 * The policy rows an employee may use, with an explicit override beating scope resolution.
 *
 * `overrides` are `leave_employee_policy` rows joined to their policy. An override is considered
 * when it is in force on `isoDate`; one that has not started, or has already ended, is ignored
 * rather than treated as a revocation, so the employee falls back to the scoped policy.
 */
export function resolvePolicyForEmployee({ policies, overrides = [], employee, isoDate, leaveTypeId }) {
  const date = new Date(`${isoDate}T00:00:00.000Z`).getTime()

  const override = overrides.find(
    (row) =>
      row.leavePolicy?.leaveTypeId === leaveTypeId &&
      row.leavePolicy?.isActive !== false &&
      effectiveFromTime({ effectiveFrom: row.effectiveFrom }) <= date &&
      date <= effectiveToTime({ effectiveTo: row.effectiveTo ?? row.leavePolicy?.effectiveTo }),
  )

  if (override?.leavePolicy) return { policy: override.leavePolicy, source: 'EMPLOYEE_OVERRIDE' }

  const policy = resolvePolicy({ policies, employee, isoDate, leaveTypeId })

  return policy === null ? { policy: null, source: null } : { policy, source: 'SCOPE' }
}

function isoOf(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value ?? '').slice(0, 10)
}

const DAY_MS = 86_400_000

/**
 * Eligibility (LD-07, LD-08, LD-13, LM-R4 §7.4, §7.5): whether this employee may use this leave
 * type at all.
 *
 * Returns `{ eligible, reason }` instead of throwing so a caller can report every blocked type in
 * one response. Employment state, confirmation and minimum service are checked here so no caller can
 * skip them.
 */
export function checkEligibility({ leaveType, policy, employee, isoDate }) {
  if (leaveType.isActive !== true) return { eligible: false, reason: 'TYPE_INACTIVE' }
  if (policy === null) return { eligible: false, reason: 'NO_POLICY' }

  if (employee.isActive === false) return { eligible: false, reason: 'EMPLOYMENT_INACTIVE' }

  if (employee.terminationDate !== null && employee.terminationDate !== undefined) {
    const termination = isoOf(employee.terminationDate)
    if (termination !== '' && isoDate > termination) {
      return { eligible: false, reason: 'EMPLOYMENT_ENDED' }
    }
  }

  if (leaveType.genderRestriction && leaveType.genderRestriction !== employee.gender) {
    return { eligible: false, reason: 'GENDER_RESTRICTED' }
  }

  if (employee.employmentType?.isContractor === true && leaveType.code !== 'UNPAID') {
    return { eligible: false, reason: 'CONTRACTOR_UNPAID_ONLY' }
  }

  const hire = employee.hireDate instanceof Date ? employee.hireDate : new Date(employee.hireDate)
  const date = new Date(`${isoDate}T00:00:00.000Z`)
  const serviceDays = Math.floor((date.getTime() - hire.getTime()) / DAY_MS)

  if (policy.minServiceDays > 0 && serviceDays < policy.minServiceDays) {
    return { eligible: false, reason: 'MIN_SERVICE_NOT_MET' }
  }

  if (policy.requiresConfirmation === true) {
    const confirmed =
      employee.confirmationDate !== null &&
      employee.confirmationDate !== undefined &&
      isoOf(employee.confirmationDate) !== '' &&
      isoOf(employee.confirmationDate) <= isoDate

    if (!confirmed) return { eligible: false, reason: 'PROBATION_NOT_CONFIRMED' }
  }

  return { eligible: true, reason: null }
}
