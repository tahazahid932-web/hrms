import { ConflictError, ValidationError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { roundDays } from '../leave/leaveDays.js'
import { allocateApplicationByYear, daysInYear, yearBounds } from '../leave/leaveAttribution.js'

/**
 * Leave ledger and balance cache (LM-5, D-12 as amended by LD-05, corrected by LM-R2).
 *
 * The ledger (`leave_accrual`) is the record; `leave_balance` is a cache that this module rewrites
 * from the ledger and the applications on every authorised change. Recomputing instead of
 * incrementing is a deliberate trade: it costs one aggregate over a small, indexed set and makes
 * drift impossible to introduce silently, which is exactly what D-12 asks for ("rebuildable and
 * reconcilable").
 *
 * Invariants enforced here rather than left to a caller:
 *
 * - an entry is idempotent: `(employee, type, year, month, entryType, sourceKey)` is unique, a
 *   duplicate returns the existing row, and a concurrent duplicate is caught as a `P2002` and
 *   re-read instead of surfacing as an error;
 * - days are attributed to the calendar year they fall in, so a request that crosses 31 December is
 *   charged to both years, using its per-day snapshots;
 * - no balance may go negative (LD-09) on a *write* path, while a *read* path reports a negative
 *   figure instead of hiding it, because a GET that throws is a GET that conceals drift;
 * - `maxBalanceDays` caps the available figure on every grant (LM-R2 §4.4).
 */

export const LEDGER_ENTRY = Object.freeze({
  ACCRUAL: 'ACCRUAL',
  OPENING: 'OPENING',
  CARRY_FORWARD: 'CARRY_FORWARD',
  EXPIRY: 'EXPIRY',
  ADJUSTMENT: 'ADJUSTMENT',
})

/** The buckets a ledger entry feeds. Expiry draws the carried bucket down, per LD-04. */
const ENTRY_BUCKET = Object.freeze({
  ACCRUAL: 'accruedDays',
  OPENING: 'entitledDays',
  CARRY_FORWARD: 'carriedForwardDays',
  EXPIRY: 'carriedForwardDays',
  ADJUSTMENT: 'adjustedDays',
})

const COUNTERS = Object.freeze([
  'entitledDays',
  'accruedDays',
  'carriedForwardDays',
  'usedDays',
  'pendingDays',
  'adjustedDays',
])

const ENTRY_SELECT = Object.freeze({
  id: true,
  employeeId: true,
  leaveTypeId: true,
  periodYear: true,
  periodMonth: true,
  entryType: true,
  sourceKey: true,
  days: true,
  note: true,
  occurredAt: true,
})

export const BALANCE_SELECT = Object.freeze({
  id: true,
  employeeId: true,
  leaveTypeId: true,
  periodYear: true,
  entitledDays: true,
  accruedDays: true,
  carriedForwardDays: true,
  usedDays: true,
  pendingDays: true,
  adjustedDays: true,
  lastRecalculatedAt: true,
})

/** Available days, computed and never stored (D-12). */
export function availableDaysOf(balance) {
  if (balance === null || balance === undefined) return 0

  const total =
    Number(balance.entitledDays) +
    Number(balance.accruedDays) +
    Number(balance.carriedForwardDays) +
    Number(balance.adjustedDays) -
    Number(balance.usedDays) -
    Number(balance.pendingDays)

  return roundDays(total)
}

/** A comparable fingerprint of the payload behind an entry, used to validate an idempotent replay. */
export function entryFingerprint({ days, note, periodYear, leaveTypeId, employeeId }) {
  return JSON.stringify({
    days: roundDays(Number(days)),
    note: note ?? null,
    periodYear: Number(periodYear),
    leaveTypeId,
    employeeId,
  })
}

/**
 * Did this insert lose a race on a unique index?
 *
 * `field` is the Prisma *model* field. Prisma reports the underlying index columns, which for
 * PostgreSQL are the snake_case column names (`application_number`), so the comparison ignores
 * casing and underscores. Without that, a retry keyed on `applicationNumber` would never fire.
 */
export function isUniqueViolation(error, field = null) {
  if (error?.code !== 'P2002') return false
  if (field === null) return true

  const target = error?.meta?.target
  const names = Array.isArray(target) ? target : typeof target === 'string' ? [target] : []
  const normalise = (name) => String(name).replace(/_/g, '').toLowerCase()

  if (names.length === 0) return false

  return names.some((name) => normalise(name) === normalise(field))
}

function occupancy(status) {
  if (status === 'APPROVED') return 'usedDays'
  if (status === 'SUBMITTED' || status === 'PENDING_APPROVAL') return 'pendingDays'

  return null
}

export function createLeaveLedgerService({
  getDb = getPrismaClient,
  now = () => new Date(),
} = {}) {
  async function findBalance(db, { employeeId, leaveTypeId, periodYear }) {
    return db.leaveBalance.findFirst({
      where: { employeeId, leaveTypeId, periodYear },
      select: BALANCE_SELECT,
    })
  }

  /**
   * Append one immutable entry, idempotently.
   *
   * A retry with the same source key returns the row that already exists. A concurrent retry loses
   * the race at the unique index and lands in the `P2002` branch, which re-reads the winner instead
   * of failing the caller: the database is the arbiter, and both callers converge on one row.
   */
  async function append(db, entry) {
    const identity = {
      employeeId: entry.employeeId,
      leaveTypeId: entry.leaveTypeId,
      periodYear: entry.periodYear,
      periodMonth: entry.periodMonth ?? 0,
      entryType: entry.entryType,
      sourceKey: entry.sourceKey,
    }

    const existing = await db.leaveAccrual.findFirst({ where: identity, select: ENTRY_SELECT })
    if (existing !== null && existing !== undefined) return { entry: existing, created: false }

    try {
      const row = await db.leaveAccrual.create({
        data: {
          ...identity,
          days: roundDays(entry.days),
          note: entry.note ?? null,
          actorUserId: entry.actorUserId ?? null,
        },
        select: ENTRY_SELECT,
      })

      return { entry: row, created: true }
    } catch (error) {
      if (!isUniqueViolation(error)) throw error

      // Another writer committed this exact entry first. Re-reading is how the loser converges on the
      // winner instead of double-crediting — but that only works outside a transaction. Inside one,
      // PostgreSQL has already aborted it (`25P02`), so the read fails too; the truthful answer is
      // that this attempt cannot continue and the caller has to retry. Callers that hold the
      // employee row lock (`lockEmployeeRow`) never reach either branch.
      let winner
      try {
        winner = await db.leaveAccrual.findFirst({ where: identity, select: ENTRY_SELECT })
      } catch {
        throw new ConflictError(
          'A concurrent request wrote this ledger entry first; retry the operation',
          Object.entries(identity).map(([field, value]) => ({ field, message: String(value) })),
        )
      }

      if (winner === null || winner === undefined) throw error

      return { entry: winner, created: false }
    }
  }

  /**
   * Attribute the days of the applications overlapping one calendar year to that year.
   *
   * The per-day snapshots are the authority. Day rows are loaded for the whole application, not just
   * this year: an application whose days live entirely in the next year must contribute nothing
   * here, and a proportional fallback on the wrong subset would double-count it. An application with
   * no day rows at all (an import) is split proportionally, so its parts still add up to the whole.
   */
  async function applicationsInYear(db, { employeeId, leaveTypeId, periodYear, statuses = null }) {
    const { from, to } = yearBounds(periodYear)

    const applications = await db.leaveApplication.findMany({
      where: {
        employeeId,
        leaveTypeId,
        startDate: { lte: to },
        endDate: { gte: from },
        ...(statuses === null ? {} : { status: { in: statuses } }),
      },
      select: { id: true, status: true, startDate: true, endDate: true, totalDays: true },
    })

    if (applications.length === 0) return []

    const dayRows = await db.leaveApplicationDay.findMany({
      where: { leaveApplicationId: { in: applications.map((application) => application.id) } },
      select: { leaveApplicationId: true, leaveDate: true, days: true },
    })

    const byApplication = new Map()
    for (const row of dayRows) {
      const bucket = byApplication.get(row.leaveApplicationId) ?? []
      bucket.push(row)
      byApplication.set(row.leaveApplicationId, bucket)
    }

    return applications.map((application) => {
      const allocation = allocateApplicationByYear({
        startDate: application.startDate,
        endDate: application.endDate,
        totalDays: application.totalDays,
        days: byApplication.get(application.id) ?? [],
      })

      return { application, days: daysInYear(allocation, periodYear) }
    })
  }

  function emptyCounters() {
    return Object.fromEntries(COUNTERS.map((key) => [key, 0]))
  }

  function finalise(counters, tolerateNegative, context) {
    const rounded = Object.fromEntries(COUNTERS.map((key) => [key, roundDays(counters[key])]))
    const available = roundDays(
      rounded.entitledDays + rounded.accruedDays + rounded.carriedForwardDays +
        rounded.adjustedDays - rounded.usedDays - rounded.pendingDays,
    )

    if (available < 0 && tolerateNegative !== true) {
      throw new ConflictError(
        'The balance would become negative, which this policy does not allow',
        { ...context, availableDays: available },
      )
    }

    return { counters: rounded, availableDays: available }
  }

  /**
   * Derive many balances in three queries.
   *
   * Reconciliation and the explicit rebuild work over a population, so they cannot afford a query
   * per balance row. This loads the ledger, the applications and the day snapshots once and computes
   * every requested key from them, which is the same arithmetic `deriveCounters` applies to one key.
   */
  async function deriveMany(db, { keys = [], tolerateNegative = true } = {}) {
    const result = new Map()
    if (keys.length === 0) return result

    const wanted = new Set(keys.map((key) => `${key.employeeId}|${key.leaveTypeId}|${key.periodYear}`))
    const employeeIds = [...new Set(keys.map((key) => key.employeeId))]
    const typeIds = [...new Set(keys.map((key) => key.leaveTypeId))]

    const entries = await db.leaveAccrual.findMany({
      where: { employeeId: { in: employeeIds }, leaveTypeId: { in: typeIds } },
      select: { employeeId: true, leaveTypeId: true, periodYear: true, entryType: true, days: true },
    })

    const countersByKey = new Map()
    for (const key of keys) countersByKey.set(`${key.employeeId}|${key.leaveTypeId}|${key.periodYear}`, emptyCounters())

    for (const entry of entries) {
      const key = `${entry.employeeId}|${entry.leaveTypeId}|${entry.periodYear}`
      const counters = countersByKey.get(key)
      if (counters === undefined) continue

      const bucket = ENTRY_BUCKET[entry.entryType]
      if (bucket === undefined) throw new Error(`Unknown ledger entry type ${entry.entryType}`)
      counters[bucket] += Number(entry.days)
    }

    const applications = await db.leaveApplication.findMany({
      where: {
        employeeId: { in: employeeIds },
        leaveTypeId: { in: typeIds },
        status: { in: ['APPROVED', 'SUBMITTED', 'PENDING_APPROVAL'] },
      },
      select: { id: true, employeeId: true, leaveTypeId: true, status: true, startDate: true, endDate: true, totalDays: true },
    })

    if (applications.length > 0) {
      const dayRows = await db.leaveApplicationDay.findMany({
        where: { leaveApplicationId: { in: applications.map((application) => application.id) } },
        select: { leaveApplicationId: true, leaveDate: true, days: true },
      })

      const byApplication = new Map()
      for (const row of dayRows) {
        const bucket = byApplication.get(row.leaveApplicationId) ?? []
        bucket.push(row)
        byApplication.set(row.leaveApplicationId, bucket)
      }

      for (const application of applications) {
        const allocation = allocateApplicationByYear({
          startDate: application.startDate,
          endDate: application.endDate,
          totalDays: application.totalDays,
          days: byApplication.get(application.id) ?? [],
        })
        const bucket = occupancy(application.status)
        if (bucket === null) continue

        for (const [year, days] of Object.entries(allocation)) {
          const key = `${application.employeeId}|${application.leaveTypeId}|${year}`
          if (!wanted.has(key)) continue
          countersByKey.get(key)[bucket] += roundDays(days)
        }
      }
    }

    for (const [key, counters] of countersByKey.entries()) {
      result.set(key, finalise(counters, tolerateNegative, { key }))
    }

    return result
  }

  /**
   * Derive the six counters from the ledger and the applications, without reading or writing the
   * cached row.
   *
   * `tolerateNegative` is for read-only callers (reconciliation, GETs): they must be able to report a
   * negative availability instead of throwing, because hiding it is how a corrupt balance survives.
   * Write paths keep the throw.
   */
  async function deriveCounters(db, { employeeId, leaveTypeId, periodYear, tolerateNegative = false }) {
    const key = `${employeeId}|${leaveTypeId}|${periodYear}`
    const derived = await deriveMany(db, {
      keys: [{ employeeId, leaveTypeId, periodYear }],
      tolerateNegative,
    })

    return derived.get(key)
  }

  async function recompute(db, { employeeId, leaveTypeId, periodYear, create = true }) {
    const { counters, availableDays: available } = await deriveCounters(db, {
      employeeId,
      leaveTypeId,
      periodYear,
    })

    const existing = await findBalance(db, { employeeId, leaveTypeId, periodYear })

    if (existing === null || existing === undefined) {
      if (create !== true) {
        return {
          balance: { ...counters, employeeId, leaveTypeId, periodYear, id: null, lastRecalculatedAt: null },
          availableDays: available,
          created: false,
        }
      }

      try {
        const created = await db.leaveBalance.create({
          data: { employeeId, leaveTypeId, periodYear, ...counters, lastRecalculatedAt: now() },
          select: BALANCE_SELECT,
        })

        return { balance: created, availableDays: available, created: true }
      } catch (error) {
        // A concurrent recompute won the insert; converge on the winner instead of failing.
        if (!isUniqueViolation(error)) throw error

        const winner = await findBalance(db, { employeeId, leaveTypeId, periodYear })
        if (winner === null || winner === undefined) throw error

        const updated = await db.leaveBalance.update({
          where: { id: winner.id },
          data: { ...counters, lastRecalculatedAt: now() },
          select: BALANCE_SELECT,
        })

        return { balance: updated, availableDays: available, created: false }
      }
    }

    if (create !== true) {
      return { balance: existing, availableDays: available, created: false }
    }

    const updated = await db.leaveBalance.update({
      where: { id: existing.id },
      data: { ...counters, lastRecalculatedAt: now() },
      select: BALANCE_SELECT,
    })

    return { balance: updated, availableDays: available, created: false }
  }

  async function refreshEmployeeType(db, { employeeId, leaveTypeId, periodYear }) {
    return recompute(db, { employeeId, leaveTypeId, periodYear })
  }

  /**
   * Read-only balance projection (LM-R1 §3.4).
   *
   * A GET must not create or update a cache row, and must not throw because the stored state is
   * negative. This returns the derived counters, the stored row when one exists, and the true
   * available figure — negative included, so the caller can surface drift instead of masking it.
   */
  async function readBalance(db, { employeeId, leaveTypeId, periodYear }) {
    const { counters, availableDays } = await deriveCounters(db, {
      employeeId,
      leaveTypeId,
      periodYear,
      tolerateNegative: true,
    })

    const stored = await findBalance(db, { employeeId, leaveTypeId, periodYear })

    return {
      ...counters,
      id: stored?.id ?? null,
      employeeId,
      leaveTypeId,
      periodYear,
      lastRecalculatedAt: stored?.lastRecalculatedAt ?? null,
      cachedAvailableDays: availableDaysOf(stored),
      availableDays,
      cachePresent: stored !== null && stored !== undefined,
    }
  }

  /** Assert that `days` fit one year's available balance (LD-09). */
  async function assertAvailable(db, { employeeId, leaveTypeId, periodYear, days, field = 'startDate' }) {
    const { availableDays } = await deriveCounters(db, {
      employeeId,
      leaveTypeId,
      periodYear,
      tolerateNegative: true,
    })

    const requested = roundDays(Number(days))

    if (requested > availableDays) {
      throw new ValidationError('Validation failed', [
        {
          field,
          message: `insufficient balance: ${availableDays} day(s) available, ${requested} requested`,
        },
      ])
    }

    return availableDays
  }

  /**
   * Assert a cross-year request against each year it touches.
   *
   * `days` are the per-day snapshots the caller already computed, so the check uses the same numbers
   * that will be stored. A short year is named in the message: the employee has to know which year.
   */
  async function assertAvailableForRange(
    db,
    { employeeId, leaveTypeId, startDate, endDate, days, totalDays, field = 'startDate' },
  ) {
    const allocation = allocateApplicationByYear({ startDate, endDate, totalDays, days })
    const checked = []

    for (const [year, requested] of Object.entries(allocation)) {
      const { availableDays } = await deriveCounters(db, {
        employeeId,
        leaveTypeId,
        periodYear: Number(year),
        tolerateNegative: true,
      })

      const needed = roundDays(requested)
      checked.push({ periodYear: Number(year), requested: needed, availableDays })

      if (needed > availableDays) {
        throw new ValidationError('Validation failed', [
          {
            field,
            message: `insufficient balance in ${year}: ${availableDays} day(s) available, ${needed} requested`,
          },
        ])
      }
    }

    return checked
  }

  /**
   * Enforce `maxBalanceDays`.
   *
   * The cap limits the *available* figure, which is what the policy field means: days the employee
   * could still take. Nothing is forfeited or silently trimmed — an operation that would exceed the
   * cap is refused, because the approved decisions do not define how excess entitlement is disposed
   * of, and inventing a forfeiture rule would be a policy decision rather than an implementation
   * detail.
   */
  function assertWithinCap({ policy, availableDays, addedDays, field = 'days' }) {
    if (policy?.maxBalanceDays === null || policy?.maxBalanceDays === undefined) return

    const cap = Number(policy.maxBalanceDays)
    const projected = roundDays(Number(availableDays) + Number(addedDays))

    if (projected > cap) {
      throw new ValidationError('Validation failed', [
        {
          field,
          message: `this policy caps the available balance at ${cap} day(s); the operation would take it to ${projected}`,
        },
      ])
    }
  }

  /**
   * Carried-forward days still available to expire, derived from the ledger.
   *
   * `CARRY_FORWARD` credits the bucket and `EXPIRY` draws it down, both in the receiving year, so
   * their sum is the remaining carried amount. Reading the ledger instead of the cache means a stale
   * cache can no longer produce an expiry entry that cannot be undone.
   */
  async function remainingCarriedForward(db, { employeeId, leaveTypeId, periodYear }) {
    const entries = await db.leaveAccrual.findMany({
      where: { employeeId, leaveTypeId, periodYear, entryType: { in: ['CARRY_FORWARD', 'EXPIRY'] } },
      select: { entryType: true, days: true },
    })

    const remaining = entries.reduce((total, entry) => total + Number(entry.days), 0)

    return roundDays(remaining)
  }

  /**
   * Ledger history, paginated.
   *
   * Newest first, ordered by `occurredAt` then `id` so a page boundary cannot repeat or skip a row
   * that shares a timestamp. `total` is the real count for the filter and the response states which
   * page it is serving, so nothing is dropped without saying so.
   */
  async function history(
    db,
    { employeeId, leaveTypeId = null, periodYear = null, page = 1, pageSize = 50 },
  ) {
    const where = {
      employeeId,
      ...(leaveTypeId === null ? {} : { leaveTypeId }),
      ...(periodYear === null ? {} : { periodYear }),
    }

    const size = Math.min(Math.max(Number(pageSize) || 50, 1), 200)
    const current = Math.max(Number(page) || 1, 1)

    const total = await db.leaveAccrual.count({ where })
    const entries = await db.leaveAccrual.findMany({
      where,
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      skip: (current - 1) * size,
      take: size,
      select: ENTRY_SELECT,
    })

    const pageCount = total === 0 ? 0 : Math.ceil(total / size)

    return {
      entries,
      pagination: {
        page: current,
        pageSize: size,
        total,
        pageCount,
        hasNextPage: current < pageCount,
        hasPreviousPage: current > 1,
      },
    }
  }

  /** Sum of accrual entries for a year, used by statements; computed over the whole ledger. */
  async function accruedTotal(db, { employeeId, leaveTypeId, periodYear }) {
    const entries = await db.leaveAccrual.findMany({
      where: { employeeId, leaveTypeId, periodYear, entryType: 'ACCRUAL' },
      select: { days: true },
    })

    return roundDays(entries.reduce((total, entry) => total + Number(entry.days), 0))
  }

  return {
    append,
    recompute,
    deriveCounters,
    deriveMany,
    applicationsInYear,
    refreshEmployeeType,
    readBalance,
    balance: readBalance,
    findBalance,
    availableDaysOf,
    assertAvailable,
    assertAvailableForRange,
    assertWithinCap,
    remainingCarriedForward,
    history,
    accruedTotal,
  }
}

export const leaveLedgerService = createLeaveLedgerService()
export default leaveLedgerService
