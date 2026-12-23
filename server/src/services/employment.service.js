import { canAccessEmployee } from '../authorization/employeeScope.js'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../utils/AppError.js'
import { BUSINESS_TIMEZONE, businessToday, isoDateOf } from '../utils/businessDate.js'
import { getPrismaClient } from '../utils/prisma.js'
import {
  CONFIRMATION_RULES,
  PROMOTION_RULES,
  STATUS_CHANGE_RULES,
  TERMINATION_RULES,
  TRANSFER_RULES,
  assertDepartmentMatchesPosition,
  validatePayload,
} from '../validation/employment.validation.js'
import { auditService as defaultAuditService } from './audit.service.js'
import { authorizationService as defaultAuthorization } from './authorization.service.js'

/**
 * Employment lifecycle (Milestone A6).
 *
 * Five controlled operations: confirmation, transfer, promotion, status change and termination.
 * Each one is a separate route, a separate permission and a separate entry point here, but all five
 * run through the same transaction shape:
 *
 * 1. lock the employee row (`SELECT … FOR UPDATE`), then re-read it — the lock is held to commit,
 *    so a second lifecycle operation on the same employee cannot interleave;
 * 2. authorise with the A3 resolver and the A5 scope containment for the employee as it is *now*,
 *    and for the destination when the operation moves the employee;
 * 3. validate the current state and the requested target against the policy below;
 * 4. close the previous open period, insert the new history row, update the employee, and audit —
 *    all in the same transaction, so a failure anywhere rolls back all four.
 *
 * ### Why history is appended, never rewritten
 *
 * `trg_hr_employment_history_append_only` rejects `DELETE` and every `UPDATE` except one that sets
 * `effective_to` on a row whose `effective_to` is still null. The service therefore never writes a
 * historical column twice: a transition closes the previous period and inserts a new row. The
 * closure comes first because `ex_hr_employment_history_no_overlap` is a non-deferrable exclusion
 * constraint over `daterange(effective_from, effective_to, '[)')`, and an open period extends to
 * infinity — inserting the successor first would overlap it. The fake enforces the constraint but
 * not the trigger, so the tests also assert the shape of the writes; the trigger needs PostgreSQL.
 */

const AUDIT_MODULE = 'HR'
const AUDIT_ENTITY = 'hr_employee'

/** The one status code the confirmation operation recognises as probation. */
export const PROBATION_STATUS_CODE = 'PROBATION'

/**
 * The approved A6 transition matrix, for the generic status endpoint, by status category.
 *
 * A terminal status absorbs: nothing leaves it, and the generic endpoint never enters it. Only the
 * termination operation may set a terminal status, which is why `TERMINAL` is absent from every
 * target list here.
 */
export const STATUS_TRANSITION_MATRIX = Object.freeze({
  ACTIVE: Object.freeze(['ACTIVE', 'INACTIVE']),
  INACTIVE: Object.freeze(['ACTIVE', 'INACTIVE']),
  TERMINAL: Object.freeze([]),
})

/** Categories the termination operation may start from. */
export const TERMINATION_SOURCE_CATEGORIES = Object.freeze(['ACTIVE', 'INACTIVE'])

const EMPLOYEE_SELECT = Object.freeze({
  id: true,
  employeeNumber: true,
  branchId: true,
  departmentId: true,
  positionId: true,
  employmentTypeId: true,
  employmentStatusId: true,
  managerEmployeeId: true,
  confirmationDate: true,
  terminationDate: true,
  terminationReason: true,
  deletedAt: true,
  userId: true,
})

const HISTORY_SELECT = Object.freeze({
  id: true,
  employeeId: true,
  effectiveFrom: true,
  effectiveTo: true,
  branchId: true,
  departmentId: true,
  positionId: true,
  employmentTypeId: true,
  employmentStatusId: true,
  managerEmployeeId: true,
  changeType: true,
  changeReason: true,
  approvedByUserId: true,
})

const STATUS_SELECT = Object.freeze({
  id: true,
  code: true,
  name: true,
  statusCategory: true,
  isTerminal: true,
  isActive: true,
})

const POSITION_SELECT = Object.freeze({
  id: true,
  departmentId: true,
  designationId: true,
  isApproved: true,
  isActive: true,
})

