import { randomUUID } from 'node:crypto'
import { ATTENDANCE_STATUS, deriveAttendance, punchCountOf, statusAcceptsPunches } from '../attendance/calculation.js'
import { addDays, eachDate } from '../attendance/businessTime.js'
import {
  ATTENDANCE_EMPLOYEE_SELECT,
  assertPunchAllowed,
  lockEmployee,
  loadEmploymentState,
} from '../attendance/employmentState.js'
import { buildRecordData } from '../attendance/recordData.js'
import {
  dateColumnValue,
  findAssignment,
  formatClock,
  holidayApplicability,
  resolveDayPlan,
} from '../attendance/schedulePlan.js'
import { canAccessEmployee, buildEmployeeScopeFilter } from '../authorization/employeeScope.js'
import { businessToday, isoDateOf } from '../utils/businessDate.js'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import {
  parseDateRange,
  validateAttendanceListQuery,
  validateFinalizationPayload,
  validateScheduleQuery,
  validateSummaryQuery,
} from '../validation/attendance.validation.js'
import { parseIdParam } from '../validation/common.js'
import { buildPagination } from './query.js'
import { auditService as defaultAuditService } from './audit.service.js'
import { authorizationService as defaultAuthorization } from './authorization.service.js'

/**
 * Attendance (A7.3 and A7.5).
 *
 * Three things are true of every write here:
 *
 * 1. **The employee is the session's employee.** Self-service methods take the resolved employee
 *    from the middleware; no identifier in a URL, query string or body can name someone else.
 * 2. **The employee row is locked first.** `SELECT … FOR UPDATE` on `hr_employee` serialises punches
 *    per employee, then the attendance state is re-read under that lock, so two concurrent
 *    check-ins cannot both find "no open record".
 * 3. **A punch is three writes in one transaction.** The clock event is appended, the record is
 *    updated from the events, and the audit row is written through the same client. A failure in
 *    any of them rolls the others back.
 *
 * Derivation lives in `src/attendance/calculation.js`; this module only orchestrates it.
 */

export const AUDIT_MODULE = 'ATTENDANCE'
export const RECORD_ENTITY = 'att_attendance_record'

export const RECORD_SELECT = Object.freeze({
  id: true,
  employeeId: true,
  workDate: true,
  shiftId: true,
  scheduledStart: true,
  scheduledEnd: true,
  firstClockInAt: true,
  lastClockOutAt: true,
  workedMinutes: true,
  breakMinutes: true,
  lateMinutes: true,
  earlyDepartureMinutes: true,
  status: true,
  source: true,
  isCorrected: true,
  remarks: true,
  createdAt: true,
  updatedAt: true,
})

const API_EMPLOYEE_SELECT = Object.freeze({
  id: true,
  employeeNumber: true,
  firstName: true,
  lastName: true,
  branchId: true,
  departmentId: true,
})

/** Default history window when a caller names neither end of the range. */
export const DEFAULT_HISTORY_DAYS = 30

/**
 * Project a shift row for an API response.
 *
 * The times are wall clock as configured, not instants: "09:00" is what the shift says, and a
 * browser must not re-render it in the viewer's timezone.
 */
export function describeShift(shift) {
  if (shift === null || shift === undefined) return null

  return {
    id: shift.id,
    code: shift.code,
    name: shift.name,
    startTime: formatClock(shift.startTime),
    endTime: formatClock(shift.endTime),
    crossesMidnight: shift.crossesMidnight === true,
    breakMinutes: shift.breakMinutes,
    graceMinutes: shift.graceMinutes,
  }
}

/** Sort the derived plan for an API response without leaking the raw shift row. */
export function describePlan(plan) {
  if (plan === null || plan === undefined) return null

  return {
    workDate: plan.workDate,
    scheduled: plan.scheduled === true,
    isHoliday: plan.isHoliday === true,
    isWeeklyOff: plan.isWeeklyOff === true,
    reason: plan.reason ?? null,
    shift: describeShift(plan.shift),
    scheduledStart: plan.scheduledStart,
    scheduledEnd: plan.scheduledEnd,
    windowMinutes: plan.windowMinutes,
  }
}

