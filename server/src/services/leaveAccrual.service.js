import { randomUUID } from 'node:crypto'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { env } from '../config/env.js'
import { businessToday, isoDateOf } from '../utils/businessDate.js'
import { roundDays } from '../leave/leaveDays.js'
import {
  accrualPeriodFor,
  carryForwardDays,
  carryForwardExpiryDate,
  employedWindowInMonth,
  inclusiveDays,
  monthHasEnded,
  monthlyAccrualDays,
  prorationFraction,
} from '../leave/entitlement.js'
import { resolvePolicyForEmployee } from '../leave/policyResolution.js'
import { workingDatesInMonth } from '../leave/leaveCalendar.js'
import { BALANCE_SELECT, leaveLedgerService, LEDGER_ENTRY, entryFingerprint } from './leaveLedger.service.js'
import { createAuditService } from './audit.service.js'
import { createLeaveAudit } from './leaveAudit.js'
import { authorizationService } from './authorization.service.js'
import { assertScopeIncludes, resolveLeaveScope } from './leaveScope.js'

/**
 * Accrual runs and balance administration (LM-5, corrected by LM-R1 §3.1/§3.4 and LM-R2 §4).
 *
 * Everything here is idempotent and returns a report instead of a bare count: an operator has to be
 * able to see what a run skipped and why, and a re-run of the same period must create no second
 * entry. The ledger's unique tuple is what guarantees that; this module never deletes an entry.
 *
 * Three properties are structural rather than conventional:
 *
 * - **Atomicity per operation.** A ledger append, its cache recompute and its audit row live in one
 *   `$transaction`. The ledger is append-only, so an entry committed without its audit cannot be
 *   withdrawn afterwards — the only safe ordering is to commit them together.
 * - **Caller-chosen idempotency keys.** A manual adjustment carries an `operationKey` from the
 *   client; the ledger key is derived from it, so a retried request is a replay, not a second grant.
 *   A replay with a different payload is a conflict, never a silent second entry.
 * - **Batch independence.** Accrual, carry-forward and expiry process each employee in its own
 *   transaction and report per-employee failures. One employee's corrupt balance does not roll back
 *   the colleagues who were processed, and the report never claims a clean run when some failed.
 */

const EMPLOYEE_SELECT = Object.freeze({
  id: true,
  employeeNumber: true,
  gender: true,
  branchId: true,
  departmentId: true,
  employmentTypeId: true,
  establishmentType: true,
  hireDate: true,
  confirmationDate: true,
  terminationDate: true,
  isActive: true,
  employmentType: { select: { isContractor: true } },
})

const POLICY_SELECT = Object.freeze({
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
})

const DEFAULT_PERIOD = Object.freeze({ start: 1, end: 12 })

function isoOf(value) {
  return value instanceof Date ? isoDateOf(value) : String(value).slice(0, 10)
}

/**
 * A failure a batch reports must be actionable: `ValidationError` carries its reasons in `details`,
 * and a report that said only "Validation failed" would leave an operator with nothing to fix.
 */
function failureOf(error) {
  const details = Array.isArray(error?.details)
    ? error.details.map((detail) => (typeof detail === 'string' ? detail : detail?.message)).filter(Boolean)
    : []

  return {
    code: error?.code ?? error?.name ?? 'ERROR',
    message: details.length > 0 ? details.join('; ') : (error?.message ?? String(error)),
  }
}

