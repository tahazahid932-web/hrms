import { ConflictError, ForbiddenError, NotFoundError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { businessToday, isoDateOf } from '../utils/businessDate.js'
import { createAuditService } from './audit.service.js'
import { createLeaveAudit } from './leaveAudit.js'
import { authorizationService } from './authorization.service.js'
import { assertLeaveEmployeeScope } from './leaveScope.js'

/**
 * Attendance projection of leave (LM-8, BR-15, BR-21; corrected by LM-R3 §6.2-§6.4).
 *
 * Approval writes one attendance row per leave day with `status = ON_LEAVE` and the leave application
 * as its source. The row is a *system* statement, which the schema enforces: a leave row cannot
 * carry punches, and `ON_LEAVE` cannot be written by hand.
 *
 * A projection is a temporary override of a real attendance day, so it has to be reversible. Before
 * the bridge touches a row it writes a `leave_attendance_projection`: who owns the row, what it was
 * (status, source, leave application) and whether the bridge created it. Release then restores that
 * previous state instead of deleting a day that used to be a finalised `ABSENT` — the old behaviour
 * could erase a record that had nothing to do with leave.
 *
 * Four behaviours are deliberate:
 *
 * - **A day with punches or an administrative correction is never overwritten** (LD-14). The employee
 *   worked, or an administrator already decided what the day was; resolving that is a correction, not
 *   a silent rewrite. The day is reported as a conflict.
 * - **Ownership is proved per row.** A row that belongs to another leave application is never
 *   repointed or released, so one application cannot take over another's attendance effects.
 * - **Release never deletes unrelated attendance.** It restores what the bridge replaced, and it
 *   leaves alone anything that was changed by hand after the projection.
 * - **Restoration is audited day by day**, with the previous status in the record, not just a count.
 */

const LEAVE_STATUS = 'ON_LEAVE'
const SYSTEM_SOURCE = 'SYSTEM'

const ROW_SELECT = Object.freeze({
  id: true,
  employeeId: true,
  workDate: true,
  status: true,
  source: true,
  leaveApplicationId: true,
  isCorrected: true,
  firstClockInAt: true,
  lastClockOutAt: true,
})

const PROJECTION_SELECT = Object.freeze({
  id: true,
  attendanceRecordId: true,
  leaveApplicationId: true,
  employeeId: true,
  workDate: true,
  createdByLeave: true,
  previousStatus: true,
  previousSource: true,
  previousLeaveApplicationId: true,
  previousFirstClockInAt: true,
  previousLastClockOutAt: true,
  releasedAt: true,
})

function isoOf(value) {
  return value instanceof Date ? isoDateOf(value) : String(value).slice(0, 10)
}

export function createLeaveAttendanceService({
  getDb = getPrismaClient,
  auditService = createAuditService(),
  authorization = authorizationService,
  now = () => new Date(),
  today = () => businessToday(now()),
} = {}) {
  const audit = createLeaveAudit(auditService)

  async function loadApplication(db, applicationId) {
    const application = await db.leaveApplication.findFirst({
      where: { id: applicationId },
      select: {
        id: true,
        applicationNumber: true,
        employeeId: true,
        status: true,
        startDate: true,
        endDate: true,
      },
    })

    if (application === null || application === undefined) throw new NotFoundError('Leave application not found')

    return { ...application, days: await daysOf(db, application.id) }
  }

  /** Day rows are its own table; the application row does not carry them. */
  async function daysOf(db, applicationId) {
    return db.leaveApplicationDay.findMany({
      where: { leaveApplicationId: applicationId },
      orderBy: { leaveDate: 'asc' },
      select: { leaveDate: true, dayPortion: true, days: true },
    })
  }

  /** Why a day cannot be projected, or `null` when it can. */
  function projectionBarrier(existing, application) {
    if (existing.leaveApplicationId !== null && existing.leaveApplicationId !== application.id) {
      return 'OWNED_BY_ANOTHER_APPLICATION'
    }

    if (existing.isCorrected === true) return 'ADMINISTRATIVE_CORRECTION'

    if (existing.firstClockInAt !== null && existing.firstClockInAt !== undefined) return 'RECORDED_WORK'
    if (existing.lastClockOutAt !== null && existing.lastClockOutAt !== undefined) return 'RECORDED_WORK'

    return null
  }

  /** Remember the day as it was, so release can put it back. */
  async function recordProjection(db, { application, existing, createdByLeave, workDate }) {
    const prior = await db.leaveAttendanceProjection.findFirst({
      where: { attendanceRecordId: existing.id, leaveApplicationId: application.id },
      select: PROJECTION_SELECT,
    })

    if (prior !== null && prior !== undefined) return prior

    return db.leaveAttendanceProjection.create({
      data: {
        attendanceRecordId: existing.id,
        leaveApplicationId: application.id,
        employeeId: application.employeeId,
        workDate: new Date(`${workDate}T00:00:00.000Z`),
        createdByLeave,
        previousStatus: createdByLeave ? null : existing.status,
        previousSource: createdByLeave ? null : existing.source,
        previousLeaveApplicationId: createdByLeave ? null : existing.leaveApplicationId,
        previousFirstClockInAt: createdByLeave ? null : existing.firstClockInAt ?? null,
        previousLastClockOutAt: createdByLeave ? null : existing.lastClockOutAt ?? null,
      },
      select: PROJECTION_SELECT,
    })
  }

  /**
   * Write the `ON_LEAVE` rows for an approved application.
   *
   * `db` may be a transaction client, so the caller can make approval and projection atomic.
   */
  async function apply(db, { application, actor }) {
    const created = []
    const updated = []
    const conflicts = []

    for (const day of application.days) {
      const workDate = isoOf(day.leaveDate)
      const existing = await db.attendanceRecord.findFirst({
        where: { employeeId: application.employeeId, workDate: new Date(`${workDate}T00:00:00.000Z`) },
        select: ROW_SELECT,
      })

      if (existing !== null && existing !== undefined) {
        if (existing.leaveApplicationId === application.id && existing.status === LEAVE_STATUS) continue

        const barrier = projectionBarrier(existing, application)
        if (barrier !== null) {
          conflicts.push({ workDate, attendanceRecordId: existing.id, reason: barrier })
          continue
        }

        await recordProjection(db, { application, existing, createdByLeave: false, workDate })

        const row = await db.attendanceRecord.update({
          where: { id: existing.id },
          data: {
            status: LEAVE_STATUS,
            source: SYSTEM_SOURCE,
            leaveApplicationId: application.id,
          },
          select: ROW_SELECT,
        })

        updated.push({ ...row, previousStatus: existing.status })
        continue
      }

      const row = await db.attendanceRecord.create({
        data: {
          employeeId: application.employeeId,
          workDate: new Date(`${workDate}T00:00:00.000Z`),
          status: LEAVE_STATUS,
          source: SYSTEM_SOURCE,
          leaveApplicationId: application.id,
        },
        select: ROW_SELECT,
      })

      await recordProjection(db, {
        application,
        existing: { ...row, status: null, source: null, leaveApplicationId: null, firstClockInAt: null, lastClockOutAt: null },
        createdByLeave: true,
        workDate,
      })

      created.push(row)
    }

    await audit.record(
      {
        actorUserId: actor?.userId ?? null,
        module: 'LEAVE',
        action: 'leave.attendance.applied',
        entityType: 'leave_application',
        entityId: application.id,
        summary: `Attendance projected for ${application.applicationNumber}`,
        metadata: {
          created: created.length,
          updated: updated.map((row) => ({ workDate: isoOf(row.workDate), previousStatus: row.previousStatus })),
          conflicts,
        },
        ipAddress: actor?.ipAddress ?? null,
        userAgent: actor?.userAgent ?? null,
      },
      { db },
    )

    return { created, updated, conflicts }
  }

  /**
   * Put back what this application replaced, and remove only what it created.
   *
   * A day whose row was changed after the projection — a punch, a correction, a different status —
   * is left untouched and reported. The projection itself is marked released, so a second release is
   * a no-op rather than a second restoration.
   */
  async function release(db, { application, actor, reason }) {
    const rows = await db.attendanceRecord.findMany({
      where: { employeeId: application.employeeId, leaveApplicationId: application.id },
      select: ROW_SELECT,
    })

    const restored = []
    const removed = []
    const skipped = []

    for (const row of rows) {
      const projection = await db.leaveAttendanceProjection.findFirst({
        where: { attendanceRecordId: row.id, leaveApplicationId: application.id, releasedAt: null },
        select: PROJECTION_SELECT,
      })

      if (row.status !== LEAVE_STATUS) {
        skipped.push({ workDate: isoOf(row.workDate), reason: 'STATUS_CHANGED_AFTER_PROJECTION', status: row.status })
        continue
      }

      if (row.isCorrected === true) {
        skipped.push({ workDate: isoOf(row.workDate), reason: 'ADMINISTRATIVE_CORRECTION' })
        continue
      }

      if (projection === null || projection === undefined) {
        // A row with no projection cannot be restored safely; leave it and say so.
        skipped.push({ workDate: isoOf(row.workDate), reason: 'NO_PROJECTION_RECORDED' })
        continue
      }

      // The projection is marked released first: deleting a record the leave created cascades to its
      // projection, so releasing afterwards would have no row left to update (P2025).
      await db.leaveAttendanceProjection.update({
        where: { id: projection.id },
        data: { releasedAt: now() },
        select: { id: true },
      })

      if (projection.createdByLeave === true) {
        await db.attendanceRecord.delete({ where: { id: row.id }, select: { id: true } })
        removed.push({ workDate: isoOf(row.workDate), attendanceRecordId: row.id })
      } else {
        await db.attendanceRecord.update({
          where: { id: row.id },
          data: {
            status: projection.previousStatus,
            source: projection.previousSource ?? 'SYSTEM',
            leaveApplicationId: projection.previousLeaveApplicationId ?? null,
            firstClockInAt: projection.previousFirstClockInAt ?? null,
            lastClockOutAt: projection.previousLastClockOutAt ?? null,
          },
          select: ROW_SELECT,
        })

        restored.push({
          workDate: isoOf(row.workDate),
          attendanceRecordId: row.id,
          status: projection.previousStatus,
        })
      }

    }

    await audit.record(
      {
        actorUserId: actor?.userId ?? null,
        module: 'LEAVE',
        action: 'leave.attendance.released',
        entityType: 'leave_application',
        entityId: application.id,
        summary: `Attendance released for ${application.applicationNumber}`,
        reason,
        metadata: { removed, restored, skipped },
        ipAddress: actor?.ipAddress ?? null,
        userAgent: actor?.userAgent ?? null,
      },
      { db },
    )

    return { released: removed.length + restored.length, removed, restored, skipped }
  }

  /** Scope guard for the administrative operations, which act on another employee's attendance. */
  async function assertApplicationScope(db, { user, applicationId, permission }) {
    if (user === null || user === undefined || typeof user.userId !== 'string') throw new ForbiddenError()

    const application = await loadApplication(db, applicationId)

    await assertLeaveEmployeeScope(authorization, {
      db,
      userId: user.userId,
      permission,
      employeeId: application.employeeId,
    })

    return application
  }

  /** Administrative re-sync (for example after an approval imported from another system). */
  async function sync({ user, applicationId, actor }) {
    const db = getDb()
    const application = await assertApplicationScope(db, { user, applicationId, permission: 'leave.update' })

    if (application.status !== 'APPROVED') {
      throw new ConflictError('Only an approved application projects attendance', { status: application.status })
    }

    return apply(db, { application, actor })
  }

  /** Administrative release for a cancelled request. */
  async function releaseApplication({ user, applicationId, actor, reason = null }) {
    const db = getDb()
    const application = await assertApplicationScope(db, { user, applicationId, permission: 'leave.update' })

    if (!['CANCELLED', 'WITHDRAWN', 'REJECTED'].includes(application.status)) {
      throw new ConflictError('Only a closed application releases attendance', { status: application.status })
    }

    return release(db, { application, actor, reason })
  }

  /** The attendance view of leave for one employee and range, used by the reports. */
  async function list({ employeeId, from, to }) {
    const db = getDb()

    return db.attendanceRecord.findMany({
      where: {
        employeeId,
        status: LEAVE_STATUS,
        workDate: {
          gte: new Date(`${from}T00:00:00.000Z`),
          lte: new Date(`${to}T00:00:00.000Z`),
        },
      },
      orderBy: { workDate: 'asc' },
      select: ROW_SELECT,
    })
  }

  /** Days that will be projected for an application, so a caller can preview before approving. */
  async function projectionFor({ user, applicationId }) {
    const db = getDb()
    const application = await assertApplicationScope(db, { user, applicationId, permission: 'leave.read' })
    const journal = []

    for (const day of application.days) {
      const workDate = isoOf(day.leaveDate)
      const existing = await db.attendanceRecord.findFirst({
        where: { employeeId: application.employeeId, workDate: new Date(`${workDate}T00:00:00.000Z`) },
        select: ROW_SELECT,
      })

      if (existing === null || existing === undefined) {
        journal.push({ workDate, action: 'CREATE', status: null, reason: null })
        continue
      }

      if (existing.leaveApplicationId === application.id) {
        journal.push({ workDate, action: 'ALREADY_PROJECTED', status: existing.status, reason: null })
        continue
      }

      const barrier = projectionBarrier(existing, application)

      journal.push({
        workDate,
        action: barrier === null ? 'CONVERT' : 'CONFLICT',
        status: existing.status,
        wouldRestoreTo: barrier === null ? existing.status : null,
        reason: barrier,
      })
    }

    return { applicationId: application.id, applicationNumber: application.applicationNumber, journal }
  }

  /** Restorable responsibility: does this row belong to this application? */
  async function ownsRow(db, { applicationId, attendanceRecordId }) {
    const row = await db.attendanceRecord.findFirst({
      where: { id: attendanceRecordId },
      select: { id: true, leaveApplicationId: true },
    })

    return row !== null && row !== undefined && row.leaveApplicationId === applicationId
  }

  return {
    apply,
    release,
    sync,
    releaseApplication,
    list,
    projectionFor,
    daysOf,
    ownsRow,
  }
}

export const leaveAttendanceService = createLeaveAttendanceService()
export default leaveAttendanceService
