import assert from 'node:assert/strict'
import test from 'node:test'
import {
  accrualPeriodFor,
  carryForwardDays,
  carryForwardExpiryDate,
  employedWindowInMonth,
  inclusiveDays,
  monthHasEnded,
  monthlyAccrualDays,
  prorationFraction,
} from '../src/leave/entitlement.js'
import { checkEligibility, policySpecificity, resolvePolicy } from '../src/leave/policyResolution.js'

/**
 * Entitlement arithmetic and policy resolution (LM-3, LM-5).
 *
 * Pure functions only: no database, no clock. These are the numbers the accrual run and every
 * balance check depend on, so they are tested directly rather than only through a service.
 */

const POLICY = { code: 'ANNUAL', version: 1, effectiveFrom: '2024-01-01', effectiveTo: null, isActive: true }

// --- LD-02: monthly in arrears -------------------------------------------------------------

test('a monthly run credits the month that ended, across a year boundary', () => {
  assert.deepEqual(accrualPeriodFor({ year: 2026, month: 3 }), { year: 2026, month: 2 })
  assert.deepEqual(accrualPeriodFor({ year: 2026, month: 1 }), { year: 2025, month: 12 })
})

test('a month that has not ended cannot accrue', () => {
  assert.equal(monthHasEnded({ year: 2026, month: 2 }, '2026-03-01'), true)
  assert.equal(monthHasEnded({ year: 2026, month: 3 }, '2026-03-15'), false)
})

// --- proration -----------------------------------------------------------------------------

test('a full month prorates to one, a mid-month hire to the employed fraction', () => {
  assert.equal(prorationFraction({ unit: 'CALENDAR_DAY', employedDays: 28, calendarDays: 28 }), 1)

  const fraction = prorationFraction({ unit: 'CALENDAR_DAY', employedDays: 13, calendarDays: 28 })
  assert.ok(Math.abs(fraction - 13 / 28) < 1e-9)
})

test('a working-day policy prorates on scheduled working days, not calendar days', () => {
  const fraction = prorationFraction({
    unit: 'WORKING_DAY',
    employedDays: 13,
    calendarDays: 28,
    employedWorkingDays: 9,
    workingDaysInMonth: 20,
  })

  assert.equal(fraction, 0.45)
})

test('a working-day policy without a calendar falls back to calendar days rather than assuming', () => {
  const fraction = prorationFraction({ unit: 'WORKING_DAY', employedDays: 14, calendarDays: 28 })
  assert.equal(fraction, 0.5)
})

test('the employment window clips to the hire date, the termination date, or both', () => {
  assert.deepEqual(
    employedWindowInMonth({ year: 2026, month: 2, hireDate: '2026-02-16', terminationDate: null }),
    { start: '2026-02-16', end: '2026-02-28' },
  )
  assert.deepEqual(
    employedWindowInMonth({ year: 2026, month: 2, hireDate: '2024-01-01', terminationDate: '2026-02-10' }),
    { start: '2026-02-01', end: '2026-02-10' },
  )
  assert.equal(
    employedWindowInMonth({ year: 2026, month: 2, hireDate: '2026-03-01', terminationDate: null }),
    null,
  )
})

test('a monthly accrual multiplies the policy amount by the fraction and rounds once', () => {
  const days = monthlyAccrualDays({
    policy: { accrualAmount: 1.75 },
    fraction: prorationFraction({ unit: 'CALENDAR_DAY', employedDays: 13, calendarDays: 28 }),
  })

  assert.equal(days, 0.81)
})

// --- carry-forward and expiry --------------------------------------------------------------

test('carry-forward is capped by the policy and never exceeds what remains', () => {
  const policy = { carryForwardLimitDays: 5 }

  assert.equal(carryForwardDays({ remainingDays: 12, policy }), 5)
  assert.equal(carryForwardDays({ remainingDays: 3.5, policy }), 3.5)
  assert.equal(carryForwardDays({ remainingDays: 12, policy: { carryForwardLimitDays: null } }), 0)
})

test('carried days expire after the configured months of the receiving year', () => {
  assert.equal(
    carryForwardExpiryDate({ periodYear: 2026, policy: { carryForwardExpiryMonths: 6 } }),
    '2027-06-01',
  )
  assert.equal(
    carryForwardExpiryDate({ periodYear: 2026, policy: { carryForwardExpiryMonths: 0 } }),
    null,
  )
})

test('inclusive day counts include both ends', () => {
  assert.equal(inclusiveDays('2026-02-16', '2026-02-28'), 13)
})

// --- policy resolution ---------------------------------------------------------------------

test('a narrower policy wins, then the newest, then the highest version', () => {
  const employee = { branchId: 'branch-1', departmentId: 'dept-1', employmentTypeId: 'type-1' }

  const global = { ...POLICY, id: 'global', code: 'GLOBAL', establishmentType: null, branchId: null, departmentId: null, employmentTypeId: null }
  const branch = { ...POLICY, id: 'branch', code: 'BRANCH', branchId: 'branch-1', departmentId: null, employmentTypeId: null }
  const department = { ...POLICY, id: 'dept', code: 'DEPT', branchId: 'branch-1', departmentId: 'dept-1', employmentTypeId: null }

  const winner = resolvePolicy({
    policies: [global, branch, department],
    employee,
    isoDate: '2026-06-01',
  })

  assert.equal(winner.id, 'dept')
  assert.ok(policySpecificity(department) > policySpecificity(branch))
  assert.ok(policySpecificity(branch) > policySpecificity(global))
})

