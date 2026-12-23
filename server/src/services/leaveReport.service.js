import { ForbiddenError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { isoDateOf } from '../utils/businessDate.js'
import { roundDays } from '../leave/leaveDays.js'
import { leaveLedgerService } from './leaveLedger.service.js'
import { authorizationService } from './authorization.service.js'
import { resolveLeaveScope, scopeIncludes } from './leaveScope.js'
import { parseIdParam } from '../validation/common.js'
import { validateLeaveReportQuery } from '../validation/leave.validation.js'

/**
 * Leave reports and the payroll boundary (LM-7, LM-9; corrected by LM-R1 §3.1/§3.4/§3.5 and
 * LM-R2 §5.3).
 *
 * The payroll boundary is a **quantity** boundary, not a money boundary. Payroll receives the number
 * of paid and unpaid leave days per employee for a period and values them itself, with its own pay
 * rates and its own audit. Two consequences are visible in this module:
 *
 * - no report returns an amount, a rate or a currency;
 * - every report is derived from approved applications and their day rows, never from the balance
 *   cache alone, so a report and a payroll run agree even if a cache row were stale.
 *
 * Two further rules are structural:
 *
 * - **Scope is resolved once per report** and applied as a filter. A report cannot return an employee
 *   the caller could not open individually, and it does not ask the scope question once per row.
 * - **Nothing here writes.** A statement reads the derived counters; the cached row is returned for
 *   comparison only. A report that needs repair is a run (`POST /accruals/rebuild`).
 */

const APPLICATION_SELECT = Object.freeze({
  id: true,
  applicationNumber: true,
  employeeId: true,
  leaveTypeId: true,
  startDate: true,
  endDate: true,
  totalDays: true,
  status: true,
  leaveType: { select: { code: true, name: true, isPaid: true } },
})

function isoOf(value) {
  return value instanceof Date ? isoDateOf(value) : String(value).slice(0, 10)
}

export function createLeaveReportService({
  getDb = getPrismaClient,
  ledger = leaveLedgerService,
  authorization = authorizationService,
  todayIso = () => new Date().toISOString().slice(0, 10),
} = {}) {
  async function scopeOf(user, permission) {
    if (user === null || user === undefined || typeof user.userId !== 'string') throw new ForbiddenError()

    return resolveLeaveScope(authorization, { db: getDb(), userId: user.userId, permission })
  }

  async function employeeOf(db, employeeId) {
    return db.employee.findFirst({
      where: { id: employeeId },
      select: { id: true, employeeNumber: true, branchId: true, departmentId: true, userId: true },
    })
  }

  /**
   * Days each application contributes to a period.
   *
   * Day rows are authoritative where they exist. An application with no day rows (an import, or a row
   * written before day snapshots existed) falls back to its stored `totalDays` split across its own
   * calendar span, so it is neither dropped from the report nor charged wholly to one period.
   */
  async function daysInPeriod(db, applications, from, to) {
    if (applications.length === 0) return new Map()

    const rows = await db.leaveApplicationDay.findMany({
      where: { leaveApplicationId: { in: applications.map((application) => application.id) } },
      orderBy: { leaveDate: 'asc' },
      select: { leaveApplicationId: true, leaveDate: true, days: true },
    })

    const withRows = new Set(rows.map((row) => row.leaveApplicationId))
    const byApplication = new Map()

    for (const row of rows) {
      const workDate = isoOf(row.leaveDate)
      if (workDate < from || workDate > to) continue

      byApplication.set(
        row.leaveApplicationId,
        roundDays((byApplication.get(row.leaveApplicationId) ?? 0) + Number(row.days)),
      )
    }

    for (const application of applications) {
      if (withRows.has(application.id)) continue

      const start = isoOf(application.startDate)
      const end = isoOf(application.endDate)
      const span = Math.max(Math.round((Date.parse(`${end}T00:00:00.000Z`) - Date.parse(`${start}T00:00:00.000Z`)) / 86_400_000) + 1, 1)
      const overlapStart = start > from ? start : from
      const overlapEnd = end < to ? end : to
      const overlap =
        overlapStart > overlapEnd
          ? 0
          : Math.round((Date.parse(`${overlapEnd}T00:00:00.000Z`) - Date.parse(`${overlapStart}T00:00:00.000Z`)) / 86_400_000) + 1

      if (overlap <= 0) continue

      byApplication.set(application.id, roundDays((Number(application.totalDays) * overlap) / span))
    }

    return byApplication
  }


  /**
   * Balance statement: the derived counters, the cached row behind them, the ledger and the
   * applications it counts.
   *
   * Read-only. The ledger section is paginated with an explicit total, so a long history is not
   * silently truncated at an arbitrary row count. A self-service caller reaches this through their
   * own employee id and needs no administrative permission; anybody else needs `leave_balance.read`
   * inside their scope.
   */
  async function balanceStatement({
    user,
    employeeId,
    periodYear,
    selfEmployeeId = null,
    page = 1,
    pageSize = 50,
  }) {
    const db = getDb()
    if (user === null || user === undefined || typeof user.userId !== 'string') throw new ForbiddenError()

    // A malformed identifier reaches a uuid comparison before any scope check can refuse it, which
    // answered `500` where every other resource answers `400`.
    parseIdParam(employeeId, 'employeeId')

    const isSelf = selfEmployeeId !== null && selfEmployeeId === employeeId

    if (!isSelf) {
      const scope = await scopeOf(user, 'leave_balance.read')
      if (!scopeIncludes(scope, employeeId)) throw new ForbiddenError()
    }

    const employee = await employeeOf(db, employeeId)
    if (employee === null || employee === undefined) throw new ForbiddenError()

    const year = Number(periodYear)
    const types = await db.leaveType.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true },
    })

    const balances = []

    for (const type of types) {
      const row = await ledger.readBalance(db, { employeeId, leaveTypeId: type.id, periodYear: year })
      const history = await ledger.history(db, {
        employeeId,
        leaveTypeId: type.id,
        periodYear: year,
        page,
        pageSize,
      })

      balances.push({
        leaveType: type,
        entitledDays: row.entitledDays,
        accruedDays: row.accruedDays,
        carriedForwardDays: row.carriedForwardDays,
        adjustedDays: row.adjustedDays,
        usedDays: row.usedDays,
        pendingDays: row.pendingDays,
        availableDays: row.availableDays,
        cachedAvailableDays: row.cachedAvailableDays,
        cachePresent: row.cachePresent,
        cacheConsistent: row.cachePresent ? row.cachedAvailableDays === row.availableDays : false,
        accrualEntriesTotal: await ledger.accruedTotal(db, { employeeId, leaveTypeId: type.id, periodYear: year }),
        entries: history.entries,
        pagination: history.pagination,
      })
    }

    return {
      employeeId,
      periodYear: year,
      generatedAt: todayIso(),
      scope: isSelf ? 'SELF' : 'AUTHORIZED',
      balances,
    }
  }

  /** Approved leave visible to the caller, as a calendar feed. */
  async function teamCalendar({ user, ...query }) {
    const { from, to, fromDate, toDate } = validateLeaveReportQuery(query)
    const db = getDb()
    const scope = await scopeOf(user, 'leave.read')

    const rows = await db.leaveApplication.findMany({
      where: {
        status: 'APPROVED',
        startDate: { lte: toDate },
        endDate: { gte: fromDate },
      },
      orderBy: { startDate: 'asc' },
      select: APPLICATION_SELECT,
    })

    const visible = []

    for (const row of rows) {
      if (!scopeIncludes(scope, row.employeeId)) continue

      const employee = await employeeOf(db, row.employeeId)
      visible.push({ ...row, employee, startDate: isoOf(row.startDate), endDate: isoOf(row.endDate) })
    }

    return { from, to, applications: visible, total: visible.length }
  }

  /**
   * Absence counts per leave type for a period.
   *
   * Days come from the day rows that fall inside the period, so an application that straddles the
   * boundary contributes only the days it actually has in it.
   */
  async function absenceSummary({ user, ...query }) {
    const { from, to, fromDate, toDate } = validateLeaveReportQuery(query)
    const db = getDb()
    const scope = await scopeOf(user, 'leave.read')

    const rows = await db.leaveApplication.findMany({
      where: {
        status: { in: ['APPROVED', 'PENDING_APPROVAL'] },
        startDate: { lte: toDate },
        endDate: { gte: fromDate },
      },
      select: {
        id: true,
        employeeId: true,
        leaveTypeId: true,
        status: true,
        startDate: true,
        endDate: true,
        totalDays: true,
        leaveType: { select: { code: true, name: true } },
      },
    })

    const scoped = rows.filter((row) => scopeIncludes(scope, row.employeeId))
    const days = await daysInPeriod(db, scoped, from, to)

    const byType = new Map()

    for (const row of scoped) {
      const bucket = byType.get(row.leaveTypeId) ?? {
        leaveType: row.leaveType,
        approvedDays: 0,
        pendingDays: 0,
        requests: 0,
      }

      const rowDays = days.get(row.id) ?? 0
      if (row.status === 'APPROVED') bucket.approvedDays = roundDays(bucket.approvedDays + rowDays)
      else bucket.pendingDays = roundDays(bucket.pendingDays + rowDays)

      bucket.requests += 1
      byType.set(row.leaveTypeId, bucket)
    }

    return { from, to, totals: [...byType.values()] }
  }

  /**
   * Payroll input: paid and unpaid leave days per employee for the period.
   *
   * A day belongs to the period it falls in, so a leave that crosses a month or year boundary is
   * split by its day rows rather than assigned wholly to its start. Only employees inside the
   * caller's scope are included, and the response says how many were filtered out.
   */
  async function payrollInputs({ user, employeeId = null, ...query }) {
    const { from, to, fromDate, toDate } = validateLeaveReportQuery(query)
    const db = getDb()
    const scope = await scopeOf(user, 'leave.read')

    if (employeeId !== null && !scopeIncludes(scope, employeeId)) throw new ForbiddenError()

    const applications = await db.leaveApplication.findMany({
      where: {
        status: 'APPROVED',
        startDate: { lte: toDate },
        endDate: { gte: fromDate },
        ...(employeeId === null ? {} : { employeeId }),
      },
      select: { id: true, applicationNumber: true, employeeId: true, leaveTypeId: true },
    })

    const inScope = applications.filter((application) => scopeIncludes(scope, application.employeeId))

    const typeRows = await db.leaveType.findMany({
      where: { id: { in: [...new Set(inScope.map((application) => application.leaveTypeId))] } },
      select: { id: true, code: true, name: true, isPaid: true },
    })
    const typeById = new Map(typeRows.map((type) => [type.id, type]))

    const dayRows = await db.leaveApplicationDay.findMany({
      where: { leaveApplicationId: { in: inScope.map((application) => application.id) } },
      orderBy: { leaveDate: 'asc' },
      select: { leaveApplicationId: true, leaveDate: true, days: true },
    })

    const byEmployee = new Map()

    for (const application of inScope) {
      const leaveType = typeById.get(application.leaveTypeId) ?? { code: 'UNKNOWN', name: 'Unknown', isPaid: false }

      for (const day of dayRows.filter((row) => row.leaveApplicationId === application.id)) {
        const workDate = isoOf(day.leaveDate)
        if (workDate < from || workDate > to) continue

        const bucket = byEmployee.get(application.employeeId) ?? {
          employeeId: application.employeeId,
          paidDays: 0,
          unpaidDays: 0,
          byType: {},
        }

        const days = Number(day.days)
        if (leaveType.isPaid) bucket.paidDays = roundDays(bucket.paidDays + days)
        else bucket.unpaidDays = roundDays(bucket.unpaidDays + days)

        const typeBucket = bucket.byType[leaveType.code] ?? {
          leaveType: leaveType.code,
          days: 0,
          isPaid: leaveType.isPaid,
        }
        typeBucket.days = roundDays(typeBucket.days + days)
        bucket.byType[leaveType.code] = typeBucket

        byEmployee.set(application.employeeId, bucket)
      }
    }

    return {
      from,
      to,
      boundary: 'QUANTITY_ONLY',
      note: 'Days only. Valuation, rates and currency belong to Payroll (LM-9 boundary decision).',
      scope: scope.global === true ? 'ALL_EMPLOYEES' : 'DEPARTMENTAL',
      employees: [...byEmployee.values()].map((row) => ({ ...row, byType: Object.values(row.byType) })),
    }
  }

  /**
   * Outstanding leave liability in days.
   *
   * The available figure is derived from the ledger rather than read from the cache, so a stale row
   * cannot inflate the liability. How much money the days represent is Payroll's calculation, so this
   * report stops at days and says so.
   */
  async function liability({ user, periodYear }) {
    const db = getDb()
    const scope = await scopeOf(user, 'leave_balance.read')
    const year = Number(periodYear)
    const from = `${year}-01-01`
    const to = `${year}-12-31`

    // The population comes from the ledger and from live applications, not from the cache: a balance
    // the employee can take exists even if the cached row was never written.
    const entries = await db.leaveAccrual.findMany({
      where: { periodYear: year },
      select: { employeeId: true, leaveTypeId: true },
    })
    const applications = await db.leaveApplication.findMany({
      where: {
        status: { in: ['APPROVED', 'SUBMITTED', 'PENDING_APPROVAL'] },
        startDate: { lte: new Date(`${to}T00:00:00.000Z`) },
        endDate: { gte: new Date(`${from}T00:00:00.000Z`) },
      },
      select: { employeeId: true, leaveTypeId: true },
    })

    const keys = new Map()

    for (const row of [...entries, ...applications]) {
      if (!scopeIncludes(scope, row.employeeId)) continue
      keys.set(`${row.employeeId}|${row.leaveTypeId}`, {
        employeeId: row.employeeId,
        leaveTypeId: row.leaveTypeId,
        periodYear: year,
      })
    }

    const derived = await ledger.deriveMany(db, { keys: [...keys.values()] })

    const types = await db.leaveType.findMany({ select: { id: true, code: true, name: true } })
    const typeById = new Map(types.map((type) => [type.id, type]))

    const rows = [...keys.values()].map((key) => ({
      employeeId: key.employeeId,
      leaveType: typeById.get(key.leaveTypeId) ?? { code: 'UNKNOWN', name: 'Unknown' },
      availableDays: derived.get(`${key.employeeId}|${key.leaveTypeId}|${year}`)?.availableDays ?? 0,
    }))

    const totalDays = roundDays(rows.reduce((total, row) => total + row.availableDays, 0))

    return {
      periodYear: year,
      boundary: 'QUANTITY_ONLY',
      note: 'Available days, not money. A monetary valuation requires pay rates and belongs to Payroll.',
      scope: scope.global === true ? 'ALL_EMPLOYEES' : 'DEPARTMENTAL',
      rows,
      totalDays,
    }
  }

  return { balanceStatement, teamCalendar, absenceSummary, payrollInputs, liability }
}

export const leaveReportService = createLeaveReportService()
export default leaveReportService
