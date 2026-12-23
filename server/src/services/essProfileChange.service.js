import { canAccessEmployee, buildEmployeeScopeFilter, isRowWithinScope } from '../authorization/employeeScope.js'
import { authorizationService } from './authorization.service.js'
import { createAuditService } from './audit.service.js'
import { NOTIFICATION_CODES, notificationService } from './notification.service.js'
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import {
  ADDRESS_FIELD_KEYS,
  EMERGENCY_CONTACT_FIELD_KEYS,
  PROFILE_CHANGE_FIELDS,
  parseProfileChangeDecision,
  parseProfileChangeId,
  parseProfileChangeListQuery,
  parseProfileChangePayload,
  validateFieldValue,
} from '../validation/profileChange.validation.js'
import { buildPagination } from './query.js'

/**
 * Employee profile change requests (ESS-06).
 *
 * ### The shape of the feature
 *
 * An employee proposes a new value for **one** allowlisted field. The proposal becomes a row in
 * `ess_profile_change_request` with the value the field held at that moment. HR (anyone holding
 * `employee.update` within scope of that employee) approves or rejects it. Approval re-reads the
 * employee, proves the field has not changed since submission, re-validates the proposed value one
 * more time, and only then writes it — inside the same transaction that marks the request approved
 * and writes the audit row.
 *
 * ### Why the employee record is never written by the employee
 *
 * The employee's own endpoint does not write `hr_employee`, `hr_employee_address` or
 * `hr_employee_emergency_contact`. It writes one request row. That is the whole point of the
 * milestone: an approval workflow is the only way a self-service change reaches the record, so a
 * terminated employee, a stale screen or a replayed request cannot alter HR data by itself.
 *
 * ### Identity
 *
 * `employee` is the `req.selfEmployee` row the guard resolved from the session. No method here
 * takes an employee id from a caller, and the HR side takes the *request* id and then proves scope
 * against the employee the request belongs to — an identifier in a path is a locator, never
 * evidence of ownership.
 *
 * ### What is deliberately absent
 *
 * No draft, no withdrawal, no edit of a submitted request, no "request changes" status: ESS-06
 * grants none of them, and a status the workflow cannot produce would be a status a client would
 * ask for and the server would have to refuse. A rejected or approved request is final.
 */

const AUDIT_ENTITY = 'profile_change_request'
const AUDIT_MODULE = 'HR'

const REQUEST_SELECT = Object.freeze({
  id: true,
  employeeId: true,
  fieldKey: true,
  currentValue: true,
  proposedValue: true,
  reason: true,
  status: true,
  submittedAt: true,
  decidedAt: true,
  decidedByUserId: true,
  decisionComment: true,
  appliedAt: true,
})

const REVIEW_SELECT = Object.freeze({
  ...REQUEST_SELECT,
  employee: {
    select: {
      id: true,
      employeeNumber: true,
      firstName: true,
      lastName: true,
      branchId: true,
      departmentId: true,
      userId: true,
    },
  },
})

/** Which part of the profile a field belongs to, so the form can group the fields. */
function addressGroupOf(fieldKey) {
  if (ADDRESS_FIELD_KEYS.includes(fieldKey)) return 'address'
  if (EMERGENCY_CONTACT_FIELD_KEYS.includes(fieldKey)) return 'emergency'
  return 'contact'
}

/** Human label of a field, for a screen or an audit reason. */
export function fieldLabelOf(fieldKey) {
  return PROFILE_CHANGE_FIELDS[fieldKey]?.label ?? 'Unknown field'
}

function isoOrNull(value) {
  if (value === null || value === undefined) return null
  return value instanceof Date ? value.toISOString() : value
}

/** The employee-facing projection. No employee id, no decider id, no column name. */
function toRequest(row) {
  return {
    id: row.id,
    fieldKey: row.fieldKey,
    fieldLabel: fieldLabelOf(row.fieldKey),
    currentValue: row.currentValue,
    proposedValue: row.proposedValue,
    reason: row.reason,
    status: row.status,
    submittedAt: isoOrNull(row.submittedAt),
    decidedAt: isoOrNull(row.decidedAt),
    decisionComment: row.decisionComment ?? null,
    appliedAt: isoOrNull(row.appliedAt),
  }
}

/** The reviewer projection: the same request plus who it belongs to. */
function toReview(row) {
  return {
    ...toRequest(row),
    employee: {
      employeeNumber: row.employee?.employeeNumber ?? null,
      name: [row.employee?.firstName, row.employee?.lastName].filter(Boolean).join(' '),
    },
  }
}