const SHIFT_DISPLAY_SELECT = Object.freeze({
  id: true,
  code: true,
  name: true,
  startTime: true,
  endTime: true,
  crossesMidnight: true,
  breakMinutes: true,
  graceMinutes: true,
})

/**
 * The assignment in force on `workDate`, with the weekly pattern it points at.
 *
 * This is configuration, not a decision: which of these weekdays the employee actually works, and
 * whether the shift still exists, is answered per date by `resolveDayPlan` and returned in `days`.
 * The shift on a pattern row is therefore `null` when it is missing or no longer active, exactly
 * as the resolver would treat it.
 */
async function describeAssignment(db, { employee, workDate }) {
  const assignment = await findAssignment(db, { employeeId: employee.id, workDate })
  if (assignment === null || assignment === undefined) return null

  const [schedule, rows] = await Promise.all([
    db.workSchedule.findFirst({
      where: { id: assignment.workScheduleId },
      select: { code: true, name: true },
    }),
    db.workScheduleDay.findMany({
      where: { workScheduleId: assignment.workScheduleId },
      orderBy: { dayOfWeek: 'asc' },
      select: { dayOfWeek: true, shiftId: true, isWorkingDay: true },
    }),
  ])

  const shiftIds = [...new Set(rows.map((row) => row.shiftId).filter((id) => id != null))]
  const shifts =
    shiftIds.length === 0
      ? []
      : await db.shift.findMany({
          where: { id: { in: shiftIds }, isActive: true },
          select: SHIFT_DISPLAY_SELECT,
        })
  const shiftById = new Map(shifts.map((shift) => [shift.id, shift]))

  return {
    effectiveFrom: isoDateOf(assignment.effectiveFrom),
    effectiveTo: assignment.effectiveTo === null ? null : isoDateOf(assignment.effectiveTo),
    workSchedule:
      schedule === null || schedule === undefined
        ? null
        : { code: schedule.code, name: schedule.name },
    days: rows.map((row) => ({
      dayOfWeek: row.dayOfWeek,
      isWorkingDay: row.isWorkingDay === true,
      shift: row.shiftId === null ? null : describeShift(shiftById.get(row.shiftId) ?? null),
    })),
  }
}

/** Holidays that apply to this employee inside a window, without ids or branch configuration. */
async function listHolidays(db, { employee, from, to }) {
  const rows = await db.holiday.findMany({
    where: {
      holidayDate: { gte: dateColumnValue(from), lte: dateColumnValue(to) },
      ...holidayApplicability(employee),
    },
    orderBy: { holidayDate: 'asc' },
    select: { name: true, holidayDate: true, holidayType: true, isRecurringAnnually: true },
  })

  return rows.map((row) => ({
    name: row.name,
    holidayDate: isoDateOf(row.holidayDate),
    holidayType: row.holidayType,
    isRecurringAnnually: row.isRecurringAnnually === true,
  }))
}

