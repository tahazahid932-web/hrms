import { businessToday, isoDateOf } from '../utils/businessDate.js'
import { ConflictError, NotFoundError } from '../utils/AppError.js'

/**
 * The employment facts an attendance write depends on, loaded the same way everywhere.
 *
 * Attendance is only legal for a live, active employment that has not reached its termination date
 * (BD-22, A6). Reading those facts in one place means the punch path, the correction path and the
 * finalization path cannot disagree about who is eligible.
 */

export const ATTENDANCE_EMPLOYEE_SELECT = Object.freeze({
  id: true,
  employeeNumber: true,
  firstName: true,
  lastName: true,
  branchId: true,
  departmentId: true,
  userId: true,
  hireDate: true,
  terminationDate: true,
  isActive: true,
  deletedAt: true,
  employmentStatusId: true,
})

export const EMPLOYMENT_STATUS_SELECT = Object.freeze({
  id: true,
  code: true,
  name: true,
  statusCategory: true,
  isTerminal: true,
})

/**
 * Lock the employee row for the rest of the transaction.
 *
 * The id is bound, never interpolated. The lock is what makes "is there an open punch?" and the
 * following insert a single decision rather than a race.
 */
export async function lockEmployee(tx, employeeId) {
  const rows = await tx.$queryRaw`
    SELECT id FROM hr_employee WHERE id = ${employeeId}::uuid FOR UPDATE
  `

  return (rows ?? []).length > 0
}

export async function loadEmploymentState(db, employeeId) {
  const employee = await db.employee.findFirst({
    where: { id: employeeId, deletedAt: null },
    select: ATTENDANCE_EMPLOYEE_SELECT,
  })
  if (employee === null || employee === undefined) throw new NotFoundError('Employee not found')

  const status = await db.employmentStatus.findFirst({
    where: { id: employee.employmentStatusId },
    select: EMPLOYMENT_STATUS_SELECT,
  })

  return { employee, status }
}

/** Why an employment cannot accept a write. Codes only: each caller words its own refusal. */
export const EMPLOYMENT_BARRIER = Object.freeze({
  INACTIVE: 'INACTIVE',
  TERMINAL_STATUS: 'TERMINAL_STATUS',
  TERMINATION_DATE_REACHED: 'TERMINATION_DATE_REACHED',
})

/**
 * The employment barrier for a write, or `null` when the employment allows one.
 *
 * This is the single definition of "employment has ended" for every write path — a punch, a
 * correction, a leave request and the self-service guard all ask this question here, so they cannot
 * drift apart. Only the wording of the refusal belongs to the caller.
 *
 * A missing `status` row is tolerated here because attendance has always read it that way. A caller
 * that must fail closed checks for it before asking (`selfServiceWriteBarrier`).
 */
export function employmentBarrier({ employee, status }, now) {
  if (employee.isActive !== true) {
    return { code: EMPLOYMENT_BARRIER.INACTIVE }
  }

  if (status !== null && status !== undefined && status.isTerminal === true) {
    return { code: EMPLOYMENT_BARRIER.TERMINAL_STATUS }
  }

  if (employee.terminationDate instanceof Date) {
    const endedOn = isoDateOf(employee.terminationDate)

    if (businessToday(now) >= endedOn) {
      return { code: EMPLOYMENT_BARRIER.TERMINATION_DATE_REACHED, endedOn }
    }
  }

  return null
}

const PUNCH_REFUSALS = Object.freeze({
  [EMPLOYMENT_BARRIER.INACTIVE]: 'Attendance cannot be recorded for an inactive employment record',
  [EMPLOYMENT_BARRIER.TERMINAL_STATUS]: 'Attendance cannot be recorded for a terminal employment status',
  [EMPLOYMENT_BARRIER.TERMINATION_DATE_REACHED]:
    'Attendance cannot be recorded on or after the termination date',
})

/** BD-22 and A6: attendance belongs to an active employment before its termination date. */
export function assertPunchAllowed(state, now) {
  const barrier = employmentBarrier(state, now)

  if (barrier !== null) throw new ConflictError(PUNCH_REFUSALS[barrier.code])
}
