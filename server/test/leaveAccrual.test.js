import assert from 'node:assert/strict'
import test from 'node:test'
import { createFakeDb } from './support/fakeDb.js'
import {
  APPROVER,
  DEPARTMENT,
  LEAVE_EMPLOYEE,
  LEAVE_POLICY,
  LEAVE_TYPE,
  USER,
  dateValue,
  leavePolicyRow,
  leaveSeed,
  leaveTypeRow,
} from './support/leaveFixtures.js'
import { randomUUID } from 'node:crypto'
import { createLeaveAccrualService } from '../src/services/leaveAccrual.service.js'
import { createLeaveLedgerService } from '../src/services/leaveLedger.service.js'
import { createAuditService } from '../src/services/audit.service.js'

/**
 * Accrual, carry-forward, expiry, adjustments and reconciliation (LM-5).
 *
 * The clock is injected so "the run executes in March and credits February" is a fact of the test,
 * not of the day it happens to be run on.
 */

const ACTOR = { userId: USER.admin, ipAddress: null, userAgent: null }

const USER_CTX = { userId: APPROVER.hr }

function harness({ seed = {}, today = '2026-03-05' } = {}) {
  const db = createFakeDb({ seed: leaveSeed(seed) })
  const ledger = createLeaveLedgerService({ getDb: () => db })
  const accrual = createLeaveAccrualService({
    getDb: () => db,
    ledger,
    auditService: createAuditService({ getDb: () => db }),
    now: () => new Date(`${today}T09:00:00.000Z`),
    today: () => today,
  })

  return { db, ledger, accrual }
}

test('a run in March credits February, prorated to the hire date, and is idempotent', async () => {
  const { db, ledger, accrual } = harness({
    seed: {
      employee: [
        {
          id: LEAVE_EMPLOYEE.standard,
          employeeNumber: 'EMP-0001',
          userId: USER.subject,
          gender: 'FEMALE',
          departmentId: null,
          branchId: null,
          employmentTypeId: null,
          hireDate: dateValue('2026-02-16'),
          terminationDate: null,
          isActive: true,
        },
      ],
      // A calendar-day policy avoids the schedule lookup: this test is about the run, not the week.
      leavePolicy: [leavePolicyRow({ entitlementUnit: 'CALENDAR_DAY', accrualAmount: 1.75 })],
    },
  })

  const first = await accrual.runMonthlyAccrual({ user: USER_CTX, actor: ACTOR, periodYear: 2026, periodMonth: 3 })

  assert.equal(first.period.year, 2026)
  assert.equal(first.period.month, 2)
  assert.equal(first.entries.length, 1)
  // 1.75 × 13/28 = 0.8125, stored to two places.
  assert.equal(first.entries[0].days, 0.81)

  const balance = await ledger.balance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })
  assert.equal(balance.accruedDays, 0.81)

  const second = await accrual.runMonthlyAccrual({ user: USER_CTX, actor: ACTOR, periodYear: 2026, periodMonth: 3 })
  assert.deepEqual(second.entries, [])
  assert.equal(
    (await ledger.history(db, { employeeId: LEAVE_EMPLOYEE.standard, leaveTypeId: LEAVE_TYPE.annual, periodYear: 2026 })).entries.length,
    1,
  )
})

test('an employee policy assignment outranks the scope-matched policy in the run', async () => {
  // The assigned policy is deliberately less specific (it names a department the employee is not in),
  // so it can only win through the assignment. Before the fix the run read the scope rows alone and
  // credited 1.75 to somebody the product had assigned a 3-day policy — the same employee the request
  // screens resolve through the assignment.
  const { db, ledger, accrual } = harness({
    seed: {
      employee: [
        {
          id: LEAVE_EMPLOYEE.standard,
          employeeNumber: 'EMP-0001',
          userId: USER.subject,
          gender: 'FEMALE',
          departmentId: null,
          branchId: null,
          employmentTypeId: null,
          hireDate: dateValue('2026-01-05'),
          terminationDate: null,
          isActive: true,
        },
      ],
      leavePolicy: [
        leavePolicyRow({ entitlementUnit: 'CALENDAR_DAY', accrualAmount: 1.75 }),
        leavePolicyRow({
          id: '00000000-0000-4000-8000-0000000000c1',
          code: 'ANNUAL-OFFICE-EXEC',
          version: 1,
          departmentId: DEPARTMENT.id,
          entitlementUnit: 'CALENDAR_DAY',
          accrualAmount: 3,
        }),
      ],
      employeeLeavePolicy: [
        {
          id: randomUUID(),
          employeeId: LEAVE_EMPLOYEE.standard,
          leavePolicyId: '00000000-0000-4000-8000-0000000000c1',
          effectiveFrom: dateValue('2026-01-01'),
          effectiveTo: null,
          overrideReason: 'Executive entitlement agreed at offer stage',
        },
      ],
    },
  })

  const result = await accrual.runMonthlyAccrual({ user: USER_CTX, actor: ACTOR, periodYear: 2026, periodMonth: 3 })

  assert.equal(result.entries.length, 1)
  assert.equal(result.entries[0].days, 3)

  const balance = await ledger.balance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })
  assert.equal(balance.accruedDays, 3)
})