export function createAttendanceService({
  db: injectedDb,
  audit = defaultAuditService,
  authorization = defaultAuthorization,
  clock = () => new Date(),
} = {}) {
  const getDb = () => injectedDb ?? getPrismaClient()

  function recordAuditEvent({
    actor,
    action,
    entityId,
    beforeData = null,
    afterData = null,
    changedFields = [],
    reason = null,
  }) {
    return {
      actorType: 'USER',
      actorUserId: actor.userId,
      action,
      module: AUDIT_MODULE,
      entityType: RECORD_ENTITY,
      entityId,
      beforeData,
      afterData,
      changedFields,
      reason,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
    }
  }

  async function findOpenRecord(db, employeeId) {
    return db.attendanceRecord.findFirst({
      where: { employeeId, firstClockInAt: { not: null }, lastClockOutAt: null },
      orderBy: { workDate: 'desc' },
      select: RECORD_SELECT,
    })
  }

  /** Attach the employee summary to a page of records without a second query per row. */
  async function withEmployees(db, records) {
    const ids = [...new Set(records.map((record) => record.employeeId))]
    if (ids.length === 0) return []

    const employees = await db.employee.findMany({
      where: { id: { in: ids } },
      select: API_EMPLOYEE_SELECT,
    })
    const byId = new Map(employees.map((employee) => [employee.id, employee]))

    return records.map((record) => ({
      ...record,
      employee: byId.get(record.employeeId) ?? null,
    }))
  }

  async function resolveVisibility(db, { userId, permission, employee }) {
    const allowed = await canAccessEmployee(authorization, {
      userId,
      permission,
      employee,
      db,
    })
    if (allowed !== true) throw new ForbiddenError()
  }

  /**
   * The employee ids a scoped read may touch.
   *
   * Scope is applied to `hr_employee` first and the attendance query is restricted to those ids.
   * That keeps pagination correct without a relation filter, at the cost of one extra query — a
   * trade recorded as a known limitation until a PostgreSQL integration exercise can measure it.
   */
  async function scopedEmployeeIds(db, { userId, permission, branchId = null, departmentId = null }) {
    const scope = await buildEmployeeScopeFilter(authorization, { userId, permission, db })
    if (scope.granted !== true) throw new ForbiddenError()

    const where = { deletedAt: null }
    if (branchId !== null) where.branchId = branchId
    if (departmentId !== null) where.departmentId = departmentId
    if (scope.where !== null) where.AND = [scope.where]

    const rows = await db.employee.findMany({ where, select: { id: true } })

    return { ids: rows.map((row) => row.id), scope }
  }

  return {
    // ---------------------------------------------------------------- self-service (A7.3)

    async checkIn({ employee, actor = {} }) {
      const db = getDb()
      const now = clock()

      return db.$transaction(async (tx) => {
        await lockEmployee(tx, employee.id)
        const state = await loadEmploymentState(tx, employee.id)
        assertPunchAllowed(state, now)

        const open = await findOpenRecord(tx, state.employee.id)
        if (open !== null && open !== undefined) {
          throw new ConflictError('A check-in is already open for this employee')
        }

        const workDate = businessToday(now)
        const plan = await resolveDayPlan(tx, { employee: state.employee, workDate })
        const existing = await tx.attendanceRecord.findFirst({
          where: { employeeId: state.employee.id, workDate: dateColumnValue(workDate) },
          select: RECORD_SELECT,
        })

        if (existing !== null && existing !== undefined && existing.firstClockInAt !== null) {
          throw new ConflictError('Attendance for this work date is already complete')
        }

        const data = buildRecordData({
          plan,
          firstClockInAt: now,
          lastClockOutAt: null,
          source: 'WEB',
        })

        const record =
          existing === null || existing === undefined
            ? await tx.attendanceRecord.create({
                data: {
                  employeeId: state.employee.id,
                  workDate: dateColumnValue(workDate),
                  ...data,
                },
                select: RECORD_SELECT,
              })
            : await tx.attendanceRecord.update({
                where: { id: existing.id },
                data,
                select: RECORD_SELECT,
              })

        await tx.clockEvent.create({
          data: {
            employeeId: state.employee.id,
            eventType: 'CLOCK_IN',
            occurredAt: now,
            source: 'WEB',
            attendanceRecordId: record.id,
            isManual: false,
            recordedByUserId: null,
            ipAddress: actor.ipAddress ?? null,
          },
        })

        await audit.record(
          recordAuditEvent({
            actor,
            action: 'CREATE',
            entityId: record.id,
            afterData: {
              employeeId: record.employeeId,
              workDate,
              status: record.status,
              firstClockInAt: record.firstClockInAt,
              source: record.source,
            },
            changedFields: ['firstClockInAt', 'status'],
          }),
          { db: tx },
        )

        return { record, plan: describePlan(plan) }
      })
    },

    async checkOut({ employee, actor = {} }) {
      const db = getDb()
      const now = clock()

      return db.$transaction(async (tx) => {
        await lockEmployee(tx, employee.id)
        const state = await loadEmploymentState(tx, employee.id)
        assertPunchAllowed(state, now)

        const open = await findOpenRecord(tx, state.employee.id)
        if (open === null || open === undefined) {
          throw new ConflictError('No open check-in exists for this employee')
        }

        if (now.getTime() <= open.firstClockInAt.getTime()) {
          throw new ConflictError('Check-out must be later than the recorded check-in')
        }

        const workDate = isoDateOf(open.workDate)
        const plan = await resolveDayPlan(tx, { employee: state.employee, workDate })

        const data = buildRecordData({
          plan,
          firstClockInAt: open.firstClockInAt,
          lastClockOutAt: now,
          source: open.source,
        })

        const record = await tx.attendanceRecord.update({
          where: { id: open.id },
          data,
          select: RECORD_SELECT,
        })

        await tx.clockEvent.create({
          data: {
            employeeId: state.employee.id,
            eventType: 'CLOCK_OUT',
            occurredAt: now,
            source: 'WEB',
            attendanceRecordId: record.id,
            isManual: false,
            recordedByUserId: null,
            ipAddress: actor.ipAddress ?? null,
          },
        })

        await audit.record(
          recordAuditEvent({
            actor,
            action: 'UPDATE',
            entityId: record.id,
            beforeData: {
              status: open.status,
              firstClockInAt: open.firstClockInAt,
              lastClockOutAt: open.lastClockOutAt,
              workedMinutes: open.workedMinutes,
            },
            afterData: {
              status: record.status,
              firstClockInAt: record.firstClockInAt,
              lastClockOutAt: record.lastClockOutAt,
              workedMinutes: record.workedMinutes,
            },
            changedFields: ['lastClockOutAt', 'status', 'workedMinutes'],
          }),
          { db: tx },
        )

        return { record, plan: describePlan(plan) }
      })
    },

    /** The caller's own day: the plan that applies and the record, if one exists. */
    async today({ employee }) {
      const db = getDb()
      const now = clock()
      const workDate = businessToday(now)
      const plan = await resolveDayPlan(db, { employee, workDate })
      const record = await db.attendanceRecord.findFirst({
        where: { employeeId: employee.id, workDate: dateColumnValue(workDate) },
        select: RECORD_SELECT,
      })

      return { workDate, plan: describePlan(plan), record: record ?? null }
    },

    async listMine({ employee, query = {} }) {
      const db = getDb()
      const range = parseDateRange(query, { required: false })
      const to = range.to ?? businessToday(clock())
      const from = range.from ?? addDays(to, -DEFAULT_HISTORY_DAYS)

      const records = await db.attendanceRecord.findMany({
        where: {
          employeeId: employee.id,
          workDate: { gte: dateColumnValue(from), lte: dateColumnValue(to) },
        },
        orderBy: { workDate: 'desc' },
        select: RECORD_SELECT,
      })

      return { data: records, from, to }
    },

    /**
     * The employee's own schedule over a window (ESS-03).
     *
     * `days[]` is `resolveDayPlan` per date — the function that decides today's plan for the punch
     * flow — so the screen cannot show a different answer from the one the service acts on. The
     * window is short by construction, because this is one resolution per day; absence
     * finalization loops the same way over a bounded range.
     *
     * Nothing here is scoped by permission or by organizational scope: the employee is the one the
     * middleware resolved from the session, so the only rows reachable are their own assignment
     * and the holidays applicable to their branch.
     */
    async schedule({ employee, query = {} }) {
      const db = getDb()
      const today = businessToday(clock())
      const { from, to } = validateScheduleQuery(query, { today })

      const days = []
      for (const workDate of eachDate(from, to)) {
        days.push(describePlan(await resolveDayPlan(db, { employee, workDate })))
      }

      return {
        from,
        to,
        today,
        assignment: await describeAssignment(db, { employee, workDate: from }),
        days,
        holidays: await listHolidays(db, { employee, from, to }),
      }
    },

    // ------------------------------------------------------------ administrative (A7.5)

    async listAdmin(query = {}, { userId } = {}) {
      const db = getDb()
      const { page, pageSize, skip, take, filters, orderBy, range } = validateAttendanceListQuery(query)

      let employeeIds

      if (filters.employeeId !== undefined) {
        const { employee } = await loadEmploymentState(db, filters.employeeId)
        await resolveVisibility(db, { userId, permission: 'attendance.read', employee })
        employeeIds = [employee.id]
      } else {
        const scoped = await scopedEmployeeIds(db, {
          userId,
          permission: 'attendance.read',
          branchId: filters.branchId ?? null,
          departmentId: filters.departmentId ?? null,
        })
        employeeIds = scoped.ids
      }

      if (employeeIds.length === 0) {
        return { data: [], pagination: buildPagination({ page, pageSize }, 0), from: range.from, to: range.to }
      }

      const where = { employeeId: { in: employeeIds } }
      if (filters.status !== undefined) where.status = filters.status
      const workDate = {}
      if (range.fromDate !== null) workDate.gte = range.fromDate
      if (range.toDate !== null) workDate.lte = range.toDate
      if (Object.keys(workDate).length > 0) where.workDate = workDate

      const [rows, total] = await Promise.all([
        db.attendanceRecord.findMany({ where, orderBy, skip, take, select: RECORD_SELECT }),
        db.attendanceRecord.count({ where }),
      ])

      return {
        data: await withEmployees(db, rows),
        pagination: buildPagination({ page, pageSize }, total),
        from: range.from,
        to: range.to,
      }
    },

    async getById(id, { userId } = {}) {
      parseIdParam(id)
      const db = getDb()
      const record = await db.attendanceRecord.findFirst({ where: { id }, select: RECORD_SELECT })
      if (record === null || record === undefined) throw new NotFoundError('Attendance record not found')

      const { employee } = await loadEmploymentState(db, record.employeeId)
      await resolveVisibility(db, { userId, permission: 'attendance.read', employee })

      return (await withEmployees(db, [record]))[0]
    },

    async employeeHistory(employeeId, query = {}, { userId } = {}) {
      parseIdParam(employeeId, 'employeeId')
      const db = getDb()
      const { employee } = await loadEmploymentState(db, employeeId)
      await resolveVisibility(db, { userId, permission: 'attendance.read', employee })

      const range = parseDateRange(query, { required: false })
      const to = range.to ?? businessToday(clock())
      const from = range.from ?? addDays(to, -DEFAULT_HISTORY_DAYS)

      const rows = await db.attendanceRecord.findMany({
        where: {
          employeeId: employee.id,
          workDate: { gte: dateColumnValue(from), lte: dateColumnValue(to) },
        },
        orderBy: { workDate: 'desc' },
        select: RECORD_SELECT,
      })

      return { data: await withEmployees(db, rows), from, to }
    },

    async summary(query = {}, { userId } = {}) {
      const db = getDb()
      const { from, to, groupBy, branchId, departmentId } = validateSummaryQuery(query)

      const scoped = await scopedEmployeeIds(db, {
        userId,
        permission: 'attendance.read',
        branchId,
        departmentId,
      })

      const empty = {
        from,
        to,
        groupBy,
        totals: { records: 0, workedMinutes: 0 },
        byStatus: {},
        groups: [],
        daily: [],
      }

      if (scoped.ids.length === 0) return empty

      const employees = await db.employee.findMany({
        where: { id: { in: scoped.ids } },
        select: { id: true, branchId: true, departmentId: true },
      })
      const employeeById = new Map(employees.map((employee) => [employee.id, employee]))

      const records = await db.attendanceRecord.findMany({
        where: {
          employeeId: { in: scoped.ids },
          workDate: { gte: dateColumnValue(from), lte: dateColumnValue(to) },
        },
        select: { employeeId: true, workDate: true, status: true, workedMinutes: true },
      })

      const byStatus = {}
      const daily = new Map()
      const groups = new Map()
      let workedMinutes = 0

      for (const record of records) {
        byStatus[record.status] = (byStatus[record.status] ?? 0) + 1
        workedMinutes += record.workedMinutes ?? 0

        const date = isoDateOf(record.workDate)
        const day = daily.get(date) ?? {}
        day[record.status] = (day[record.status] ?? 0) + 1
        daily.set(date, day)

        if (groupBy !== 'status') {
          const employee = employeeById.get(record.employeeId)
          const key =
            groupBy === 'branch'
              ? (employee?.branchId ?? 'UNASSIGNED')
              : (employee?.departmentId ?? 'UNASSIGNED')
          const group = groups.get(key) ?? { key, records: 0, workedMinutes: 0, byStatus: {} }
          group.records += 1
          group.workedMinutes += record.workedMinutes ?? 0
          group.byStatus[record.status] = (group.byStatus[record.status] ?? 0) + 1
          groups.set(key, group)
        }
      }

      return {
        from,
        to,
        groupBy,
        totals: { records: records.length, workedMinutes },
        byStatus,
        groups: [...groups.values()].sort((left, right) => right.records - left.records),
        daily: [...daily.entries()]
          .map(([date, statuses]) => ({ date, byStatus: statuses }))
          .sort((left, right) => (left.date < right.date ? 1 : -1)),
      }
    },

    /**
     * Absence finalization: an explicit administrative act, never a side effect of a read and never
     * a scheduled job.
     *
     * Only employees who were actually expected to work can become `ABSENT`: in scope, live, active,
     * not yet terminated, hired on or before the date, assigned a schedule, on a working day, not a
     * holiday, and without an existing record. A second identical call creates nothing.
     */
    async finalize(payload = {}, actor = {}) {
      const db = getDb()
      const { from, to } = validateFinalizationPayload(payload)
      const today = businessToday(clock())

      if (to > today) {
        throw new ValidationError('Validation failed', [
          { field: 'to', message: 'must not be in the future' },
        ])
      }

      return db.$transaction(async (tx) => {
        const scope = await buildEmployeeScopeFilter(authorization, {
          userId: actor.userId,
          permission: 'attendance.update',
          db: tx,
        })
        if (scope.granted !== true) throw new ForbiddenError()

        const where = { deletedAt: null, isActive: true }
        if (scope.where !== null) where.AND = [scope.where]

        const employees = await tx.employee.findMany({ where, select: ATTENDANCE_EMPLOYEE_SELECT })
        const eligible = employees.filter((employee) => employee.terminationDate === null)

        let created = 0
        let skipped = 0
        const dates = []

        for (const date of eachDate(from, to)) {
          const dateValue = dateColumnValue(date)
          const existingRows =
            eligible.length === 0
              ? []
              : await tx.attendanceRecord.findMany({
                  where: { workDate: dateValue, employeeId: { in: eligible.map((employee) => employee.id) } },
                  select: { employeeId: true },
                })
          const existing = new Set(existingRows.map((row) => row.employeeId))

          const rows = []

          for (const employee of eligible) {
            if (existing.has(employee.id)) {
              skipped += 1
              continue
            }

            if (employee.hireDate instanceof Date && isoDateOf(employee.hireDate) > date) {
              skipped += 1
              continue
            }

            const plan = await resolveDayPlan(tx, { employee, workDate: date })
            if (plan.scheduled !== true || plan.isHoliday === true || plan.isWeeklyOff === true) {
              skipped += 1
              continue
            }

            rows.push({
              id: randomUUID(),
              employeeId: employee.id,
              workDate: dateValue,
              shiftId: plan.shiftId,
              scheduledStart: plan.scheduledStart,
              scheduledEnd: plan.scheduledEnd,
              firstClockInAt: null,
              lastClockOutAt: null,
              workedMinutes: 0,
              breakMinutes: 0,
              lateMinutes: 0,
              earlyDepartureMinutes: 0,
              status: ATTENDANCE_STATUS.ABSENT,
              source: 'SYSTEM',
              isCorrected: false,
              remarks: null,
            })
          }

          let createdOnDate = 0

          if (rows.length > 0) {
            // `skipDuplicates` turns a concurrent finalization into a no-op instead of a failed
            // transaction: the unique key is the arbiter, so idempotency survives a retry.
            await tx.attendanceRecord.createMany({ data: rows, skipDuplicates: true })

            const stored = await tx.attendanceRecord.findMany({
              where: { id: { in: rows.map((row) => row.id) } },
              select: { id: true, employeeId: true, status: true },
            })
            const storedIds = new Set(stored.map((row) => row.id))

            createdOnDate = stored.length
            created += stored.length
            skipped += rows.length - stored.length

            for (const row of rows.filter((entry) => storedIds.has(entry.id))) {
              await audit.record(
                recordAuditEvent({
                  actor,
                  action: 'CREATE',
                  entityId: row.id,
                  afterData: {
                    employeeId: row.employeeId,
                    workDate: date,
                    status: row.status,
                    source: row.source,
                  },
                  changedFields: ['status'],
                  reason: 'Absence finalization',
                }),
                { db: tx },
              )
            }
          }

          dates.push({ date, created: createdOnDate })
        }

        return { from, to, created, skipped, dates }
      })
    },
  }
}

export const attendanceService = createAttendanceService()