export function createLeaveAccrualService({
  getDb = getPrismaClient,
  ledger = leaveLedgerService,
  auditService = createAuditService(),
  authorization = authorizationService,
  now = () => new Date(),
  today = () => businessToday(now()),
  fallbackWeeklyOffDays = env.leave.fallbackWeeklyOffDays,
} = {}) {
  const audit = createLeaveAudit(auditService)

  async function loadPoliciesForType(db, leaveTypeId) {
    return db.leavePolicy.findMany({ where: { leaveTypeId }, select: POLICY_SELECT })
  }

  /** The employee's policy assignments: the most specific source, and the one accrual must honour. */
  async function loadOverrides(db, employeeId) {
    return db.employeeLeavePolicy.findMany({
      where: { employeeId },
      select: { leavePolicyId: true, effectiveFrom: true, effectiveTo: true },
    })
  }

  async function policyForDate(db, { leaveTypeId, employee, isoDate, overrides = null }) {
    const policies = await loadPoliciesForType(db, leaveTypeId)
    const assignments = overrides ?? (await loadOverrides(db, employee.id))

    const byId = new Map(policies.map((policy) => [policy.id, policy]))
    const assigned = assignments
      .map((assignment) => ({
        effectiveFrom: assignment.effectiveFrom,
        effectiveTo: assignment.effectiveTo,
        leavePolicy: byId.get(assignment.leavePolicyId) ?? null,
      }))
      .filter((row) => row.leavePolicy !== null)

    // An accrual that read only the scope-matched rows credited nothing to an employee assigned a
    // policy through `/leave/overrides` — the route the product documents for exactly that case.
    return resolvePolicyForEmployee({ policies, overrides: assigned, employee, isoDate, leaveTypeId }).policy
  }

  /** Scope for a single-employee administrative operation. */
  async function scopeFor(user, permission) {
    if (user === null || user === undefined || typeof user.userId !== 'string') {
      throw new ForbiddenError()
    }

    return resolveLeaveScope(authorization, { db: getDb(), userId: user.userId, permission })
  }

  /** Scope for a batch run: the actor may only process employees inside their own scope. */
  async function scopedEmployees(db, user, permission, where = {}) {
    const scope = await scopeFor(user, permission)
    const rows = await db.employee.findMany({ where, select: EMPLOYEE_SELECT })

    return scope.global === true ? rows : rows.filter((row) => scope.ids.has(row.id))
  }

  async function transact(fn) {
    return getDb().$transaction((tx) => fn(tx))
  }

  async function writeAudit(tx, actor, action, entity, summary, metadata = {}, reason = null) {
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
      { db: tx },
    )
  }

  async function loadEmployee(db, employeeId) {
    const employee = await db.employee.findFirst({ where: { id: employeeId }, select: EMPLOYEE_SELECT })
    if (employee === null || employee === undefined) throw new NotFoundError('Employee not found')

    return employee
  }

  async function loadType(db, leaveTypeId) {
    const leaveType = await db.leaveType.findFirst({
      where: { id: leaveTypeId },
      select: { id: true, code: true, name: true },
    })
    if (leaveType === null || leaveType === undefined) throw new NotFoundError('Leave type not found')

    return leaveType
  }

  /**
   * Replay protection for a client-supplied operation key.
   *
   * The same key with the same payload returns the existing entry; a different payload is a
   * conflict. Comparing the fingerprint rather than only the key is what stops a client from
   * "correcting" a request by reusing the key and quietly changing the amount.
   */
  function assertReplayMatches(existing, expected) {
    if (existing === null || existing === undefined) return false

    if (entryFingerprint(existing) === entryFingerprint(expected)) return true

    throw new ConflictError('This operation key was already used with a different payload', {
      sourceKey: existing.sourceKey,
      existingDays: Number(existing.days),
    })
  }

  /**
   * Monthly accrual in arrears (LD-02).
   *
   * For each active employment that overlaps the period and lies inside the caller's scope, each
   * leave type whose policy accrues monthly receives `accrualAmount × employed fraction`. A `dryRun`
   * returns the same numbers without writing.
   */
  async function runMonthlyAccrual({ actor, user, periodYear, periodMonth = null, dryRun = false }) {
    const current = today()
    const runMonth = {
      year: Number(periodYear),
      month: periodMonth === null ? Number(current.slice(5, 7)) : Number(periodMonth),
    }
    const period = accrualPeriodFor(runMonth)
    const periodLabel = `${period.year}-${String(period.month).padStart(2, '0')}`

    if (!monthHasEnded(period, current)) {
      throw new ValidationError('Validation failed', [
        {
          field: 'month',
          message: `accrual for ${periodLabel} is in arrears and cannot run before the month ends`,
        },
      ])
    }

    const db = getDb()
    const employees = await scopedEmployees(db, user, 'leave_accrual.execute', { isActive: true })
    const types = await db.leaveType.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true },
    })

    const batchId = randomUUID()
    const report = {
      batchId,
      period,
      dryRun,
      atomicity: 'PER_EMPLOYEE',
      processed: 0,
      created: 0,
      skipped: 0,
      failed: 0,
      days: 0,
      entries: [],
      reasons: [],
      failures: [],
    }

    for (const employee of employees) {
      const window = employedWindowInMonth({
        year: period.year,
        month: period.month,
        hireDate: isoOf(employee.hireDate),
        terminationDate: employee.terminationDate === null ? null : isoOf(employee.terminationDate),
      })

      if (window === null) {
        report.skipped += 1
        report.reasons.push({ employeeId: employee.id, reason: 'NOT_EMPLOYED_IN_PERIOD' })
        continue
      }

      report.processed += 1

      try {
        if (dryRun) {
          const planned = await planAccrualForEmployee({ db, employee, types, period, window, fallbackWeeklyOffDays })
          report.entries.push(...planned.entries.map((entry) => ({ ...entry, dryRun: true, created: false })))
          report.days = roundDays(report.days + planned.days)
          report.reasons.push(...planned.reasons)
          continue
        }

        const applied = await transact(async (tx) => {
          // Serialise this employee's ledger writes. Without the lock, two runs that overlap both
          // read "no entry for this period" and both insert; the unique key then rejects the loser,
          // which aborts its transaction and loses the rest of its work. With it, the second run
          // waits and then finds the committed entry, so the race ends as a replay, not a failure.
          await lockEmployeeRow(tx, employee.id)

          const planned = await planAccrualForEmployee({ db: tx, employee, types, period, window, fallbackWeeklyOffDays })
          const written = []

          for (const entry of planned.entries) {
            const result = await ledger.append(tx, entry)

            if (result.created) {
              await ledger.recompute(tx, {
                employeeId: employee.id,
                leaveTypeId: entry.leaveTypeId,
                periodYear: period.year,
              })

              written.push({ ...entry, id: result.entry.id })
            }
          }

          if (written.length > 0) {
            const daysWritten = roundDays(written.reduce((total, entry) => total + Number(entry.days), 0))
            const entryIds = written.map((entry) => entry.id)

            await writeAudit(
              tx,
              actor,
              'leave_accrual.run',
              { type: 'leave_accrual', id: entryIds[0] },
              `Monthly accrual for ${periodLabel} — employee ${employee.employeeNumber}`,
              {
                batchId,
                employeeId: employee.id,
                period,
                entryIds,
                created: written.length,
                days: daysWritten,
              },
            )

            // The days are the system's, not the operator's: the run above records who asked for the
            // batch, and this row records that no human signed the ledger effect. `actorUserId: null`
            // is the only way `actorType` can be `SYSTEM` in the shared audit log, and the requester is
            // kept in the metadata so the two rows remain connected.
            await writeAudit(
              tx,
              null,
              'leave_accrual.credits',
              { type: 'leave_accrual', id: entryIds[0] },
              `System credited ${daysWritten} day(s) to employee ${employee.employeeNumber} for ${periodLabel}`,
              {
                batchId,
                employeeId: employee.id,
                period,
                entryIds,
                created: written.length,
                days: daysWritten,
                requestedByUserId: actor?.userId ?? null,
              },
            )
          }

          return { written, reasons: planned.reasons, days: planned.days }
        })

        report.entries.push(...applied.written)
        report.created += applied.written.length
        report.days = roundDays(report.days + applied.days)
        report.reasons.push(...applied.reasons)
      } catch (error) {
        report.failed += 1
        report.failures.push({ employeeId: employee.id, employeeNumber: employee.employeeNumber, ...failureOf(error) })
      }
    }

    return report
  }

  /**
   * Compute the entries one employee earns in a period, without writing anything.
   *
   * Shared by the dry run and the write path so the preview can never disagree with the run. The cap
   * check uses the derived availability for the period year, so an accrual that would breach
   * `maxBalanceDays` is reported as a failure for that employee rather than being written.
   */
  async function planAccrualForEmployee({ db, employee, types, period, window, fallbackWeeklyOffDays: fallback }) {
    const entries = []
    const reasons = []
    let days = 0

    const periodIso = `${period.year}-${String(period.month).padStart(2, '0')}-01`
    const overrides = await loadOverrides(db, employee.id)

    for (const type of types) {
      const policy = await policyForDate(db, { leaveTypeId: type.id, employee, isoDate: periodIso, overrides })

      if (policy === null || policy.accrualFrequency === 'NONE' || Number(policy.accrualAmount) <= 0) continue

      const calendarDaysInMonth = new Date(Date.UTC(period.year, period.month, 0)).getUTCDate()
      const employedDays = inclusiveDays(window.start, window.end)

      let fraction = prorationFraction({
        unit: policy.entitlementUnit,
        employedDays,
        calendarDays: calendarDaysInMonth,
      })

      if (policy.entitlementUnit === 'WORKING_DAY' && employedDays < calendarDaysInMonth) {
        const workingDates = await workingDatesInMonth(db, {
          employee,
          year: period.year,
          month: period.month,
          fallbackWeeklyOffDays: fallback,
        })
        const employedWorking = workingDates.filter((date) => date >= window.start && date <= window.end).length

        fraction = prorationFraction({
          unit: 'WORKING_DAY',
          employedDays,
          calendarDays: calendarDaysInMonth,
          employedWorkingDays: employedWorking,
          workingDaysInMonth: workingDates.length,
        })
      }

      const accrued = monthlyAccrualDays({ policy, fraction })

      if (accrued === 0) {
        reasons.push({ employeeId: employee.id, leaveTypeId: type.id, reason: 'ZERO_DAYS' })
        continue
      }

      const { availableDays } = await ledger.deriveCounters(db, {
        employeeId: employee.id,
        leaveTypeId: type.id,
        periodYear: period.year,
        tolerateNegative: true,
      })

      ledger.assertWithinCap({
        policy,
        availableDays,
        addedDays: accrued,
        field: 'accrualAmount',
      })

      entries.push({
        employeeId: employee.id,
        leaveTypeId: type.id,
        periodYear: period.year,
        periodMonth: period.month,
        entryType: LEDGER_ENTRY.ACCRUAL,
        sourceKey: `${period.year}-${String(period.month).padStart(2, '0')}`,
        days: accrued,
        note: `Monthly accrual for ${period.year}-${String(period.month).padStart(2, '0')}`,
        actorUserId: null,
      })

      days = roundDays(days + accrued)
    }

    return { entries, reasons, days }
  }

  /** Opening balance import (LD-05). One entry per employee, type and year. */
  async function recordOpeningBalance({
    actor,
    user,
    employeeId,
    leaveTypeId,
    periodYear,
    days,
    note = null,
    operationKey = null,
  }) {
    const amount = roundDays(Number(days))
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new ValidationError('Validation failed', [{ field: 'days', message: 'opening balance must be greater than zero' }])
    }

    const scope = await scopeFor(user, 'leave_balance.update')
    assertScopeIncludes(scope, employeeId)

    const db = getDb()
    const sourceKey = `OPENING-${periodYear}`
    const expected = {
      employeeId,
      leaveTypeId,
      periodYear: Number(periodYear),
      entryType: LEDGER_ENTRY.OPENING,
      sourceKey,
      days: amount,
      note: note ?? 'Opening balance import',
    }

    return transact(async (tx) => {
      const employee = await loadEmployee(tx, employeeId)
      await loadType(tx, leaveTypeId)
      await lockEmployeeRow(tx, employeeId)

      const existing = await tx.leaveAccrual.findFirst({
        where: {
          employeeId,
          leaveTypeId,
          periodYear: Number(periodYear),
          periodMonth: 0,
          entryType: LEDGER_ENTRY.OPENING,
          sourceKey,
        },
        select: { id: true, days: true, note: true, sourceKey: true, employeeId: true, leaveTypeId: true, periodYear: true },
      })

      if (assertReplayMatches(existing, expected)) {
        const balance = await ledger.recompute(tx, { employeeId, leaveTypeId, periodYear: Number(periodYear) })

        return { balance: { ...balance.balance, availableDays: balance.availableDays }, created: false, replayed: true }
      }

      const { availableDays } = await ledger.deriveCounters(tx, {
        employeeId,
        leaveTypeId,
        periodYear: Number(periodYear),
        tolerateNegative: true,
      })
      const policy = await policyForDate(tx, {
        leaveTypeId,
        employee,
        isoDate: `${periodYear}-12-31`,
      })

      ledger.assertWithinCap({ policy, availableDays, addedDays: amount })

      const applied = await ledger.append(tx, { ...expected, actorUserId: actor?.userId ?? null })
      const recomputed = await ledger.recompute(tx, {
        employeeId,
        leaveTypeId,
        periodYear: Number(periodYear),
      })

      await writeAudit(
        tx,
        actor,
        'leave_balance.opening',
        { type: 'leave_balance', id: recomputed.balance.id },
        `Opening balance of ${amount} day(s) for ${periodYear}`,
        {
          employeeId,
          leaveTypeId,
          periodYear: Number(periodYear),
          days: amount,
          entryId: applied.entry.id,
          before: { availableDays },
          after: { availableDays: recomputed.availableDays },
        },
        note ?? 'Opening balance import',
      )

      return {
        balance: { ...recomputed.balance, availableDays: recomputed.availableDays },
        created: applied.created,
      }
    })
  }

  /**
   * Manual adjustment. `days` is signed; the result may never be negative (LD-09), so a downward
   * correction larger than the available balance is refused rather than clamped.
   *
   * `operationKey` is required and supplied by the caller, so a retried request is the same
   * operation. The key is the ledger `sourceKey`, which makes the database the final arbiter: two
   * concurrent submissions of the same key cannot both create an entry.
   */
  async function adjustBalance({
    actor,
    user,
    employeeId,
    leaveTypeId,
    periodYear,
    days,
    reason,
    operationKey,
  }) {
    const amount = roundDays(Number(days))

    if (!Number.isFinite(amount) || amount === 0) {
      throw new ValidationError('Validation failed', [{ field: 'days', message: 'adjustment must be a non-zero number of days' }])
    }

    if (typeof reason !== 'string' || reason.trim() === '') {
      throw new ValidationError('Validation failed', [{ field: 'reason', message: 'a reason is required for an adjustment' }])
    }

    if (typeof operationKey !== 'string' || operationKey.trim() === '') {
      throw new ValidationError('Validation failed', [
        { field: 'operationKey', message: 'an operationKey is required so a retry cannot grant days twice' },
      ])
    }

    const scope = await scopeFor(user, 'leave_balance.update')
    assertScopeIncludes(scope, employeeId)

    const db = getDb()
    const sourceKey = `ADJ-${operationKey}`
    const expected = {
      employeeId,
      leaveTypeId,
      periodYear: Number(periodYear),
      entryType: LEDGER_ENTRY.ADJUSTMENT,
      sourceKey,
      days: amount,
      note: reason,
    }

    return transact(async (tx) => {
      const employee = await loadEmployee(tx, employeeId)
      await loadType(tx, leaveTypeId)
      await lockEmployeeRow(tx, employeeId)

      const existing = await tx.leaveAccrual.findFirst({
        where: {
          employeeId,
          leaveTypeId,
          periodYear: Number(periodYear),
          periodMonth: 0,
          entryType: LEDGER_ENTRY.ADJUSTMENT,
          sourceKey,
        },
        select: { id: true, days: true, note: true, sourceKey: true, employeeId: true, leaveTypeId: true, periodYear: true },
      })

      if (assertReplayMatches(existing, expected)) {
        const balance = await ledger.recompute(tx, { employeeId, leaveTypeId, periodYear: Number(periodYear) })

        return {
          balance: { ...balance.balance, availableDays: balance.availableDays },
          entryId: existing.id,
          replayed: true,
        }
      }

      const before = await ledger.deriveCounters(tx, {
        employeeId,
        leaveTypeId,
        periodYear: Number(periodYear),
      })

      if (before.availableDays + amount < 0) {
        throw new ValidationError('Validation failed', [
          {
            field: 'days',
            message: `adjustment would produce a negative balance (${before.availableDays} available); this policy does not allow one`,
          },
        ])
      }

      const policy = await policyForDate(tx, {
        leaveTypeId,
        employee,
        isoDate: `${periodYear}-12-31`,
      })

      ledger.assertWithinCap({ policy, availableDays: before.availableDays, addedDays: amount })

      const applied = await ledger.append(tx, { ...expected, actorUserId: actor?.userId ?? null })
      const recomputed = await ledger.recompute(tx, {
        employeeId,
        leaveTypeId,
        periodYear: Number(periodYear),
      })

      await writeAudit(
        tx,
        actor,
        'leave_balance.adjust',
        { type: 'leave_balance', id: recomputed.balance.id },
        `Adjustment of ${amount} day(s) for ${periodYear}`,
        {
          employeeId,
          leaveTypeId,
          periodYear: Number(periodYear),
          operationKey,
          entryId: applied.entry.id,
          before: { availableDays: before.availableDays },
          after: { availableDays: recomputed.availableDays },
        },
        reason,
      )

      return {
        balance: { ...recomputed.balance, availableDays: recomputed.availableDays },
        entryId: applied.entry.id,
      }
    })
  }

  /**
   * Year-end carry-forward.
   *
   * The remaining days of `fromYear` become a `CARRY_FORWARD` entry in `fromYear + 1`, capped by the
   * policy in force at the end of the closing year and by the receiving year's `maxBalanceDays`.
   * Nothing is carried when the policy has no carry-forward limit, which keeps "use it or lose it".
   */
  async function runCarryForward({ actor, user, fromYear, dryRun = false }) {
    const db = getDb()
    const scope = await scopeFor(user, 'leave_accrual.execute')
    const balances = await db.leaveBalance.findMany({
      where: { periodYear: Number(fromYear) },
      select: { employeeId: true, leaveTypeId: true, periodYear: true },
    })

    const batchId = randomUUID()
    const report = {
      batchId,
      fromYear: Number(fromYear),
      toYear: Number(fromYear) + 1,
      dryRun,
      atomicity: 'PER_EMPLOYEE',
      considered: 0,
      created: 0,
      days: 0,
      skipped: 0,
      failed: 0,
      reasons: [],
      failures: [],
    }

    const employeeCache = new Map()

    for (const row of balances) {
      if (scope.global !== true && !scope.ids.has(row.employeeId)) continue

      report.considered += 1

      let employee = employeeCache.get(row.employeeId)
      if (employee === undefined) {
        employee = await db.employee.findFirst({ where: { id: row.employeeId }, select: EMPLOYEE_SELECT })
        employeeCache.set(row.employeeId, employee)
      }

      if (employee === null || employee === undefined) {
        report.skipped += 1
        report.reasons.push({ employeeId: row.employeeId, reason: 'EMPLOYEE_NOT_FOUND' })
        continue
      }

      try {
        const outcome = await carryForwardForBalance({
          db,
          row,
          employee,
          actor,
          fromYear: Number(fromYear),
          dryRun,
          batchId,
        })

        if (outcome.created) {
          report.created += 1
          report.days = roundDays(report.days + outcome.days)
        } else {
          report.skipped += 1
          report.reasons.push({
            employeeId: row.employeeId,
            leaveTypeId: row.leaveTypeId,
            reason: outcome.reason,
          })
        }
      } catch (error) {
        report.failed += 1
        report.failures.push({
          employeeId: row.employeeId,
          leaveTypeId: row.leaveTypeId,
          ...failureOf(error),
        })
      }
    }

    return report
  }

  async function carryForwardForBalance({ db, row, employee, actor, fromYear, dryRun, batchId }) {
    const periodEnd = `${fromYear}-12-31`
    const policy = await policyForDate(db, { leaveTypeId: row.leaveTypeId, employee, isoDate: periodEnd })

    if (policy === null) return { created: false, reason: 'NO_POLICY', days: 0 }

    const derived = await ledger.deriveCounters(db, {
      employeeId: row.employeeId,
      leaveTypeId: row.leaveTypeId,
      periodYear: fromYear,
      tolerateNegative: true,
    })

    const days = carryForwardDays({ remainingDays: derived.availableDays, policy })

    if (days <= 0) return { created: false, reason: 'NOTHING_TO_CARRY', days: 0 }

    const receiving = await ledger.deriveCounters(db, {
      employeeId: row.employeeId,
      leaveTypeId: row.leaveTypeId,
      periodYear: fromYear + 1,
      tolerateNegative: true,
    })

    ledger.assertWithinCap({ policy, availableDays: receiving.availableDays, addedDays: days, field: 'carryForwardLimitDays' })

    if (dryRun) return { created: true, days }

    const result = await transact(async (tx) => {
      await lockEmployeeRow(tx, row.employeeId)

      const applied = await ledger.append(tx, {
        employeeId: row.employeeId,
        leaveTypeId: row.leaveTypeId,
        periodYear: fromYear + 1,
        periodMonth: 0,
        entryType: LEDGER_ENTRY.CARRY_FORWARD,
        sourceKey: `CARRY-${fromYear}`,
        days,
        note: `Carry-forward from ${fromYear}`,
        actorUserId: actor?.userId ?? null,
      })

      if (!applied.created) return { created: false, reason: 'ALREADY_CARRIED', days: 0 }

      await ledger.recompute(tx, {
        employeeId: row.employeeId,
        leaveTypeId: row.leaveTypeId,
        periodYear: fromYear + 1,
      })

      await writeAudit(
        tx,
        actor,
        'leave_accrual.carry_forward',
        { type: 'leave_accrual', id: applied.entry.id },
        `Carry-forward of ${days} day(s) from ${fromYear} to ${fromYear + 1}`,
        {
          batchId,
          employeeId: row.employeeId,
          leaveTypeId: row.leaveTypeId,
          fromYear,
          entryId: applied.entry.id,
          before: { availableDays: derived.availableDays },
          after: { availableDays: roundDays(receiving.availableDays + days) },
        },
      )

      return { created: true, days }
    })

    return result
  }

  /**
   * Carry-forward expiry (LD-04, corrected by LM-R2 §4.3).
   *
   * The amount that expires is derived from the ledger — the sum of `CARRY_FORWARD` and `EXPIRY`
   * entries in the receiving year — never from the cache, so a stale cache cannot produce an expiry
   * entry that can never be undone. The entry is keyed `EXPIRY-<sourceYear>`, which makes a second
   * run in the same year a no-op.
   */
  async function runExpiry({ actor, user, today: runDate = today(), dryRun = false }) {
    const db = getDb()
    const scope = await scopeFor(user, 'leave_accrual.execute')
    const balances = await db.leaveBalance.findMany({
      where: { periodYear: { gte: 2000 } },
      select: { employeeId: true, leaveTypeId: true, periodYear: true },
    })

    const batchId = randomUUID()
    const report = {
      batchId,
      runDate,
      dryRun,
      atomicity: 'PER_EMPLOYEE',
      considered: 0,
      expired: 0,
      days: 0,
      skipped: 0,
      failed: 0,
      reasons: [],
      failures: [],
    }

    for (const row of balances) {
      if (scope.global !== true && !scope.ids.has(row.employeeId)) continue

      report.considered += 1

      const employee = await db.employee.findFirst({ where: { id: row.employeeId }, select: EMPLOYEE_SELECT })
      if (employee === null || employee === undefined) {
        report.skipped += 1
        report.reasons.push({ employeeId: row.employeeId, reason: 'EMPLOYEE_NOT_FOUND' })
        continue
      }

      try {
        const policy = await policyForDate(db, {
          leaveTypeId: row.leaveTypeId,
          employee,
          isoDate: `${row.periodYear}-12-31`,
        })

        if (policy === null) {
          report.skipped += 1
          report.reasons.push({ employeeId: row.employeeId, leaveTypeId: row.leaveTypeId, reason: 'NO_POLICY' })
          continue
        }

        const expiry = carryForwardExpiryDate({ periodYear: row.periodYear - 1, policy })

        if (expiry === null || expiry > runDate) {
          report.skipped += 1
          report.reasons.push({ employeeId: row.employeeId, leaveTypeId: row.leaveTypeId, reason: 'NOT_YET_DUE' })
          continue
        }

        const remaining = await ledger.remainingCarriedForward(db, {
          employeeId: row.employeeId,
          leaveTypeId: row.leaveTypeId,
          periodYear: row.periodYear,
        })

        if (remaining <= 0) {
          report.skipped += 1
          report.reasons.push({ employeeId: row.employeeId, leaveTypeId: row.leaveTypeId, reason: 'NOTHING_CARRIED' })
          continue
        }

        if (dryRun) {
          report.expired += 1
          report.days = roundDays(report.days - remaining)
          continue
        }

        const applied = await transact(async (tx) => {
          await lockEmployeeRow(tx, row.employeeId)

          const result = await ledger.append(tx, {
            employeeId: row.employeeId,
            leaveTypeId: row.leaveTypeId,
            periodYear: row.periodYear,
            periodMonth: Number(expiry.slice(5, 7)),
            entryType: LEDGER_ENTRY.EXPIRY,
            sourceKey: `EXPIRY-${row.periodYear - 1}`,
            days: -remaining,
            note: `Carried days from ${row.periodYear - 1} expired on ${expiry}`,
            actorUserId: actor?.userId ?? null,
          })

          if (!result.created) return { created: false, days: 0 }

          await ledger.recompute(tx, {
            employeeId: row.employeeId,
            leaveTypeId: row.leaveTypeId,
            periodYear: row.periodYear,
          })

          await writeAudit(
            tx,
            actor,
            'leave_accrual.expiry',
            { type: 'leave_accrual', id: result.entry.id },
            `Expired ${remaining} carried day(s) for ${row.periodYear}`,
            {
              batchId,
              employeeId: row.employeeId,
              leaveTypeId: row.leaveTypeId,
              periodYear: row.periodYear,
              entryId: result.entry.id,
              expiredDays: remaining,
              expiryDate: expiry,
            },
          )

          return { created: true, days: -remaining }
        })

        if (applied.created) {
          report.expired += 1
          report.days = roundDays(report.days + applied.days)
        } else {
          report.skipped += 1
          report.reasons.push({ employeeId: row.employeeId, leaveTypeId: row.leaveTypeId, reason: 'ALREADY_EXPIRED' })
        }
      } catch (error) {
        report.failed += 1
        report.failures.push({ employeeId: row.employeeId, leaveTypeId: row.leaveTypeId, ...failureOf(error) })
      }
    }

    return report
  }

  /** Explicit authorised cache rebuild. Read-only operations never do this (LM-R1 §3.4). */
  async function rebuild({ actor, user, employeeId = null, leaveTypeId = null, periodYear = null, dryRun = false }) {
    const db = getDb()
    const scope = await scopeFor(user, 'leave_accrual.execute')

    if (employeeId !== null) assertScopeIncludes(scope, employeeId)

    const stored = await db.leaveBalance.findMany({
      where: {
        ...(employeeId === null ? {} : { employeeId }),
        ...(leaveTypeId === null ? {} : { leaveTypeId }),
        ...(periodYear === null ? {} : { periodYear: Number(periodYear) }),
      },
      select: { employeeId: true, leaveTypeId: true, periodYear: true },
    })

    const keys = stored
      .filter((row) => scope.global === true || scope.ids.has(row.employeeId))
      .map((row) => ({ employeeId: row.employeeId, leaveTypeId: row.leaveTypeId, periodYear: row.periodYear }))

    const report = { dryRun, atomicity: 'PER_BALANCE', considered: keys.length, rebuilt: 0, failed: 0, failures: [] }

    for (const key of keys) {
      if (dryRun) {
        report.rebuilt += 1
        continue
      }

      try {
        await transact(async (tx) => {
          const recomputed = await ledger.recompute(tx, key)

          await writeAudit(
            tx,
            actor,
            'leave_balance.rebuilt',
            { type: 'leave_balance', id: recomputed.balance.id },
            `Balance cache rebuilt for ${key.periodYear}`,
            {
              employeeId: key.employeeId,
              leaveTypeId: key.leaveTypeId,
              periodYear: key.periodYear,
              before: { availableDays: recomputed.availableDays },
            },
            'Explicit cache rebuild',
          )
        })

        report.rebuilt += 1
      } catch (error) {
        report.failed += 1
        report.failures.push({ ...key, ...failureOf(error) })
      }
    }

    return report
  }

  /**
   * Reconciliation (LM-R2 §5).
   *
   * Reports, never repairs. Three discrepancy classes:
   *
   * - `COUNTER_DRIFT`: a stored counter disagrees with the ledger and the applications;
   * - `NEGATIVE_AVAILABLE`: the derivation itself is negative, which a healthy balance can never be;
   * - `PENDING_WITHOUT_DAYS`: a request in a submitted or approved state is missing day rows that the
   *   ledger still reserves against, which is how occupancy disappears from the cache without a
   *   counter drifting.
   *
   * A missing cache row is not merely reported: it is derived and checked too (LM-R5-C). An earlier
   * version listed the key and asserted nothing about it, so a balance that had never been materialised
   * was indistinguishable from a balance that was fine. The row is now grouped by the same three
   * discrepancy classes, and a key with genuinely nothing to report does not appear.
   *
   * The stored rows are paged and the ledger/applications are read in bulk, so a reconciliation over
   * a large population does not perform one query per balance.
   */
  async function reconcile({ user, employeeId = null, leaveTypeId = null, periodYear = null, page = 1, pageSize = 100 } = {}) {
    const db = getDb()
    const scope = await scopeFor(user, 'leave_accrual.execute')

    if (employeeId !== null) assertScopeIncludes(scope, employeeId)

    const storedWhere = {
      ...(employeeId === null ? {} : { employeeId }),
      ...(leaveTypeId === null ? {} : { leaveTypeId }),
      ...(periodYear === null ? {} : { periodYear: Number(periodYear) }),
    }

    const size = Math.min(Math.max(Number(pageSize) || 100, 1), 500)
    const current = Math.max(Number(page) || 1, 1)

    const storedTotal = await db.leaveBalance.count({ where: storedWhere })
    const storedRows = await db.leaveBalance.findMany({
      where: storedWhere,
      orderBy: [{ employeeId: 'asc' }, { leaveTypeId: 'asc' }, { periodYear: 'asc' }],
      skip: (current - 1) * size,
      take: size,
      select: BALANCE_SELECT,
    })

    const visibleStored = storedRows.filter((row) => scope.global === true || scope.ids.has(row.employeeId))

    const implied = await impliedBalanceKeys(db, { employeeId, leaveTypeId, periodYear, scope })
    const storedKeys = new Set(visibleStored.map((row) => keyOf(row)))
    const missing = [...implied.entries()].filter(([key]) => !storedKeys.has(key))

    const derived = await ledger.deriveMany(db, {
      keys: [
        ...visibleStored.map((row) => ({
          employeeId: row.employeeId,
          leaveTypeId: row.leaveTypeId,
          periodYear: row.periodYear,
        })),
        ...missing.map(([, detail]) => ({
          employeeId: detail.employeeId,
          leaveTypeId: detail.leaveTypeId,
          periodYear: detail.periodYear,
        })),
      ],
    })

    const rows = visibleStored.map((row) => {
      const key = keyOf(row)
      const expected = derived.get(key)
      const differences = {}
      const counters = ['entitledDays', 'accruedDays', 'carriedForwardDays', 'usedDays', 'pendingDays', 'adjustedDays']

      for (const field of counters) {
        if (roundDays(Number(row[field])) !== roundDays(Number(expected.counters[field]))) {
          differences[field] = {
            stored: roundDays(Number(row[field])),
            derived: roundDays(Number(expected.counters[field])),
          }
        }
      }

      const storedAvailable = leaveLedgerService.availableDaysOf(row)
      const types = []

      if (Object.keys(differences).length > 0) types.push('COUNTER_DRIFT')
      if (expected.availableDays < 0) types.push('NEGATIVE_AVAILABLE')
      if (storedAvailable < 0) types.push('NEGATIVE_AVAILABLE')

      return {
        employeeId: row.employeeId,
        leaveTypeId: row.leaveTypeId,
        periodYear: row.periodYear,
        storedAvailableDays: storedAvailable,
        derivedAvailableDays: expected.availableDays,
        consistent: types.length === 0,
        discrepancyTypes: [...new Set(types)],
        differences,
      }
    })

    // A key with no cached row still has a derived state worth checking: the ledger may reserve days
    // against a balance nobody materialised. Only keys with something to report are listed, because a
    // reconciliation full of "consistent" rows that do not exist would drown the ones that matter.
    const missingRows = []

    for (const [key, detail] of missing) {
      const expected = derived.get(key)

      if (expected === undefined) {
        missingRows.push({
          employeeId: detail.employeeId,
          leaveTypeId: detail.leaveTypeId,
          periodYear: detail.periodYear,
          storedAvailableDays: null,
          derivedAvailableDays: null,
          consistent: false,
          discrepancyTypes: ['MISSING_CACHE_ROW'],
          differences: {},
        })
        continue
      }

      const types = ['MISSING_CACHE_ROW']
      if (expected.availableDays < 0) types.push('NEGATIVE_AVAILABLE')

      const occupied = roundDays(Number(expected.counters.pendingDays)) + roundDays(Number(expected.counters.usedDays))
      if (occupied > 0) types.push('PENDING_WITHOUT_DAYS')

      missingRows.push({
        employeeId: detail.employeeId,
        leaveTypeId: detail.leaveTypeId,
        periodYear: detail.periodYear,
        storedAvailableDays: null,
        derivedAvailableDays: expected.availableDays,
        consistent: false,
        discrepancyTypes: types,
        differences: {},
      })
    }

    const all = [...rows, ...missingRows]

    return {
      page: current,
      pageSize: size,
      storedBalances: storedTotal,
      missingCacheRows: missingRows.length,
      checked: all.length,
      inconsistent: all.filter((row) => !row.consistent).length,
      totals: {
        // Deliberately not a "healthy" verdict: the counts are reported so an operator can decide, and
        // nothing here repairs a row.
        reported: all.filter((row) => !row.consistent).length,
        byType: ['COUNTER_DRIFT', 'NEGATIVE_AVAILABLE', 'MISSING_CACHE_ROW', 'PENDING_WITHOUT_DAYS'].reduce(
          (totals, type) => ({
            ...totals,
            [type]: all.filter((row) => row.discrepancyTypes.includes(type)).length,
          }),
          {},
        ),
      },
      pagination: {
        page: current,
        pageSize: size,
        total: storedTotal,
        pageCount: storedTotal === 0 ? 0 : Math.ceil(storedTotal / size),
        hasNextPage: current * size < storedTotal,
        hasPreviousPage: current > 1,
      },
      rows: all,
    }
  }

  /**
   * Balance keys implied by the ledger or by an application, so a missing cache row is discoverable.
   *
   * Ledger entries carry their own key. Applications carry a range, so each year they touch is a key:
   * an application is exactly the case where a balance ought to exist.
   */
  async function impliedBalanceKeys(db, { employeeId, leaveTypeId, periodYear, scope }) {
    const keys = new Map()

    const entries = await db.leaveAccrual.findMany({
      where: {
        ...(employeeId === null ? {} : { employeeId }),
        ...(leaveTypeId === null ? {} : { leaveTypeId }),
        ...(periodYear === null ? {} : { periodYear: Number(periodYear) }),
      },
      select: { employeeId: true, leaveTypeId: true, periodYear: true, days: true },
    })

    for (const entry of entries) {
      if (scope.global !== true && !scope.ids.has(entry.employeeId)) continue

      const key = keyOf(entry)
      if (!keys.has(key)) {
        keys.set(key, {
          employeeId: entry.employeeId,
          leaveTypeId: entry.leaveTypeId,
          periodYear: entry.periodYear,
          availableDays: 0,
        })
      }
    }

    const applications = await db.leaveApplication.findMany({
      where: {
        ...(employeeId === null ? {} : { employeeId }),
        ...(leaveTypeId === null ? {} : { leaveTypeId }),
        status: { in: ['APPROVED', 'SUBMITTED', 'PENDING_APPROVAL', 'DRAFT'] },
      },
      select: { employeeId: true, leaveTypeId: true, startDate: true, endDate: true },
    })

    for (const application of applications) {
      if (scope.global !== true && !scope.ids.has(application.employeeId)) continue

      const first = Number(isoOf(application.startDate).slice(0, 4))
      const last = Number(isoOf(application.endDate).slice(0, 4))

      for (let year = first; year <= last; year += 1) {
        if (periodYear !== null && Number(periodYear) !== year) continue

        const key = `${application.employeeId}|${application.leaveTypeId}|${year}`
        if (!keys.has(key)) {
          keys.set(key, {
            employeeId: application.employeeId,
            leaveTypeId: application.leaveTypeId,
            periodYear: year,
            availableDays: 0,
          })
        }
      }
    }

    const materialised = new Map()
    for (const [key, value] of keys.entries()) {
      materialised.set(key, { ...value })
    }

    return materialised
  }

  /** Effective period used by a dry run, exposed so a caller can show it before running. */
  function periodFor({ year, month }) {
    return accrualPeriodFor({ year: Number(year), month: Number(month) })
  }

  return {
    runMonthlyAccrual,
    recordOpeningBalance,
    adjustBalance,
    runCarryForward,
    runExpiry,
    rebuild,
    reconcile,
    periodFor,
    defaultPeriod: DEFAULT_PERIOD,
  }
}

function keyOf(row) {
  return `${row.employeeId}|${row.leaveTypeId}|${row.periodYear}`
}

/**
 * Serialise balance writes for one employee.
 *
 * Two concurrent adjustments to the same employee would otherwise both read the same "before"
 * figure. The row lock makes the second wait, and the unique ledger tuple catches the case where a
 * caller bypasses the lock. The fake database records the statement without modelling blocking, so
 * serialisation itself is a PostgreSQL guarantee that only an integration test can confirm.
 */
async function lockEmployeeRow(db, employeeId) {
  await db.$queryRaw`SELECT id FROM hr_employee WHERE id = ${employeeId}::uuid FOR UPDATE`
}

export const leaveAccrualService = createLeaveAccrualService()
export default leaveAccrualService
