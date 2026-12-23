import {
  buildEmployeeScopeFilter,
  canAccessEmployee,
  isRowWithinScope,
} from '../authorization/employeeScope.js'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { parseIdParam, parseListQuery, parseSortQuery } from '../validation/common.js'
import {
  EMPLOYEE_LIST_FILTERS,
  EMPLOYEE_SORT_FIELDS,
  validateEmployeeCreate,
  validateEmployeeUpdate,
} from '../validation/employee.validation.js'
import { auditService as defaultAuditService } from './audit.service.js'
import { SCOPE_TYPE, authorizationService as defaultAuthorization } from './authorization.service.js'
import { buildPagination, searchFilter } from './query.js'

/**
 * Employee service (Milestone A5).
 *
 * The employment record, not an authentication account (D-03): an employee may exist with no
 * `userId`, and A5 never creates one.
 *
 * Structural fields follow BR-03. `branch_id` and `department_id` are derived from the position
 * the caller names, so a client cannot build a record whose branch contradicts its department.
 * Those two columns, the position, the employment type, the employment status, the manager and
 * the confirmation date are effective-dated changes owned by the transfer, status-change and
 * confirmation workflows (BR-04, BR-07), which A5 does not implement, so they are create-only
 * here. A profile update covers personal, contact, photo and category fields.
 *
 * Authorization is enforced twice for reads: the query is filtered by the resolved scope so
 * pagination stays correct, and every row the query returns is re-checked against that scope
 * before it is returned.
 */

const AUDIT_MODULE = 'HR'
const AUDIT_ENTITY = 'hr_employee'

/** The columns a manager's visibility is decided from: the scope candidates, nothing more. */
const MANAGER_SELECT = Object.freeze({
  id: true,
  branchId: true,
  departmentId: true,
  userId: true,
})

/** Personal data that an audit trail does not need to carry in clear text. */
const AUDIT_MASKED_FIELDS = [
  'dateOfBirth',
  'gender',
  'maritalStatus',
  'nationality',
  'personalEmail',
  'workEmail',
  'personalPhone',
  'workPhone',
]

const EMPLOYEE_SELECT = {
  id: true,
  employeeNumber: true,
  firstName: true,
  middleName: true,
  lastName: true,
  preferredName: true,
  dateOfBirth: true,
  gender: true,
  maritalStatus: true,
  nationality: true,
  personalEmail: true,
  workEmail: true,
  personalPhone: true,
  workPhone: true,
  photoAttachmentId: true,
  branchId: true,
  departmentId: true,
  positionId: true,
  employmentTypeId: true,
  employmentStatusId: true,
  managerEmployeeId: true,
  userId: true,
  hireDate: true,
  confirmationDate: true,
  terminationDate: true,
  terminationReason: true,
  employeeCategory: true,
  isActive: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
}

function nameOf(row) {
  return {
    firstName: row.firstName,
    middleName: row.middleName ?? null,
    lastName: row.lastName,
    preferredName: row.preferredName ?? null,
  }
}

function reference(map, id) {
  if (typeof id !== 'string') return null
  return map.get(id) ?? { id }
}

function assignmentOf(row, labels) {
  const department = reference(labels.departments, row.departmentId)

  // A manager is a person, not lookup data. `labels.managers` holds only the managers the caller
  // may see under `employee.read`, so a manager outside that scope is reported as "no manager"
  // rather than as an identifier: the id alone would name a record the caller may not read.
  const manager =
    typeof row.managerEmployeeId === 'string'
      ? labels.managers.get(row.managerEmployeeId) ?? null
      : null

  return {
    branch: reference(labels.branches, row.branchId),
    department,
    position: reference(labels.positions, row.positionId),
    manager:
      manager === null
        ? null
        : {
            id: manager.id,
            employeeNumber: manager.employeeNumber ?? null,
            firstName: manager.firstName ?? null,
            lastName: manager.lastName ?? null,
          },
  }
}

function employmentOf(row, labels) {
  return {
    employmentType: reference(labels.employmentTypes, row.employmentTypeId),
    employmentStatus: reference(labels.employmentStatuses, row.employmentStatusId),
    employeeCategory: row.employeeCategory,
    hireDate: row.hireDate,
    confirmationDate: row.confirmationDate ?? null,
    terminationDate: row.terminationDate ?? null,
    terminationReason: row.terminationReason ?? null,
    isActive: row.isActive,
    userId: row.userId ?? null,
    photoAttachmentId: row.photoAttachmentId ?? null,
  }
}