test('a month that has not ended is refused rather than part-accrued', async () => {
  // Asking for June in March targets a credited month (May) that has not ended; the guard refuses
  // rather than accruing a partial month.
  const { accrual } = harness({ today: '2026-03-15' })

  await assert.rejects(
    () => accrual.runMonthlyAccrual({ user: USER_CTX, actor: ACTOR, periodYear: 2026, periodMonth: 6 }),
    (error) => error.code === 'VALIDATION_ERROR',
  )
})

test('a dry run reports the entries without writing them', async () => {
  const { db, ledger, accrual } = harness()

  const result = await accrual.runMonthlyAccrual({ user: USER_CTX, actor: ACTOR, periodYear: 2026, periodMonth: 3, dryRun: true })

  assert.equal(result.dryRun, true)
  assert.equal(result.entries.length, 1)
  assert.equal(
    (await db.leaveAccrual.findMany({ where: { employeeId: LEAVE_EMPLOYEE.standard } })).length,
    0,
  )
  assert.equal(
    (await ledger.balance(db, { employeeId: LEAVE_EMPLOYEE.standard, leaveTypeId: LEAVE_TYPE.annual, periodYear: 2026 }))
      .accruedDays,
    0,
  )
})

test('a working-day policy accrues on scheduled working days', async () => {
  // Hired on Monday 2026-02-16; February 2026 has 20 weekdays, the employed window has 10.
  const { ledger, accrual } = harness({
    seed: {
      employee: [
        {
          id: LEAVE_EMPLOYEE.standard,
          employeeNumber: 'EMP-0001',
          userId: USER.subject,
          gender: 'FEMALE',
          departmentId: null,
          branchId: null,
          employmentTypeId: null,
          hireDate: dateValue('2026-02-16'),
          terminationDate: null,
          isActive: true,
        },
      ],
    },
  })

  const result = await accrual.runMonthlyAccrual({ user: USER_CTX, actor: ACTOR, periodYear: 2026, periodMonth: 3 })
  assert.equal(result.entries.length, 1)
  // 1.75 × 10/20 = 0.875 → 0.88
  assert.equal(result.entries[0].days, 0.88)

  const balance = await ledger.balance(createFakeDb({ seed: leaveSeed() }), {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })
  assert.equal(balance.pendingDays, 0)
})

test('carry-forward moves the capped remainder into the next year and records both entries', async () => {
  const { db, ledger, accrual } = harness({ today: '2027-01-10', seed: { leavePolicy: [leavePolicyRow({ carryForwardLimitDays: 5 })] } })

  // Twelve days remain at the end of 2026: an opening entry is what the derivation reads.
  await accrual.recordOpeningBalance({ user: USER_CTX,
    actor: ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 12,
    note: 'migrated remainder',
  })

  const result = await accrual.runCarryForward({ user: USER_CTX, actor: ACTOR, fromYear: 2026 })

  assert.equal(result.created, 1)
  assert.equal(result.days, 5)

  const carried = await db.leaveAccrual.findMany({
    where: { employeeId: LEAVE_EMPLOYEE.standard, entryType: 'CARRY_FORWARD' },
  })
  assert.equal(carried.length, 1)
  assert.equal(Number(carried[0].days), 5)

  const next = await ledger.balance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2027,
  })
  assert.equal(next.carriedForwardDays, 5)
  assert.equal(next.availableDays, 5)
})