const DEPARTMENT_SELECT = Object.freeze({ id: true, branchId: true, isActive: true, deletedAt: true })

const BRANCH_SELECT = Object.freeze({ id: true, isActive: true })

const DESIGNATION_SELECT = Object.freeze({ id: true, gradeLevel: true })

/** The columns a transition may change on `hr_employee`. */
const STRUCTURAL_COLUMNS = Object.freeze([
  'branchId',
  'departmentId',
  'positionId',
  'employmentStatusId',
  'confirmationDate',
  'terminationDate',
])

export function createEmploymentService({
  getDb = getPrismaClient,
  audit = defaultAuditService,
  authorization = defaultAuthorization,
  now = () => new Date(),
} = {}) {
  /**
   * Hold the employee row for the rest of the transaction.
   *
   * `FOR UPDATE` conflicts with the lock every other lifecycle operation takes, so two of them on
   * the same employee serialise: the second waits, then reads the state the first produced and is
   * validated against it. The typed client has no `FOR UPDATE`, so this is one raw statement; the
   * id is a bound parameter, never interpolation.
   */
  async function lockEmployee(client, employeeId) {
    const rows = await client.$queryRaw`
      SELECT id FROM hr_employee WHERE id = ${employeeId}::uuid FOR UPDATE
    `
    return (rows ?? []).length > 0
  }

  /** The live employee, read after the lock. */
  async function loadEmployee(client, employeeId) {
    const employee = await client.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      select: EMPLOYEE_SELECT,
    })
    if (employee === null || employee === undefined) throw new NotFoundError('Employee not found')

    // A projected nullable column the driver did not return reads as `undefined`; normalise it so
    // every "has this happened yet?" check compares against `null` and nothing else.
    return {
      ...employee,
      managerEmployeeId: employee.managerEmployeeId ?? null,
      confirmationDate: employee.confirmationDate ?? null,
      terminationDate: employee.terminationDate ?? null,
      terminationReason: employee.terminationReason ?? null,
    }
  }

  /**
   * Load a status row. A *target* must still be active; the employee's current status is loaded
   * without that condition, because deactivating a status code must not strand the employees
   * already on it — they can still be confirmed, moved or terminated.
   */
  async function loadStatus(client, employmentStatusId, { target = false } = {}) {
    const status = await client.employmentStatus.findUnique({
      where: { id: employmentStatusId },
      select: STATUS_SELECT,
    })

    if (status === null || status === undefined) {
      throw new NotFoundError('Employment status not found')
    }
    if (target === true && status.isActive !== true) {
      throw new ConflictError('Employment status is not active')
    }

    return status
  }

  /**
   * A position an employee may be moved into: it must exist, be approved, be active, and sit in a
   * live department of a live branch. An unapproved position is not an approved headcount, so a
   * move into one is refused rather than silently treated as approval.
   */
  async function loadTargetPlacement(client, positionId) {
    const position = await client.position.findUnique({
      where: { id: positionId },
      select: POSITION_SELECT,
    })
    if (position === null || position === undefined) throw new NotFoundError('Position not found')
    if (position.isActive !== true) throw new ConflictError('Position is not active')
    if (position.isApproved !== true) {
      throw new ConflictError('Position is not approved')
    }

    const department = await client.department.findUnique({
      where: { id: position.departmentId },
      select: DEPARTMENT_SELECT,
    })
    if (department === null || department === undefined) {
      throw new NotFoundError('Department of the position not found')
    }
    if (department.deletedAt !== null && department.deletedAt !== undefined) {
      throw new NotFoundError('Department of the position not found')
    }
    if (department.isActive !== true) {
      throw new ConflictError('Department of the position is not active')
    }

    const branch = await client.branch.findUnique({
      where: { id: department.branchId },
      select: BRANCH_SELECT,
    })
    if (branch === null || branch === undefined) {
      throw new NotFoundError('Branch of the position not found')
    }
    if (branch.isActive !== true) {
      throw new ConflictError('Branch of the position is not active')
    }

    return {
      positionId: position.id,
      departmentId: department.id,
      branchId: branch.id,
      designationId: position.designationId,
    }
  }

  async function loadDesignation(client, designationId) {
    const designation = await client.designation.findUnique({
      where: { id: designationId },
      select: DESIGNATION_SELECT,
    })
    if (designation === null || designation === undefined) {
      throw new NotFoundError('Designation of the position not found')
    }
    return designation
  }

  /** The open effective-dated period, which a transition closes. */
  async function loadOpenPeriod(client, employeeId) {
    const open = await client.employmentHistory.findFirst({
      where: { employeeId, effectiveTo: null },
      orderBy: { effectiveFrom: 'desc' },
      select: HISTORY_SELECT,
    })

    if (open === null || open === undefined) {
      throw new ConflictError('Employee has no open employment period to close')
    }
    return open
  }

  /**
   * The employee record must describe the same employment as the open period. If it does not, the
   * two have drifted and a further transition would record a story that never happened.
   */
  function assertPeriodMatchesEmployee(open, employee) {
    const drifted = [
      'branchId',
      'departmentId',
      'positionId',
      'employmentTypeId',
      'employmentStatusId',
    ].filter((field) => open[field] !== employee[field])

    if (drifted.length > 0) {
      throw new ConflictError(
        `Employment history is out of step with the employee record (${drifted.join(', ')}); no transition was recorded`,
      )
    }
  }

  /**
   * A6 transitions are effective today only, in the business timezone (see `utils/businessDate`).
   * Backdating and scheduling are not implemented, so both are refused rather than approximated.
   */
  function resolveEffectiveDate(values) {
    const today = businessToday(now())
    const supplied = isoDateOf(values.effectiveDate)

    if (supplied !== today) {
      throw new ValidationError('Validation failed', [
        {
          field: 'effectiveDate',
          message: `must be the current business date, ${today} (${BUSINESS_TIMEZONE})`,
        },
      ])
    }

    return { isoDate: supplied, date: values.effectiveDate }
  }

  /**
   * Employment that has ended is absorbing for every lifecycle operation, not only for a status
   * change. Checked once, in the shared path, after the lock and the re-read: a transferred or
   * promoted employee whose employment had been terminated would gain a new effective-dated
   * period, and the period that ended the employment would acquire an `effective_to` — history
   * describing a sequence that never happened.
   *
   * Two independent signals are checked, because either one alone can be missing in data that has
   * drifted: a terminal current status, and a recorded termination date.
   */
  function assertEmploymentActive(employee, currentStatus) {
    const currentIsTerminal =
      currentStatus !== null &&
      currentStatus !== undefined &&
      (currentStatus.isTerminal === true || currentStatus.statusCategory === 'TERMINAL')

    if (currentIsTerminal) {
      throw new ConflictError(
        `Employee is already terminated (status ${currentStatus.code}); no lifecycle operation is permitted`,
      )
    }

    if (employee.terminationDate !== null && employee.terminationDate !== undefined) {
      throw new ConflictError(
        `Employee already has a termination date (${isoDateOf(employee.terminationDate)}); no lifecycle operation is permitted`,
      )
    }
  }

  /**
   * Reject a second transition on a date that already has one, before any write.
   *
   * The table also enforces it with `@@unique([employeeId, effectiveFrom])`; the check exists so the
   * caller gets a `409` describing the rule instead of a constraint failure.
   */
  async function assertNoTransitionOnDate(client, employeeId, effectiveDate) {
    const existing = await client.employmentHistory.findFirst({
      where: { employeeId, effectiveFrom: effectiveDate },
      select: { id: true, changeType: true },
    })

    if (existing !== null && existing !== undefined) {
      throw new ConflictError(
        `A ${existing.changeType} transition is already recorded for this employee on ${isoDateOf(effectiveDate)}`,
      )
    }
  }

  /** A column value reduced to something `!==` compares correctly, dates included. */
  function comparable(value) {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return isoDateOf(value)
    return value
  }

  function structuralSnapshot(employee, status) {
    return {
      branchId: employee.branchId,
      departmentId: employee.departmentId,
      positionId: employee.positionId,
      employmentStatusId: employee.employmentStatusId,
      employmentStatus: {
        id: status?.id ?? employee.employmentStatusId,
        code: status?.code ?? null,
        statusCategory: status?.statusCategory ?? null,
        isTerminal: status?.isTerminal ?? null,
      },
      confirmationDate: comparable(employee.confirmationDate),
      terminationDate: comparable(employee.terminationDate),
    }
  }

  /**
   * Apply one transition.
   *
   * `build` receives the locked employee and the current status, and returns the plan: the columns
   * to change, any destination that must also be authorised, and the wording for the audit trail.
   */
  async function applyTransition({
    employeeId,
    values,
    actor,
    permission,
    build,
  }) {
    const db = getDb()
    const { userId, ipAddress = null, userAgent = null } = actor

    return db.$transaction(async (tx) => {
      const locked = await lockEmployee(tx, employeeId)
      if (locked !== true) throw new NotFoundError('Employee not found')

      const employee = await loadEmployee(tx, employeeId)

      const allowed = await canAccessEmployee(authorization, {
        userId,
        permission,
        employee,
        db: tx,
      })
      if (allowed !== true) throw new ForbiddenError()

      const currentStatus = await loadStatus(tx, employee.employmentStatusId)

      // Every operation passes through here, so "terminal absorbs" cannot be forgotten in one
      // builder. It runs after authorisation, so an out-of-scope caller still learns nothing, and
      // before any lookup or write, so nothing is recorded and nothing is disclosed.
      assertEmploymentActive(employee, currentStatus)

      const { isoDate, date } = resolveEffectiveDate(values)

      const plan = await build({ tx, employee, currentStatus, values, userId, isoDate })

      // A move needs authority over where the employee is going, not only where it came from.
      for (const destination of plan.destinations ?? []) {
        const destinationAllowed = await canAccessEmployee(authorization, {
          userId,
          permission,
          employee: destination,
          db: tx,
        })
        if (destinationAllowed !== true) throw new ForbiddenError()
      }

      const open = await loadOpenPeriod(tx, employeeId)
      assertPeriodMatchesEmployee(open, employee)
      await assertNoTransitionOnDate(tx, employeeId, date)

      const next = { ...plan.next }

      // Close the previous period *before* inserting the new one. The table carries a
      // non-deferrable exclusion constraint, `ex_hr_employment_history_no_overlap`, over
      // `daterange(effective_from, effective_to, '[)')`: an open period runs to infinity, so a new
      // row inserted first would overlap it and the statement would be rejected. PostgreSQL cannot
      // defer an exclusion constraint, so the order is not a preference. Both statements are in the
      // same transaction, so a failure in either leaves neither.
      await tx.employmentHistory.update({
        where: { id: open.id },
        data: { effectiveTo: date },
        select: { id: true },
      })

      const history = await tx.employmentHistory.create({
        data: {
          employeeId,
          effectiveFrom: date,
          branchId: next.branchId ?? employee.branchId,
          departmentId: next.departmentId ?? employee.departmentId,
          positionId: next.positionId ?? employee.positionId,
          employmentTypeId: employee.employmentTypeId,
          employmentStatusId: next.employmentStatusId ?? employee.employmentStatusId,
          managerEmployeeId: employee.managerEmployeeId ?? null,
          changeType: plan.changeType,
          changeReason: values.reason ?? null,
          approvedByUserId: userId,
          sourceTransferId: null,
        },
        select: HISTORY_SELECT,
      })

      // Last read before the employee row is written: the employee must still be the one the plan
      // was decided on. The `FOR UPDATE` lock already prevents a concurrent lifecycle change, so
      // this is the second line of defence — it also covers a client without the lock, and it fails
      // closed rather than recording a transition against a state that has moved.
      const current = await loadEmployee(tx, employeeId)
      const moved = STRUCTURAL_COLUMNS.filter(
        (field) => comparable(current[field]) !== comparable(employee[field]),
      )
      if (moved.length > 0) {
        throw new ConflictError(
          `Employee changed while the transition was being recorded (${moved.join(', ')}); retry`,
        )
      }

      const updated = await tx.employee.update({
        where: { id: employeeId },
        data: next,
        select: EMPLOYEE_SELECT,
      })

      const changedFields = STRUCTURAL_COLUMNS.filter(
        (field) => comparable(employee[field]) !== comparable(updated[field]),
      )

      await audit.record(
        {
          actorType: 'USER',
          actorUserId: userId,
          action: 'UPDATE',
          module: AUDIT_MODULE,
          entityType: AUDIT_ENTITY,
          entityId: employeeId,
          beforeData: structuralSnapshot(employee, currentStatus),
          afterData: structuralSnapshot(updated, plan.afterStatus ?? currentStatus),
          changedFields,
          reason: plan.auditReason,
          ipAddress,
          userAgent,
        },
        { db: tx },
      )

      return {
        employeeId,
        employeeNumber: updated.employeeNumber,
        changeType: plan.changeType,
        effectiveDate: isoDate,
        employmentHistoryId: history.id,
        previous: structuralSnapshot(employee, currentStatus),
        current: structuralSnapshot(updated, plan.afterStatus ?? currentStatus),
      }
    })
  }

  async function confirmation(employeeId, payload, actor) {
    const values = validatePayload(payload, CONFIRMATION_RULES)

    return applyTransition({
      employeeId,
      values,
      actor,
      permission: 'employee.confirm',
      build: async ({ tx, employee, currentStatus, isoDate }) => {
        const target = await loadStatus(tx, values.employmentStatusId, { target: true })

        if (currentStatus.code !== PROBATION_STATUS_CODE || currentStatus.statusCategory !== 'ACTIVE') {
          throw new ConflictError('Employee is not in probation and cannot be confirmed')
        }
        if (employee.confirmationDate !== null) {
          throw new ConflictError('Employee is already confirmed')
        }
        if (target.statusCategory !== 'ACTIVE' || target.isTerminal !== false) {
          throw new ValidationError('Validation failed', [
            {
              field: 'employmentStatusId',
              message: 'must be an active, non-terminal status',
            },
          ])
        }
        if (target.id === currentStatus.id) {
          throw new ValidationError('Validation failed', [
            { field: 'employmentStatusId', message: 'must differ from the current status' },
          ])
        }

        return {
          changeType: 'CONFIRMATION',
          next: { employmentStatusId: target.id, confirmationDate: values.effectiveDate },
          afterStatus: target,
          auditReason: `Employee confirmed effective ${isoDate}`,
        }
      },
    })
  }

  async function transfer(employeeId, payload, actor) {
    const values = validatePayload(payload, TRANSFER_RULES)

    return applyTransition({
      employeeId,
      values,
      actor,
      permission: 'employee.transfer',
      build: async ({ tx, employee, isoDate }) => {
        // `departmentId` is an optional declaration, not a source of truth: an omitted field and an
        // explicit null mean the same thing, and neither may become `where: { id: null }`.
        if (values.departmentId !== undefined && values.departmentId !== null) {
          const declared = await tx.department.findUnique({
            where: { id: values.departmentId },
            select: DEPARTMENT_SELECT,
          })
          if (declared === null || declared === undefined) {
            throw new NotFoundError('Department not found')
          }
          if (declared.deletedAt !== null && declared.deletedAt !== undefined) {
            throw new NotFoundError('Department not found')
          }
          if (declared.isActive !== true) throw new ConflictError('Department is not active')
        }

        const placement = await loadTargetPlacement(tx, values.positionId)
        assertDepartmentMatchesPosition(values, placement.departmentId)

        if (placement.positionId === employee.positionId) {
          throw new ConflictError('Employee already holds that position')
        }

        return {
          changeType: 'TRANSFER',
          next: {
            branchId: placement.branchId,
            departmentId: placement.departmentId,
            positionId: placement.positionId,
          },
          destinations: [
            { branchId: placement.branchId, departmentId: placement.departmentId },
          ],
          auditReason: `Employee transferred effective ${isoDate}`,
        }
      },
    })
  }

  async function promotion(employeeId, payload, actor) {
    const values = validatePayload(payload, PROMOTION_RULES)

    return applyTransition({
      employeeId,
      values,
      actor,
      permission: 'employee.promote',
      build: async ({ tx, employee, isoDate }) => {
        const placement = await loadTargetPlacement(tx, values.positionId)

        const currentPosition = await tx.position.findUnique({
          where: { id: employee.positionId },
          select: POSITION_SELECT,
        })
        if (currentPosition === null || currentPosition === undefined) {
          throw new NotFoundError('Position of the employee not found')
        }

        const currentDesignation = await loadDesignation(tx, currentPosition.designationId)
        const targetDesignation = await loadDesignation(tx, placement.designationId)

        if (targetDesignation.id === currentDesignation.id) {
          throw new ConflictError(
            'Target position has the same designation as the current position; use the transfer operation',
          )
        }

        const bothGraded =
          Number.isInteger(currentDesignation.gradeLevel) &&
          Number.isInteger(targetDesignation.gradeLevel)

        if (bothGraded && targetDesignation.gradeLevel < currentDesignation.gradeLevel) {
          throw new ValidationError('Validation failed', [
            {
              field: 'positionId',
              message: 'is a lower grade than the current designation; demotion is not part of this operation',
            },
          ])
        }

        return {
          changeType: 'PROMOTION',
          next: {
            branchId: placement.branchId,
            departmentId: placement.departmentId,
            positionId: placement.positionId,
          },
          destinations: [
            { branchId: placement.branchId, departmentId: placement.departmentId },
          ],
          auditReason: `Employee promoted effective ${isoDate}`,
        }
      },
    })
  }

  async function changeStatus(employeeId, payload, actor) {
    const values = validatePayload(payload, STATUS_CHANGE_RULES)

    return applyTransition({
      employeeId,
      values,
      actor,
      permission: 'employee.status_update',
      build: async ({ tx, currentStatus, isoDate }) => {
        const target = await loadStatus(tx, values.employmentStatusId, { target: true })

        if (target.isTerminal === true || target.statusCategory === 'TERMINAL') {
          throw new ValidationError('Validation failed', [
            {
              field: 'employmentStatusId',
              message: 'must not be terminal; ending an employment is the termination operation',
            },
          ])
        }

        const allowedTargets = STATUS_TRANSITION_MATRIX[currentStatus.statusCategory] ?? []
        if (!allowedTargets.includes(target.statusCategory)) {
          throw new ConflictError(
            `Transition from ${currentStatus.statusCategory} to ${target.statusCategory} is not permitted`,
          )
        }
        if (target.id === currentStatus.id) {
          throw new ValidationError('Validation failed', [
            { field: 'employmentStatusId', message: 'must differ from the current status' },
          ])
        }

        return {
          changeType: 'STATUS_CHANGE',
          next: { employmentStatusId: target.id },
          afterStatus: target,
          auditReason: `Employment status changed to ${target.code} effective ${isoDate}`,
        }
      },
    })
  }

  /**
   * The terminal status to apply. A caller may name it; when it does not, the database must offer
   * exactly one active terminal status. Nothing is seeded or invented here.
   */
  async function resolveTerminalStatus(tx, employmentStatusId) {
    if (employmentStatusId !== undefined && employmentStatusId !== null) {
      return loadStatus(tx, employmentStatusId, { target: true })
    }

    const candidates = await tx.employmentStatus.findMany({
      where: { isTerminal: true, isActive: true },
      select: STATUS_SELECT,
    })

    if (candidates.length === 1) return candidates[0]

    throw new ValidationError('Validation failed', [
      {
        field: 'employmentStatusId',
        message:
          candidates.length === 0
            ? 'is required: no active terminal status exists'
            : 'is required: more than one terminal status exists',
      },
    ])
  }

  async function termination(employeeId, payload, actor) {
    const values = validatePayload(payload, TERMINATION_RULES)

    return applyTransition({
      employeeId,
      values,
      actor,
      permission: 'employee.terminate',
      build: async ({ tx, currentStatus, isoDate }) => {
        if (!TERMINATION_SOURCE_CATEGORIES.includes(currentStatus.statusCategory)) {
          throw new ConflictError(
            `A transition from ${currentStatus.statusCategory} to a terminal status is not permitted`,
          )
        }

        const target = await resolveTerminalStatus(tx, values.employmentStatusId)
        if (target.isTerminal !== true) {
          throw new ValidationError('Validation failed', [
            { field: 'employmentStatusId', message: 'must be a terminal status' },
          ])
        }

        return {
          changeType: 'SEPARATION',
          next: {
            employmentStatusId: target.id,
            terminationDate: values.effectiveDate,
            terminationReason: values.reason ?? null,
          },
          afterStatus: target,
          auditReason: `Employment terminated effective ${isoDate}`,
        }
      },
    })
  }

  return { confirmation, transfer, promotion, changeStatus, termination }
}

export const employmentService = createEmploymentService()