export function createEssProfileChangeService({
  getDb = getPrismaClient,
  auditService = createAuditService(),
  notifications = notificationService,
  authorization = authorizationService,
  now = () => new Date(),
} = {}) {
  /**
   * The live value of one allowlisted field for one employee.
   *
   * Address fields read the primary current address and emergency-contact fields the primary
   * contact; when the employee has neither, the value is `null` and an approval that would need to
   * update a missing row is refused with a clear conflict rather than creating one behind HR's
   * back.
   */
  async function readCurrentValue(db, { employeeId, fieldKey }) {
    const field = PROFILE_CHANGE_FIELDS[fieldKey]
    if (field === undefined) throw new ForbiddenError('That field cannot be requested')

    if (field.entity === 'employee') {
      const employee = await db.employee.findFirst({
        where: { id: employeeId },
        select: { [field.column]: true },
      })
      if (employee === null || employee === undefined) throw new NotFoundError('Employee not found')
      return employee[field.column] ?? null
    }

    if (field.entity === 'address') {
      const address = await db.employeeAddress.findFirst({
        where: { employeeId, addressType: 'CURRENT' },
        select: { [field.column]: true },
      })
      return address === null || address === undefined ? null : (address[field.column] ?? null)
    }

    const contact = await db.employeeEmergencyContact.findFirst({
      where: { employeeId, isPrimary: true },
      select: { [field.column]: true },
    })
    return contact === null || contact === undefined ? null : (contact[field.column] ?? null)
  }

  /** Does this employee already have a row the approval would need to update? */
  async function targetRowExists(db, { employeeId, fieldKey }) {
    const field = PROFILE_CHANGE_FIELDS[fieldKey]

    if (field.entity === 'employee') return true
    if (field.entity === 'address') {
      const address = await db.employeeAddress.findFirst({
        where: { employeeId, addressType: 'CURRENT' },
        select: { id: true },
      })
      return address !== null && address !== undefined
    }

    const contact = await db.employeeEmergencyContact.findFirst({
      where: { employeeId, isPrimary: true },
      select: { id: true },
    })
    return contact !== null && contact !== undefined
  }

  /**
   * Submit one request.
   *
   * Two refusals protect the reviewer's time and the employee's expectations:
   *
   * - the proposed value must differ from the live value (a no-op request can only be rejected);
   * - the employee may hold at most one `PENDING` request per field, so two contradictory proposals
   *   cannot both be approved and the employee always knows which one is outstanding.
   */
  async function submit({ employee, user, payload, ipAddress = null, userAgent = null }) {
    if (employee === null || employee === undefined || typeof employee.id !== 'string') throw new ForbiddenError()
    if (user === null || user === undefined || typeof user.id !== 'string') throw new ForbiddenError()

    const values = parseProfileChangePayload(payload)
    const db = getDb()

    return db.$transaction(async (tx) => {
      const currentValue = await readCurrentValue(tx, { employeeId: employee.id, fieldKey: values.fieldKey })

      if (currentValue === values.proposedValue) {
        throw new ConflictError('The proposed value is already the value on record', {
          fieldKey: values.fieldKey,
        })
      }

      if (!(await targetRowExists(tx, { employeeId: employee.id, fieldKey: values.fieldKey }))) {
        throw new ConflictError(
          'There is nothing on record for this field yet; ask HR to add it before requesting a change',
          { fieldKey: values.fieldKey },
        )
      }

      const outstanding = await tx.profileChangeRequest.findFirst({
        where: { employeeId: employee.id, fieldKey: values.fieldKey, status: 'PENDING' },
        select: { id: true },
      })

      if (outstanding !== null && outstanding !== undefined) {
        throw new ConflictError('A request for this field is already awaiting a decision', {
          requestId: outstanding.id,
        })
      }

      const created = await tx.profileChangeRequest.create({
        data: {
          employeeId: employee.id,
          fieldKey: values.fieldKey,
          currentValue,
          proposedValue: values.proposedValue,
          reason: values.reason,
          status: 'PENDING',
          submittedAt: now(),
        },
        select: REQUEST_SELECT,
      })

      await auditService.record(
        {
          actorType: 'USER',
          actorUserId: user.id,
          action: 'CREATE',
          module: AUDIT_MODULE,
          entityType: AUDIT_ENTITY,
          entityId: created.id,
          afterData: {
            fieldKey: created.fieldKey,
            proposedValue: created.proposedValue,
            currentValue: created.currentValue,
            status: created.status,
          },
          changedFields: ['fieldKey', 'proposedValue', 'status'],
          reason: `Profile change requested: ${fieldLabelOf(created.fieldKey)}`,
          ipAddress,
          userAgent,
        },
        { db: tx },
      )

      await notifications.safeRecord(tx, {
        recipientUserId: user.id,
        code: NOTIFICATION_CODES.PROFILE_CHANGE_SUBMITTED,
        title: 'Profile change request submitted',
        body: `Your request to change ${fieldLabelOf(created.fieldKey).toLowerCase()} is awaiting a decision.`,
        entityId: created.id,
        target: '/employee/profile/change-requests',
      })

      return toRequest(created)
    })
  }

  /** One page of the caller's own requests, newest first. */
  async function listMine({ employee, query = {} }) {
    if (employee === null || employee === undefined || typeof employee.id !== 'string') throw new ForbiddenError()

    const db = getDb()
    const parsed = parseProfileChangeListQuery(query)
    const where = { employeeId: employee.id }
    if (parsed.filters.status !== undefined) where.status = parsed.filters.status
    if (parsed.filters.fieldKey !== undefined) where.fieldKey = parsed.filters.fieldKey

    const total = await db.profileChangeRequest.count({ where })
    const rows = await db.profileChangeRequest.findMany({
      where,
      select: REQUEST_SELECT,
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      skip: parsed.skip,
      take: parsed.take,
    })

    return {
      requests: rows.map(toRequest),
      pagination: {
        ...buildPagination({ page: parsed.page, pageSize: parsed.pageSize }, total),
        hasNextPage: parsed.page * parsed.pageSize < total,
        hasPreviousPage: parsed.page > 1,
      },
    }
  }

  /** One of the caller's own requests. Anybody else's is missing, not forbidden. */
  async function getMine({ employee, id }) {
    if (employee === null || employee === undefined || typeof employee.id !== 'string') throw new ForbiddenError()

    const requestId = parseProfileChangeId(id)
    const db = getDb()

    const row = await db.profileChangeRequest.findFirst({
      where: { id: requestId, employeeId: employee.id },
      select: REQUEST_SELECT,
    })

    if (row === null || row === undefined) throw new NotFoundError('Profile change request not found')

    return toRequest(row)
  }

  /**
   * The reviewer's queue.
   *
   * `employee.update` is the permission that decides who can act on a change request: it is the
   * same grant the employee record itself needs, so nobody can approve a change to a record they
   * could not have edited. The scope filter is applied to the request's employee, and every row is
   * re-checked after the query (`isRowWithinScope`) so a quirk in the query cannot widen the page.
   */
  async function listForReview({ user, query = {} }) {
    if (user === null || user === undefined || typeof user.id !== 'string') throw new ForbiddenError()

    const db = getDb()
    const parsed = parseProfileChangeListQuery(query)
    const scope = await buildEmployeeScopeFilter(authorization, {
      userId: user.id,
      permission: 'employee.update',
      db,
    })

    if (scope.granted !== true) throw new ForbiddenError()

    const where = {}
    if (parsed.filters.status !== undefined) where.status = parsed.filters.status
    if (parsed.filters.fieldKey !== undefined) where.fieldKey = parsed.filters.fieldKey
    if (scope.global !== true) where.employee = scope.where

    const total = await db.profileChangeRequest.count({ where })
    const rows = await db.profileChangeRequest.findMany({
      where,
      select: REVIEW_SELECT,
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      skip: parsed.skip,
      take: parsed.take,
    })

    const visible = rows.filter((row) => isRowWithinScope(row.employee ?? {}, scope))

    return {
      requests: visible.map(toReview),
      pagination: {
        ...buildPagination({ page: parsed.page, pageSize: parsed.pageSize }, total),
        hasNextPage: parsed.page * parsed.pageSize < total,
        hasPreviousPage: parsed.page > 1,
      },
    }
  }

  /** Load a request for a decision and prove the reviewer may act on its employee. */
  async function loadForDecision(db, { user, id }) {
    const requestId = parseProfileChangeId(id)

    const row = await db.profileChangeRequest.findFirst({
      where: { id: requestId },
      select: { ...REVIEW_SELECT, employee: { select: { id: true, branchId: true, departmentId: true, userId: true } } },
    })

    if (row === null || row === undefined) throw new NotFoundError('Profile change request not found')

    // Nobody decides their own request. `employee.update` is a grant, not an exemption: an HR user
    // who is also an employee must not approve their own change, or the review step is decoration.
    if (row.employee?.userId !== null && row.employee?.userId !== undefined && row.employee.userId === user.id) {
      throw new ForbiddenError('A request cannot be decided by the employee who made it')
    }

    const allowed = await canAccessEmployee(authorization, {
      userId: user.id,
      permission: 'employee.update',
      employee: row.employee,
      db,
    })

    if (allowed !== true) throw new ForbiddenError()

    return row
  }

  /**
   * Apply an approved change.
   *
   * Only the allowlisted column moves, only on the row the field belongs to, and only after the
   * stored snapshot agrees with the live value. A disagreement is a `409`, not an overwrite: HR may
   * have corrected the same field while the request waited, and the employee's older value must not
   * replace a newer one.
   */
  async function applyChange(tx, { request, employeeId }) {
    const field = PROFILE_CHANGE_FIELDS[request.fieldKey]
    if (field === undefined) {
      throw new ConflictError('The requested field is no longer supported', { fieldKey: request.fieldKey })
    }

    const liveValue = await readCurrentValue(tx, { employeeId, fieldKey: request.fieldKey })

    if (liveValue !== request.currentValue) {
      throw new ConflictError(
        'The value on record changed after this request was submitted; review the current value and reject or resubmit',
        { fieldKey: request.fieldKey },
      )
    }

    const proposed = validateFieldValue(request.fieldKey, request.proposedValue)

    if (field.entity === 'employee') {
      await tx.employee.update({
        where: { id: employeeId },
        data: { [field.column]: proposed },
        select: { id: true },
      })
      return { entity: 'employee', employeeId }
    }

    if (field.entity === 'address') {
      const address = await tx.employeeAddress.findFirst({
        where: { employeeId, addressType: 'CURRENT' },
        select: { id: true },
      })
      if (address === null || address === undefined) {
        throw new ConflictError('The employee has no current address on record', { fieldKey: request.fieldKey })
      }
      await tx.employeeAddress.update({
        where: { id: address.id },
        data: { [field.column]: proposed },
        select: { id: true },
      })
      return { entity: 'employeeAddress', employeeId, rowId: address.id }
    }

    if (EMERGENCY_CONTACT_FIELD_KEYS.includes(request.fieldKey)) {
      const contact = await tx.employeeEmergencyContact.findFirst({
        where: { employeeId, isPrimary: true },
        select: { id: true },
      })
      if (contact === null || contact === undefined) {
        throw new ConflictError('The employee has no primary emergency contact on record', {
          fieldKey: request.fieldKey,
        })
      }
      await tx.employeeEmergencyContact.update({
        where: { id: contact.id },
        data: { [field.column]: proposed },
        select: { id: true },
      })
      return { entity: 'employeeEmergencyContact', employeeId, rowId: contact.id }
    }

    throw new ConflictError('The requested field is no longer supported', { fieldKey: request.fieldKey })
  }

  /**
   * Approve one request.
   *
   * The row is locked (`FOR UPDATE`) so two reviewers cannot both apply it: the second finds a
   * decided request and gets a `409`. The lock is also what makes the stale-value check meaningful —
   * without it two approvals of different requests for the same field could interleave between the
   * comparison and the write.
   */
  async function approve({ user, id, payload = {}, ipAddress = null, userAgent = null }) {
    if (user === null || user === undefined || typeof user.id !== 'string') throw new ForbiddenError()

    const { comment } = parseProfileChangeDecision(payload)
    const db = getDb()

    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM ess_profile_change_request WHERE id = ${parseProfileChangeId(id)}::uuid FOR UPDATE`

      const request = await loadForDecision(tx, { user, id })

      if (request.status !== 'PENDING') {
        throw new ConflictError('This request has already been decided', { status: request.status })
      }

      const applied = await applyChange(tx, { request, employeeId: request.employee.id })
      const decidedAt = now()

      const updated = await tx.profileChangeRequest.update({
        where: { id: request.id },
        data: {
          status: 'APPROVED',
          decidedAt,
          decidedByUserId: user.id,
          decisionComment: comment,
          appliedAt: decidedAt,
        },
        select: REQUEST_SELECT,
      })

      await auditService.record(
        {
          actorType: 'USER',
          actorUserId: user.id,
          action: 'APPROVE',
          module: AUDIT_MODULE,
          entityType: AUDIT_ENTITY,
          entityId: updated.id,
          beforeData: { fieldKey: request.fieldKey, value: request.currentValue, status: request.status },
          afterData: { fieldKey: updated.fieldKey, value: updated.proposedValue, status: updated.status },
          changedFields: [request.fieldKey, 'status'],
          reason: comment ?? `Profile change approved: ${fieldLabelOf(updated.fieldKey)}`,
          ipAddress,
          userAgent,
        },
        { db: tx },
      )

      await auditService.record(
        {
          actorType: 'USER',
          actorUserId: user.id,
          action: 'UPDATE',
          module: AUDIT_MODULE,
          entityType: applied.entity === 'employee' ? 'employee' : applied.entity,
          entityId: applied.rowId ?? applied.employeeId,
          beforeData: { [request.fieldKey]: request.currentValue },
          afterData: { [request.fieldKey]: updated.proposedValue },
          changedFields: [request.fieldKey],
          reason: `Employee profile field updated from an approved request (${updated.id})`,
          ipAddress,
          userAgent,
        },
        { db: tx },
      )

      if (request.employee?.userId) {
        await notifications.safeRecord(tx, {
          recipientUserId: request.employee.userId,
          code: NOTIFICATION_CODES.PROFILE_CHANGE_APPROVED,
          title: 'Profile change approved',
          body: `Your request to change ${fieldLabelOf(updated.fieldKey).toLowerCase()} was approved and applied.`,
          entityId: updated.id,
          target: '/employee/profile/change-requests',
        })
      }

      return toRequest(updated)
    })
  }

  /** Reject one request. Nothing on the employee record moves. */
  async function reject({ user, id, payload = {}, ipAddress = null, userAgent = null }) {
    if (user === null || user === undefined || typeof user.id !== 'string') throw new ForbiddenError()

    const { comment } = parseProfileChangeDecision(payload)
    const db = getDb()

    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM ess_profile_change_request WHERE id = ${parseProfileChangeId(id)}::uuid FOR UPDATE`

      const request = await loadForDecision(tx, { user, id })

      if (request.status !== 'PENDING') {
        throw new ConflictError('This request has already been decided', { status: request.status })
      }

      const updated = await tx.profileChangeRequest.update({
        where: { id: request.id },
        data: {
          status: 'REJECTED',
          decidedAt: now(),
          decidedByUserId: user.id,
          decisionComment: comment,
          appliedAt: null,
        },
        select: REQUEST_SELECT,
      })

      await auditService.record(
        {
          actorType: 'USER',
          actorUserId: user.id,
          action: 'REJECT',
          module: AUDIT_MODULE,
          entityType: AUDIT_ENTITY,
          entityId: updated.id,
          beforeData: { fieldKey: request.fieldKey, value: request.currentValue, status: request.status },
          afterData: { fieldKey: updated.fieldKey, value: request.currentValue, status: updated.status },
          changedFields: ['status'],
          reason: comment ?? `Profile change rejected: ${fieldLabelOf(updated.fieldKey)}`,
          ipAddress,
          userAgent,
        },
        { db: tx },
      )

      if (request.employee?.userId) {
        await notifications.safeRecord(tx, {
          recipientUserId: request.employee.userId,
          code: NOTIFICATION_CODES.PROFILE_CHANGE_REJECTED,
          title: 'Profile change rejected',
          body: `Your request to change ${fieldLabelOf(updated.fieldKey).toLowerCase()} was rejected. The value on record is unchanged.`,
          entityId: updated.id,
          target: '/employee/profile/change-requests',
        })
      }

      return toRequest(updated)
    })
  }

  /**
   * The field catalogue, for the submission form.
   *
   * It reports which fields the employee currently has a row for, so the screen can offer a change
   * only where a change is possible, and it never exposes a column name.
   */
  async function options({ employee }) {
    if (employee === null || employee === undefined || typeof employee.id !== 'string') throw new ForbiddenError()

    const db = getDb()
    const options = []

    for (const fieldKey of Object.keys(PROFILE_CHANGE_FIELDS)) {
      const currentValue = await readCurrentValue(db, { employeeId: employee.id, fieldKey })
      const hasRow = await targetRowExists(db, { employeeId: employee.id, fieldKey })
      const outstanding = await db.profileChangeRequest.findFirst({
        where: { employeeId: employee.id, fieldKey, status: 'PENDING' },
        select: { id: true },
      })

      options.push({
        fieldKey,
        label: fieldLabelOf(fieldKey),
        currentValue,
        group: addressGroupOf(fieldKey),
        canRequest: hasRow && (outstanding === null || outstanding === undefined),
        pendingRequestId: outstanding?.id ?? null,
      })
    }

    return { fields: options }
  }

  return { submit, listMine, getMine, listForReview, approve, reject, options }
}

export const essProfileChangeService = createEssProfileChangeService()

export default essProfileChangeService