/** The full profile: everything the schema holds that a caller may see. */
function toProfile(row, labels) {
  return {
    id: row.id,
    employeeNumber: row.employeeNumber,
    personal: {
      ...nameOf(row),
      dateOfBirth: row.dateOfBirth,
      gender: row.gender,
      maritalStatus: row.maritalStatus ?? null,
      nationality: row.nationality ?? null,
    },
    contact: {
      workEmail: row.workEmail ?? null,
      workPhone: row.workPhone ?? null,
      personalEmail: row.personalEmail ?? null,
      personalPhone: row.personalPhone ?? null,
    },
    organisationalAssignment: assignmentOf(row, labels),
    employment: employmentOf(row, labels),
    deletedAt: row.deletedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * A directory entry. Personal data (date of birth, gender, marital status, nationality) and
 * personal contact details are omitted: a list is not a reason to read them, and the profile
 * endpoint returns them for a caller who may see the record.
 */
function toDirectoryEntry(row, labels) {
  return {
    id: row.id,
    employeeNumber: row.employeeNumber,
    name: nameOf(row),
    contact: {
      workEmail: row.workEmail ?? null,
      workPhone: row.workPhone ?? null,
    },
    organisationalAssignment: assignmentOf(row, labels),
    employment: {
      employmentType: reference(labels.employmentTypes, row.employmentTypeId),
      employmentStatus: reference(labels.employmentStatuses, row.employmentStatusId),
      employeeCategory: row.employeeCategory,
      hireDate: row.hireDate,
      isActive: row.isActive,
    },
  }
}

function auditSnapshot(row) {
  const snapshot = {}

  for (const field of Object.keys(EMPLOYEE_SELECT)) {
    if (field === 'id') continue
    const value = row[field]
    snapshot[field] = AUDIT_MASKED_FIELDS.includes(field) && value !== null && value !== undefined
      ? '***'
      : value === undefined
        ? null
        : value
  }

  return snapshot
}

function sameValue(left, right) {
  if (left instanceof Date && right instanceof Date) return left.getTime() === right.getTime()
  return (left ?? null) === (right ?? null)
}

export function createEmployeeService({
  getDb = getPrismaClient,
  audit = defaultAuditService,
  authorization = defaultAuthorization,
} = {}) {
  async function collectIds(client, model, ids) {
    const unique = [...new Set(ids.filter((id) => typeof id === 'string'))]
    if (unique.length === 0) return []
    return (await client[model].findMany({ where: { id: { in: unique } } })) ?? []
  }

  /**
   * Resolve the labels a DTO shows, in one query per reference table.
   *
   * `canSeeManager` decides whether a manager label may be shown at all (F-A5-01). It is required
   * and defaults to "no": a caller that forgets it hides managers rather than leaking them.
   */
  async function loadLabels(client, rows, { canSeeManager = async () => false } = {}) {
    const pick = (field) => rows.map((row) => row[field])

    const [branches, departments, positions, employmentTypes, employmentStatuses, managerRows] =
      await Promise.all([
        collectIds(client, 'branch', pick('branchId')),
        collectIds(client, 'department', pick('departmentId')),
        collectIds(client, 'position', pick('positionId')),
        collectIds(client, 'employmentType', pick('employmentTypeId')),
        collectIds(client, 'employmentStatus', pick('employmentStatusId')),
        collectIds(client, 'employee', pick('managerEmployeeId')),
      ])

    const managers = []
    for (const managerRow of managerRows) {
      if ((await canSeeManager(managerRow)) === true) managers.push(managerRow)
    }

    return {
      branches: new Map(
        branches.map((row) => [row.id, { id: row.id, code: row.code, name: row.name }]),
      ),
      departments: new Map(
        departments.map((row) => [row.id, { id: row.id, code: row.code, name: row.name }]),
      ),
      positions: new Map(
        positions.map((row) => [
          row.id,
          { id: row.id, code: row.code, title: row.titleOverride ?? null },
        ]),
      ),
      employmentTypes: new Map(
        employmentTypes.map((row) => [row.id, { id: row.id, code: row.code, name: row.name }]),
      ),
      employmentStatuses: new Map(
        employmentStatuses.map((row) => [
          row.id,
          { id: row.id, code: row.code, name: row.name, statusCategory: row.statusCategory },
        ]),
      ),
      managers: new Map(managers.map((row) => [row.id, row])),
    }
  }

  /**
   * Visibility of a manager label, expressed with the A3/A5 machinery already in use.
   *
   * `scope` is the `employee.read` filter the caller's directory uses (already resolved and
   * expanded); when it is supplied the check is done in memory, which keeps a page of employees
   * to one scope resolution. Without it each manager is decided by `canAccessEmployee`, the same
   * rule the profile endpoint applies to the employee itself.
   */
  function managerVisibility({ userId, db, scope = null }) {
    if (scope !== null) {
      return (manager) => isRowWithinScope(manager, { global: scope.global, scope: scope.scope, userId })
    }

    return (manager) =>
      canAccessEmployee(authorization, {
        userId,
        permission: 'employee.read',
        employee: manager,
        db,
      })
  }

  /**
   * Read the department under a shared row lock.
   *
   * A `FOR SHARE` lock lives until the transaction ends, so a concurrent reparent
   * (`UPDATE org_department SET branch_id = ...`) cannot land between this read and the employee
   * insert: PostgreSQL makes that update wait for this transaction. If the reparent committed
   * first, this statement waits for it and then returns the new branch, which is the branch the
   * record is then derived from.
   *
   * The typed client has no `FOR SHARE`, so this is the one raw statement in the service. It is a
   * parameterised template, not string concatenation.
   */
  async function lockDepartment(client, departmentId) {
    const rows = await client.$queryRaw`
      SELECT id, branch_id, is_active, deleted_at
      FROM org_department
      WHERE id = ${departmentId}::uuid
      FOR SHARE
    `

    const [row] = rows ?? []
    if (row === undefined) return null

    return {
      id: row.id,
      branchId: row.branch_id,
      isActive: row.is_active,
      deletedAt: row.deleted_at ?? null,
    }
  }

  /**
   * The last check before commit: the department must still be the one the record was derived
   * from.
   *
   * The row lock above already prevents a reparent from landing, so this is the second line of
   * defence. It exists because the lock is a property of the client, not of this function: a
   * caller that runs without it (the test fake, or a future driver that drops the statement) still
   * fails closed here rather than committing an employee whose branch disagrees with its
   * department. The comparison never substitutes a value: a change is a conflict the caller
   * retries.
   */
  async function assertStructureUnchanged(tx, refs) {
    const department = await tx.department.findUnique({
      where: { id: refs.departmentId },
      select: { id: true, branchId: true, deletedAt: true },
    })

    const changed =
      department === null ||
      department === undefined ||
      department.branchId !== refs.branchId ||
      department.deletedAt !== null

    if (changed) {
      throw new ConflictError('Department changed while the employee was being created; retry')
    }
  }

  /**
   * Resolve the position -> department -> branch chain that defines the new record.
   *
   * BR-03: branch and department come from the position, never from the client.
   *
   * Disclosure (F-A5-02): the scope is established before any outcome is reported. A reference
   * the caller cannot reach answers exactly like one that does not exist, so a scoped caller
   * cannot tell "missing", "soft-deleted", "inactive" and "another branch" apart. Once the target
   * *is* within the caller's scope, its state is reported specifically, because the caller is
   * authorised to know it. A GLOBAL grant reports the detail directly: it can see every target
   * anyway, so the detail reveals nothing it could not already read.
   */
  async function resolveTarget(tx, values, { userId, global, db }) {
    const hidden = () => new ForbiddenError()

    const position = await tx.position.findUnique({
      where: { id: values.positionId },
      select: { id: true, departmentId: true, isActive: true },
    })
    if (position === null || position === undefined) {
      if (global) throw new NotFoundError('Position not found')
      throw hidden()
    }

    const department = await tx.department.findUnique({
      where: { id: position.departmentId },
      select: { id: true, branchId: true, isActive: true, deletedAt: true },
    })
    if (department === null || department === undefined) {
      if (global) throw new NotFoundError('Department of the position not found')
      throw hidden()
    }

    const branch = await tx.branch.findUnique({
      where: { id: department.branchId },
      select: { id: true, isActive: true },
    })
    if (branch === null || branch === undefined) {
      if (global) throw new NotFoundError('Branch of the position not found')
      throw hidden()
    }

    const allowed = await canAccessEmployee(authorization, {
      userId,
      permission: 'employee.create',
      employee: { branchId: branch.id, departmentId: department.id },
      db,
    })
    if (allowed !== true) throw hidden()

    if (department.deletedAt !== null && department.deletedAt !== undefined) {
      throw new NotFoundError('Department of the position not found')
    }
    if (position.isActive !== true) throw new ConflictError('Position is not active')
    if (department.isActive !== true) {
      throw new ConflictError('Department of the position is not active')
    }
    if (branch.isActive !== true) throw new ConflictError('Branch of the position is not active')

    // Hold the department for the rest of the transaction, then confirm it did not move between
    // the decision above and the lock. A move is a conflict, never a silent re-derivation.
    const locked = await lockDepartment(tx, department.id)
    if (locked === null) {
      if (global) throw new NotFoundError('Department of the position not found')
      throw hidden()
    }
    if (locked.branchId !== department.branchId || locked.deletedAt !== null) {
      throw new ConflictError('Department changed while the employee was being created; retry')
    }

    return { branchId: branch.id, departmentId: department.id, positionId: position.id }
  }

  /**
   * Resolve the remaining references once the target is authorised.
   *
   * The employment type and status are organisation-wide dictionaries with no organisational
   * scope, so their specific errors disclose nothing the caller could not already read. The
   * manager is a person and *is* scoped: it needs effective `employee.read` access, which keeps
   * an out-of-scope manager out of both the create request and the response (F-A5-01).
   */
  async function resolveAttributes(tx, values, { userId, global, db }) {
    const employmentType = await tx.employmentType.findUnique({
      where: { id: values.employmentTypeId },
      select: { id: true, isActive: true },
    })
    if (employmentType === null || employmentType === undefined) {
      throw new NotFoundError('Employment type not found')
    }
    if (employmentType.isActive !== true) throw new ConflictError('Employment type is not active')

    const employmentStatus = await tx.employmentStatus.findUnique({
      where: { id: values.employmentStatusId },
      select: { id: true, isActive: true },
    })
    if (employmentStatus === null || employmentStatus === undefined) {
      throw new NotFoundError('Employment status not found')
    }
    if (employmentStatus.isActive !== true) throw new ConflictError('Employment status is not active')

    if (values.managerEmployeeId) {
      const manager = await tx.employee.findFirst({
        where: { id: values.managerEmployeeId, deletedAt: null },
        select: MANAGER_SELECT,
      })

      const visible =
        manager !== null &&
        manager !== undefined &&
        (await canAccessEmployee(authorization, {
          userId,
          permission: 'employee.read',
          employee: manager,
          db,
        }))

      if (visible !== true) {
        // An invisible manager answers like a missing one for a scoped caller; only a GLOBAL
        // grant may be told the record does not exist, because it could read the answer anyway.
        if (global === true && (manager === null || manager === undefined)) {
          throw new NotFoundError('Manager employee not found')
        }
        throw new ForbiddenError()
      }
    }

    if (values.photoAttachmentId) await assertPhotoUsable(tx, values.photoAttachmentId)

    if (values.confirmationDate && values.hireDate) {
      if (values.confirmationDate.getTime() < values.hireDate.getTime()) {
        throw new ValidationError('Validation failed', [
          { field: 'confirmationDate', message: 'must not be before hireDate' },
        ])
      }
    }
  }

  /**
   * Fail-closed rule for the employee photo (F-A5-03).
   *
   * `hr_employee.photo_attachment_id` is a reference to `core_attachment`, and no attachment
   * download route exists in this milestone, so nothing can serve the file yet. The reference is
   * still held to two conditions, so that a future retrieval route inherits a sound set of links:
   *
   * - the attachment must exist and must not be soft-deleted;
   * - it must not be marked confidential. A photo is shown to every caller who may read the
   *   employee, which is a wider audience than a confidential attachment is meant for; refusing
   *   the link now is cheaper than auditing every link later.
   *
   * The response never carries storage metadata: the employee DTO exposes the opaque id only, so
   * a caller cannot learn the provider, the key, the filename or the checksum from this API.
   */
  async function assertPhotoUsable(tx, attachmentId) {
    const attachment = await tx.attachment.findFirst({
      where: { id: attachmentId, deletedAt: null },
      select: { id: true, isConfidential: true },
    })

    if (attachment === null || attachment === undefined) {
      throw new NotFoundError('Photo attachment not found')
    }
    if (attachment.isConfidential === true) {
      throw new ConflictError('Photo attachment is confidential and cannot be used as an employee photo')
    }
  }

  /**
   * BR-06: an employee number is permanent, so it stays reserved after the record is deleted.
   */
  async function assertEmployeeNumberAvailable(tx, employeeNumber, excludeId = null) {
    if (typeof employeeNumber !== 'string' || employeeNumber === '') return

    const existing = await tx.employee.findFirst({
      where: { employeeNumber },
      select: { id: true },
    })

    if (existing !== null && existing !== undefined && existing.id !== excludeId) {
      throw new ConflictError(`Employee number "${employeeNumber}" is already in use`)
    }
  }

  /** BR-06: a work email is unique among live records, matching the partial unique index. */
  async function assertWorkEmailAvailable(tx, workEmail, excludeId = null) {
    if (typeof workEmail !== 'string' || workEmail === '') return

    const existing = await tx.employee.findFirst({
      where: { workEmail, deletedAt: null },
      select: { id: true },
    })

    if (existing !== null && existing !== undefined && existing.id !== excludeId) {
      throw new ConflictError(`Work email "${workEmail}" is already in use`)
    }
  }

  /** The profile read: a soft-deleted record is not reachable by id. */
  async function findLiveEmployee(client, id) {
    const row = await client.employee.findFirst({
      where: { id, deletedAt: null },
      select: EMPLOYEE_SELECT,
    })

    if (row === null || row === undefined) throw new NotFoundError('Employee not found')
    return row
  }

  const api = {
    async list(query = {}, { userId } = {}) {
      const db = getDb()
      const { page, pageSize, skip, take, filters } = parseListQuery(query, {
        filters: EMPLOYEE_LIST_FILTERS,
      })
      const orderBy = parseSortQuery(query, {
        fields: EMPLOYEE_SORT_FIELDS,
        defaultField: 'lastName',
      })

      const scope = await buildEmployeeScopeFilter(authorization, {
        userId,
        permission: 'employee.read',
        db,
      })
      if (scope.granted !== true) throw new ForbiddenError()

      const where = { deletedAt: null }
      for (const field of [
        'branchId',
        'departmentId',
        'positionId',
        'employmentTypeId',
        'employmentStatusId',
        'managerEmployeeId',
        'employeeCategory',
        'isActive',
      ]) {
        if (filters[field] !== undefined) where[field] = filters[field]
      }

      const conditions = []
      const search = searchFilter(filters.q, ['employeeNumber', 'firstName', 'lastName', 'workEmail'])
      if (search !== null) conditions.push({ OR: search.OR })
      if (scope.where !== null) conditions.push(scope.where)
      if (conditions.length > 0) where.AND = conditions

      const [rows, total] = await Promise.all([
        db.employee.findMany({ where, select: EMPLOYEE_SELECT, orderBy, skip, take }),
        db.employee.count({ where }),
      ])

      // Re-check what the query returned: a row outside the resolved scope is dropped rather
      // than trusted, even though the filter above should already have excluded it.
      const visible = rows.filter((row) =>
        isRowWithinScope(row, { global: scope.global, scope: scope.scope, userId }),
      )

      const labels = await loadLabels(db, visible, {
        canSeeManager: managerVisibility({ userId, db, scope }),
      })

      return {
        data: visible.map((row) => toDirectoryEntry(row, labels)),
        pagination: buildPagination({ page, pageSize }, total),
      }
    },

    async getById(id, { userId } = {}) {
      parseIdParam(id)
      const db = getDb()
      const row = await findLiveEmployee(db, id)

      const allowed = await canAccessEmployee(authorization, {
        userId,
        permission: 'employee.read',
        employee: row,
        db,
      })
      if (allowed !== true) throw new ForbiddenError()

      return toProfile(
        row,
        await loadLabels(db, [row], {
          canSeeManager: managerVisibility({ userId, db }),
        }),
      )
    },

    async create(payload, { userId, ipAddress = null, userAgent = null } = {}) {
      const values = validateEmployeeCreate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {
        // The grant is established before the first reference is read, so no reference outcome
        // reaches a caller who cannot act at all (F-A5-02).
        const grant = await authorization.permissionScopes(userId, 'employee.create', { db: tx })
        if (grant.granted !== true) throw new ForbiddenError()
        const global = (grant.scopes ?? []).some((scope) => scope?.type === SCOPE_TYPE.GLOBAL)

        const refs = await resolveTarget(tx, values, { userId, global, db: tx })
        await resolveAttributes(tx, values, { userId, global, db: tx })

        await assertEmployeeNumberAvailable(tx, values.employeeNumber)
        await assertWorkEmailAvailable(tx, values.workEmail)

        const created = await tx.employee.create({
          data: {
            ...values,
            branchId: refs.branchId,
            departmentId: refs.departmentId,
            isActive: true,
            userId: null,
          },
          select: EMPLOYEE_SELECT,
        })

        // The effective-dated timeline starts at hire (BR-04, `EmploymentChangeType.HIRE`).
        await tx.employmentHistory.create({
          data: {
            employeeId: created.id,
            effectiveFrom: values.hireDate,
            branchId: refs.branchId,
            departmentId: refs.departmentId,
            positionId: refs.positionId,
            employmentTypeId: values.employmentTypeId,
            employmentStatusId: values.employmentStatusId,
            managerEmployeeId: values.managerEmployeeId ?? null,
            changeType: 'HIRE',
            changeReason: 'Initial employment record',
          },
        })

        await audit.record(
          {
            actorType: 'USER',
            actorUserId: userId,
            action: 'CREATE',
            module: AUDIT_MODULE,
            entityType: AUDIT_ENTITY,
            entityId: created.id,
            afterData: auditSnapshot(created),
            changedFields: ['employeeNumber', 'positionId', 'employmentTypeId', 'employmentStatusId'],
            reason: 'Employee record created',
            ipAddress,
            userAgent,
          },
          { db: tx },
        )

        await assertStructureUnchanged(tx, refs)

        return toProfile(
          created,
          await loadLabels(tx, [created], {
            canSeeManager: managerVisibility({ userId, db: tx }),
          }),
        )
      })
    },

    async update(id, payload, { userId, ipAddress = null, userAgent = null } = {}) {
      parseIdParam(id)
      const values = validateEmployeeUpdate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {
        const current = await findLiveEmployee(tx, id)

        const allowed = await canAccessEmployee(authorization, {
          userId,
          permission: 'employee.update',
          employee: current,
          db: tx,
        })
        if (allowed !== true) throw new ForbiddenError()

        const changes = {}
        for (const [field, value] of Object.entries(values)) {
          if (!sameValue(current[field], value)) changes[field] = value
        }

        const canSeeManager = managerVisibility({ userId, db: tx })

        const changedFields = Object.keys(changes)
        if (changedFields.length === 0) {
          return toProfile(current, await loadLabels(tx, [current], { canSeeManager }))
        }

        await assertWorkEmailAvailable(tx, changes.workEmail, id)
        if (changes.photoAttachmentId) await assertPhotoUsable(tx, changes.photoAttachmentId)

        const updated = await tx.employee.update({
          where: { id },
          data: changes,
          select: EMPLOYEE_SELECT,
        })

        await audit.record(
          {
            actorType: 'USER',
            actorUserId: userId,
            action: 'UPDATE',
            module: AUDIT_MODULE,
            entityType: AUDIT_ENTITY,
            entityId: updated.id,
            beforeData: auditSnapshot(current),
            afterData: auditSnapshot(updated),
            changedFields,
            reason: 'Employee profile updated',
            ipAddress,
            userAgent,
          },
          { db: tx },
        )

        return toProfile(updated, await loadLabels(tx, [updated], { canSeeManager }))
      })
    },
  }

  return api
}

export const employeeService = createEmployeeService()