test('expiry removes carried days once their month has passed', async () => {
  const { db, ledger, accrual } = harness({ today: '2027-07-02' })

  await db.leaveBalance.create({
    data: {
      employeeId: LEAVE_EMPLOYEE.standard,
      leaveTypeId: LEAVE_TYPE.annual,
      periodYear: 2027,
      entitledDays: 0,
      accruedDays: 0,
      carriedForwardDays: 4,
      usedDays: 0,
      pendingDays: 0,
      adjustedDays: 0,
    },
  })

  await db.leaveAccrual.create({
    data: {
      employeeId: LEAVE_EMPLOYEE.standard,
      leaveTypeId: LEAVE_TYPE.annual,
      periodYear: 2027,
      periodMonth: 0,
      entryType: 'CARRY_FORWARD',
      sourceKey: 'CARRY-2026',
      days: 4,
    },
  })

  const result = await accrual.runExpiry({ user: USER_CTX, actor: ACTOR, today: '2027-07-02' })
  assert.equal(result.expired, 1)
  assert.equal(result.days, -4)

  const balance = await ledger.balance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2027,
  })
  assert.equal(balance.carriedForwardDays, 0)
})

test('an adjustment is signed, refuses a negative balance, and is idempotent per source key', async () => {
  const { db, ledger, accrual } = harness()

  const granted = await accrual.adjustBalance({ user: USER_CTX,
    actor: ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 2.5,
    reason: 'opening balance migration',
    operationKey: 'adj-migration-2026-0001',
  })

  assert.equal(granted.balance.adjustedDays, 2.5)
  assert.equal(granted.balance.availableDays, 2.5)
  assert.equal(typeof granted.entryId, 'string')

  // LD-09: a correction larger than the balance is refused, not clamped to zero.
  await assert.rejects(
    () =>
      accrual.adjustBalance({ user: USER_CTX,
        actor: ACTOR,
        employeeId: LEAVE_EMPLOYEE.standard,
        leaveTypeId: LEAVE_TYPE.annual,
        periodYear: 2026,
        days: -10,
        reason: 'correcting an over-grant',
        operationKey: 'adj-over-grant-2026-0001',
      }),
    (error) => error.code === 'VALIDATION_ERROR',
  )

  await assert.rejects(
    () =>
      accrual.adjustBalance({ user: USER_CTX,
        actor: ACTOR,
        employeeId: LEAVE_EMPLOYEE.standard,
        leaveTypeId: LEAVE_TYPE.annual,
        periodYear: 2026,
        days: 0,
        reason: 'no-op adjustment',
        operationKey: 'adj-noop-2026-0001',
      }),
    (error) => error.code === 'VALIDATION_ERROR',
  )

  const balance = await ledger.balance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })
  assert.equal(balance.adjustedDays, 2.5)
})

test('an opening balance can be recorded once per year', async () => {
  const { accrual } = harness()

  const first = await accrual.recordOpeningBalance({ user: USER_CTX,
    actor: ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 12,
    note: 'migrated from the legacy sheet',
  })

  assert.equal(first.created, true)
  assert.equal(first.balance.availableDays, 12)

  // Re-importing the same figure is a no-op, not a second grant (LD-05).
  const again = await accrual.recordOpeningBalance({ user: USER_CTX,
    actor: ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 12,
    note: 'migrated from the legacy sheet',
  })
  assert.equal(again.created, false)
  assert.equal(again.balance.availableDays, 12)

  // A different figure for the same year is refused: it would silently rewrite history.
  await assert.rejects(
    () =>
      accrual.recordOpeningBalance({ user: USER_CTX,
        actor: ACTOR,
        employeeId: LEAVE_EMPLOYEE.standard,
        leaveTypeId: LEAVE_TYPE.annual,
        periodYear: 2026,
        days: 15,
        note: 'second import',
      }),
    (error) => error.code === 'CONFLICT',
  )
})

test('reconcile finds a balance row that no longer matches its ledger', async () => {
  const { db, ledger, accrual } = harness()

  await accrual.adjustBalance({ user: USER_CTX,
    actor: ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 3,
    reason: 'manual correction agreed with HR',
    operationKey: 'adj-reconcile-seed-2026-01',
  })

  const clean = await accrual.reconcile({ user: USER_CTX,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })
  assert.equal(clean.checked, 1)
  assert.equal(clean.inconsistent, 0)

  const stored = await ledger.balance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })

  await db.leaveBalance.update({ where: { id: stored.id }, data: { adjustedDays: 99 } })

  const drifted = await accrual.reconcile({ user: USER_CTX,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })
  assert.equal(drifted.checked, 1)
  assert.equal(drifted.inconsistent, 1)
  assert.equal(drifted.rows[0].differences.adjustedDays.stored, 99)
})