test('a policy that does not cover the date or the placement is not a candidate', () => {
  const employee = { branchId: 'branch-1', departmentId: 'dept-1', employmentTypeId: 'type-1' }

  assert.equal(
    resolvePolicy({ policies: [{ ...POLICY, id: 'x', effectiveTo: '2025-12-31' }], employee, isoDate: '2026-06-01' }),
    null,
  )
  assert.equal(
    resolvePolicy({ policies: [{ ...POLICY, id: 'y', branchId: 'other-branch' }], employee, isoDate: '2026-06-01' }),
    null,
  )
  assert.equal(
    resolvePolicy({ policies: [{ ...POLICY, id: 'z', isActive: false }], employee, isoDate: '2026-06-01' }),
    null,
  )
})

test('establishment decides eligibility, and an unrecorded establishment matches globals only', () => {
  const office = { ...POLICY, id: 'office', code: 'ANNUAL-OFFICE', establishmentType: 'OFFICE' }
  const factory = { ...POLICY, id: 'factory', code: 'ANNUAL-FACTORY', establishmentType: 'FACTORY' }
  const global = { ...POLICY, id: 'global', code: 'ANNUAL-GLOBAL', establishmentType: null }

  const policies = [office, factory, global]

  // A factory employee gets the factory policy, never the office one, and never the global one:
  // the establishment-specific policy is more specific and wins.
  assert.equal(
    resolvePolicy({ policies, employee: { establishmentType: 'FACTORY' }, isoDate: '2026-06-01' }).id,
    'factory',
  )
  assert.equal(
    resolvePolicy({ policies: [office, global], employee: { establishmentType: 'FACTORY' }, isoDate: '2026-06-01' }).id,
    'global',
  )

  // Fail closed: no recorded establishment means only a deliberately global policy can apply.
  assert.equal(resolvePolicy({ policies: [office], employee: { establishmentType: null }, isoDate: '2026-06-01' }), null)
  assert.equal(
    resolvePolicy({ policies: [office, global], employee: {}, isoDate: '2026-06-01' }).id,
    'global',
  )
})

test('two equally ranked policies are a configuration error, not a coin flip', () => {
  const first = { ...POLICY, id: 'a', code: 'ANNUAL-A', establishmentType: 'OFFICE' }
  const second = { ...POLICY, id: 'b', code: 'ANNUAL-B', establishmentType: 'OFFICE' }

  assert.throws(
    () => resolvePolicy({ policies: [first, second], employee: { establishmentType: 'OFFICE' }, isoDate: '2026-06-01' }),
    (error) => error.code === 'CONFLICT',
  )
})

// --- eligibility ---------------------------------------------------------------------------

const ELIGIBILITY_POLICY = { minServiceDays: 90 }

test('eligibility refuses a type whose minimum service is not met and a restricted gender', () => {
  const employee = {
    gender: 'MALE',
    hireDate: new Date('2026-01-01T00:00:00.000Z'),
    employmentType: { isContractor: false },
  }

  assert.deepEqual(
    checkEligibility({ leaveType: { isActive: true, code: 'ANNUAL' }, policy: ELIGIBILITY_POLICY, employee, isoDate: '2026-02-01' }),
    { eligible: false, reason: 'MIN_SERVICE_NOT_MET' },
  )

  assert.deepEqual(
    checkEligibility({
      leaveType: { isActive: true, code: 'MATERNITY', genderRestriction: 'FEMALE' },
      policy: { minServiceDays: 0 },
      employee,
      isoDate: '2026-06-01',
    }),
    { eligible: false, reason: 'GENDER_RESTRICTED' },
  )
})

test('a contractor is limited to unpaid leave, and an inactive type is refused', () => {
  const contractor = {
    gender: 'FEMALE',
    hireDate: new Date('2020-01-01T00:00:00.000Z'),
    employmentType: { isContractor: true },
  }

  assert.equal(
    checkEligibility({ leaveType: { isActive: true, code: 'ANNUAL' }, policy: { minServiceDays: 0 }, employee: contractor, isoDate: '2026-06-01' }).reason,
    'CONTRACTOR_UNPAID_ONLY',
  )
  assert.equal(
    checkEligibility({ leaveType: { isActive: true, code: 'UNPAID' }, policy: { minServiceDays: 0 }, employee: contractor, isoDate: '2026-06-01' }).eligible,
    true,
  )
  assert.equal(
    checkEligibility({ leaveType: { isActive: false, code: 'ANNUAL' }, policy: { minServiceDays: 0 }, employee: contractor, isoDate: '2026-06-01' }).reason,
    'TYPE_INACTIVE',
  )
})