test('reconcile derives a balance whose cache row was never written, and names what is wrong', async () => {
  const { db, ledger, accrual } = harness()

  await accrual.adjustBalance({ user: USER_CTX,
    actor: ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 3,
    reason: 'manual correction agreed with HR',
    operationKey: 'adj-missing-cache-2026-01',
  })

  const stored = await ledger.balance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })

  // A cache row that vanished while the ledger still holds the days. The key is implied by an
  // adjustment, so it must be reported — and, because it was never materialised, the report must say
  // what the derivation says would have been true of it rather than asserting nothing.
  await db.leaveBalance.delete({ where: { id: stored.id } })

  const report = await accrual.reconcile({ user: USER_CTX,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })

  assert.equal(report.storedBalances, 0)
  assert.equal(report.missingCacheRows, 1)

  const row = report.rows[0]

  assert.equal(row.storedAvailableDays, null)
  assert.equal(row.discrepancyTypes.includes('MISSING_CACHE_ROW'), true)
  assert.equal(typeof row.derivedAvailableDays, 'number', 'the derivation fills in what is missing')
  assert.equal(row.derivedAvailableDays, 3)
})

test('reconcile reports reserved days against a balance that has no cache row', async () => {
  const { db, ledger, accrual } = harness()

  await accrual.adjustBalance({ user: USER_CTX,
    actor: ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 5,
    reason: 'manual correction agreed with HR',
    operationKey: 'adj-pending-no-cache-2026-01',
  })

  const stored = await ledger.balance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })

  // A submitted request reserves a day; the cache row is then lost. Both the reservation and the
  // absence are visible, so the report names the key twice over rather than once.
  await db.leaveApplication.create({
    data: {
      employeeId: LEAVE_EMPLOYEE.standard,
      leaveTypeId: LEAVE_TYPE.annual,
      status: 'PENDING_APPROVAL',
      approvalRequestId: '7f4d9a52-1c60-4f4a-9a1b-2ed6d5a1c111',
      startDate: dateValue('2026-03-02'),
      endDate: dateValue('2026-03-02'),
      totalDays: 1,
      reason: 'reconciliation fixture',
      submittedAt: new Date('2026-03-01T09:00:00.000Z'),
    },
    select: { id: true },
  })

  await db.leaveBalance.delete({ where: { id: stored.id } })

  const report = await accrual.reconcile({ user: USER_CTX,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })

  const row = report.rows.find((entry) => entry.discrepancyTypes.includes('MISSING_CACHE_ROW'))

  assert.ok(row)
  assert.equal(row.discrepancyTypes.includes('PENDING_WITHOUT_DAYS'), true, 'the reservation is named')
  assert.equal(report.totals.byType.MISSING_CACHE_ROW, 1)
  assert.equal(report.totals.reported, report.inconsistent)
})

test('reconcile is still clean when nothing is missing', async () => {
  const { accrual } = harness()

  await accrual.adjustBalance({ user: USER_CTX,
    actor: ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 3,
    reason: 'manual correction agreed with HR',
    operationKey: 'adj-clean-2026-01',
  })

  const report = await accrual.reconcile({ user: USER_CTX,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })

  assert.equal(report.checked, 1)
  assert.equal(report.inconsistent, 0)
  assert.equal(report.totals.reported, 0)
  assert.equal(report.totals.byType.MISSING_CACHE_ROW, 0)
})

test('a type whose policy does not accrue is skipped by the run, not credited', async () => {
  const { db, accrual } = harness({
    seed: {
      leaveType: [
        leaveTypeRow(),
        leaveTypeRow({ id: LEAVE_TYPE.unpaid, code: 'UNPAID', name: 'Unpaid leave', isPaid: false }),
      ],
      leavePolicy: [
        leavePolicyRow(),
        // LD-09/§2: unpaid leave carries no entitlement and no monthly accrual.
        leavePolicyRow({
          id: LEAVE_POLICY.unpaid,
          code: 'UNPAID-DEFAULT',
          leaveTypeId: LEAVE_TYPE.unpaid,
          annualEntitlementDays: 0,
          accrualFrequency: 'NONE',
          accrualAmount: 0,
        }),
      ],
    },
  })

  const result = await accrual.runMonthlyAccrual({ user: USER_CTX, actor: ACTOR, periodYear: 2026, periodMonth: 3 })

  assert.equal(result.entries.length, 1)
  assert.equal(result.entries[0].leaveTypeId, LEAVE_TYPE.annual)

  const unpaidEntries = await db.leaveAccrual.findMany({ where: { leaveTypeId: LEAVE_TYPE.unpaid } })
  assert.deepEqual(unpaidEntries, [])
})
