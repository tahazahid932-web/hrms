import { randomUUID } from 'node:crypto'

/**
 * In-memory stand-in for the Prisma client.
 *
 * PostgreSQL is not available in this environment, so the services are exercised against a
 * small implementation of the query surface they use (`findUnique`, `findFirst`, `findMany`,
 * `count`, `create`, `update`, `updateMany`, `delete`, `$transaction`). The services run
 * unmodified; only the storage is replaced.
 *
 * This is **not** a database integration test. Only the rules listed in `MODEL_CONSTRAINTS`,
 * `MODEL_UNIQUE_KEYS` and `IMMUTABLE_MODELS` are simulated, and they are simulated because a
 * service can violate them by writing in the wrong order. Foreign keys, CHECK constraints that
 * no service can produce, collation, index behaviour and lock semantics remain unverified until
 * the migration is applied to a real PostgreSQL instance.
 */

const COLUMN_DEFAULTS = {
  organization: { isActive: true },
  branch: { isActive: true },
  location: { isBookable: false, isActive: true, deletedAt: null },
  department: { isActive: true, deletedAt: null },
  designation: { isManagerial: false, isActive: true },
  position: { headcount: 1, isApproved: false, isActive: true },
  employmentType: { isContractor: false, isPayrollEligible: true, requiresEndDate: false, isActive: true },
  employmentStatus: { isTerminal: false, isActive: true },
  holiday: { holidayType: 'PUBLIC', branchId: null, isRecurringAnnually: false, isActive: true },
  employmentHistory: { effectiveTo: null, managerEmployeeId: null, approvedByUserId: null, sourceTransferId: null, changeReason: null },
  user: {
    isActive: true,
    isLocked: false,
    failedLoginCount: 0,
    mustChangePassword: false,
    mfaEnabled: false,
    lockedUntil: null,
    lastLoginAt: null,
    passwordChangedAt: null,
    deletedAt: null,
  },
  authSession: { revokedAt: null, revokeReason: null },
  authLoginHistory: { failureReason: null },
  role: { isActive: true, priority: 100, isSystem: false },
  permission: { isSensitive: false },
  rolePermission: { grantedByUserId: null },
  userRoleAssignment: {
    isActive: true,
    branchId: null,
    departmentId: null,
    locationId: null,
    effectiveTo: null,
    assignedByUserId: null,
  },
  shift: { crossesMidnight: false, breakMinutes: 0, graceMinutes: 0, isActive: true },
  workSchedule: { branchId: null, isActive: true },
  workScheduleDay: { shiftId: null, isWorkingDay: true },
  scheduleAssignment: { effectiveTo: null },
  attendanceRecord: {
    shiftId: null,
    scheduledStart: null,
    scheduledEnd: null,
    firstClockInAt: null,
    lastClockOutAt: null,
    workedMinutes: 0,
    breakMinutes: 0,
    lateMinutes: 0,
    earlyDepartureMinutes: 0,
    isCorrected: false,
    remarks: null,
  },
  clockEvent: { attendanceRecordId: null, isManual: false, recordedByUserId: null, ipAddress: null },
  attendanceCorrection: {
    requestedClockIn: null,
    requestedClockOut: null,
    requestedStatus: null,
    status: 'PENDING',
    reviewedByUserId: null,
    reviewedAt: null,
    reviewComment: null,
    appliedAt: null,
  },
  leaveType: {
    requiresDocument: false,
    requiresApproval: true,
    allowHalfDay: false,
    genderRestriction: null,
    maxConsecutiveDays: null,
    isActive: true,
  },
  leavePolicy: {
    version: 1,
    establishmentType: null,
    branchId: null,
    departmentId: null,
    employmentTypeId: null,
    statutoryMinimumDays: null,
    legalVerificationStatus: 'UNDER_REVIEW',
    statutoryNote: null,
    accrualAmount: 0,
    maxBalanceDays: null,
    carryForwardLimitDays: null,
    carryForwardExpiryMonths: null,
    minServiceDays: 0,
    noticeDays: 0,
    maxDaysPerRequest: null,
    allowHalfDay: false,
    requiresDocument: false,
    documentRequiredAfterDays: null,
    effectiveTo: null,
    isActive: true,
    createdByUserId: null,
  },
  employeeAddress: { addressLine2: null, state: null, postalCode: null, isPrimary: false },
  employeeEmergencyContact: { alternatePhone: null, email: null, isPrimary: false },
  employeeLeavePolicy: { effectiveTo: null, overrideReason: null },
  leaveBalance: {
    entitledDays: 0,
    accruedDays: 0,
    carriedForwardDays: 0,
    usedDays: 0,
    pendingDays: 0,
    adjustedDays: 0,
    lastRecalculatedAt: null,
  },
  leaveAccrual: { periodMonth: 0, balanceId: null, note: null, actorUserId: null },
  leaveApplication: {
    leavePolicyId: null,
    isRetrospective: false,
    contactDuringLeave: null,
    handoverToEmployeeId: null,
    status: 'DRAFT',
    approvalRequestId: null,
    documentAttachmentId: null,
    submittedAt: null,
    decidedAt: null,
    decidedByUserId: null,
    decisionComment: null,
    withdrawnAt: null,
    cancelledAt: null,
    cancellationReason: null,
  },
  leaveApplicationDay: { isWorkingDay: true },
  leaveApplicationStatusHistory: { fromStatus: null, actorUserId: null, note: null },
  approvalWorkflow: { version: 1, description: null, isActive: true },
  approvalWorkflowStep: { minApprovals: 1, isOptional: false, slaHours: null, allowDelegation: false },
  approvalRequest: { currentStepSequence: 1, dueAt: null, completedAt: null, subjectSummary: null },
  approvalAction: { comment: null, delegatedToUserId: null },
  approvalDelegation: { effectiveTo: null, isActive: true, revokedAt: null, revokedByUserId: null },
  documentType: { requiresExpiry: false, isMandatory: false, isConfidential: false, isActive: true },
  employeeDocument: {
    documentNumber: null,
    issueDate: null,
    expiryDate: null,
    status: 'PENDING',
    verifiedByUserId: null,
    verifiedAt: null,
    rejectionReason: null,
    isConfidential: false,
    deletedAt: null,
  },
}

/**
 * Fields Prisma accepts in `findUnique({ where })`: the `@id` column and the single-field `@unique`
 * columns of each model. `auth_user.email` is not here on purpose — it is unique only through the
 * partial SQL index `uq_auth_user_email_live` (`WHERE deleted_at IS NULL`), which Prisma does not
 * model, so a real client rejects `findUnique({ where: { email } })` before the query is sent.
 * Enforcing the same rule here keeps the fake from hiding that class of defect.
 *
 * Compound `@@unique` selectors are not modelled; no service uses one.
 */
const UNIQUE_SELECTORS = {
  organization: ['id'],
  branch: ['id'],
  location: ['id'],
  department: ['id'],
  designation: ['id'],
  position: ['id'],
  attachment: ['id', 'storageKey'],
  employee: ['id', 'employeeNumber'],
  employeeAddress: ['id'],
  employeeEmergencyContact: ['id'],
  employmentType: ['id', 'code'],
  employmentStatus: ['id', 'code'],
  holiday: ['id'],
  employmentHistory: ['id'],
  auditLog: ['id'],
  user: ['id'],
  authSession: ['id', 'tokenHash'],
  authLoginHistory: ['id'],
  role: ['id', 'code'],
  permission: ['id', 'code'],
  rolePermission: ['id'],
  userRoleAssignment: ['id'],
  shift: ['id', 'code'],
  workSchedule: ['id', 'code'],
  workScheduleDay: ['id'],
  scheduleAssignment: ['id'],
  attendanceRecord: ['id'],
  clockEvent: ['id'],
  attendanceCorrection: ['id'],
  leaveType: ['id', 'code'],
  leavePolicy: ['id'],
  employeeLeavePolicy: ['id'],
  leaveBalance: ['id'],
  leaveAccrual: ['id'],
  leaveApplication: ['id', 'applicationNumber'],
  leaveAttendanceProjection: ['id'],
  leaveApplicationDay: ['id'],
  leaveApplicationStatusHistory: ['id'],
  approvalWorkflow: ['id'],
  approvalWorkflowStep: ['id'],
  approvalRequest: ['id'],
  approvalAction: ['id'],
  approvalDelegation: ['id'],
  documentType: ['id', 'code'],
  employeeDocument: ['id'],
}

const MODELS = [
  'organization',
  'branch',
  'location',
  'department',
  'designation',
  'position',
  'employmentType',
  'employmentStatus',
  'holiday',
  'employmentHistory',
  'attachment',
  'employee',
  'employeeAddress',
  'employeeEmergencyContact',
  'auditLog',
  'user',
  'authSession',
  'authLoginHistory',
  'role',
  'permission',
  'rolePermission',
  'userRoleAssignment',
  'shift',
  'workSchedule',
  'workScheduleDay',
  'scheduleAssignment',
  'attendanceRecord',
  'clockEvent',
  'attendanceCorrection',
  'leaveType',
  'leavePolicy',
  'employeeLeavePolicy',
  'leaveBalance',
  'leaveAccrual',
  'leaveApplication',
  'leaveApplicationDay',
  'leaveApplicationStatusHistory',
  'leaveAttendanceProjection',
  'approvalWorkflow',
  'approvalWorkflowStep',
  'approvalRequest',
  'approvalAction',
  'approvalDelegation',
  'documentType',
  'employeeDocument',
  'notification',
  'notificationPreference',
  'profileChangeRequest',
  'leaveCancellationRequest',
]

/**
 * `submitted_at` is `timestamptz(6)`: six fractional digits, and a JavaScript `Date` holds three.
 *
 * A row may therefore be written with the exact text PostgreSQL would print
 * (`2026-12-21 09:00:00.100001+00`) so a test can represent microseconds the driver cannot hand back.
 * The fake keeps both: `submittedAtExact` is the server's value, `submittedAt` is the `Date` the pg
 * driver returns for it — truncated to milliseconds, because that is what the driver does
 * (`postgres-date` multiplies the fraction by 1000 and `Date.UTC` takes the integer part). A row
 * written with a `Date` gets the text the server would print for that instant, `.123000`.
 *
 * Keeping the two apart is the point: a query that compares the `Date` sees millisecond data, exactly
 * as the real driver would, so the precision defect is reproducible here rather than papered over.
 */
const EXACT_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(?:Z|[+-]00(?::?00)?)$/

function exactTimestampOf(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error('fakeDb: invalid Date for a timestamptz column')
    return `${value.toISOString().replace('T', ' ').replace('Z', '')}000`
  }

  const match = typeof value === 'string' ? EXACT_TIMESTAMP.exec(value) : null

  if (match === null) {
    throw new Error(
      `fakeDb: "${String(value)}" is not a timestamp; pass a Date or exact text like 2026-12-21 09:00:00.100001+00`,
    )
  }

  const [, year, month, day, hour, minute, second, fraction = ''] = match
  const utc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))

  if (Number.isNaN(utc)) throw new Error(`fakeDb: "${value}" is not a real timestamp`)

  const checked = new Date(utc)
  if (
    checked.getUTCFullYear() !== Number(year) ||
    checked.getUTCMonth() + 1 !== Number(month) ||
    checked.getUTCDate() !== Number(day) ||
    checked.getUTCHours() !== Number(hour) ||
    checked.getUTCMinutes() !== Number(minute) ||
    checked.getUTCSeconds() !== Number(second)
  ) {
    throw new Error(`fakeDb: "${value}" is not a real timestamp`)
  }

  return `${year}-${month}-${day} ${hour}:${minute}:${second}.${fraction.padEnd(6, '0')}`
}

/** The `Date` the pg driver returns for a stored timestamp: the same instant, milliseconds only. */
function driverDateOf(exact) {
  return new Date(`${exact.replace(' ', 'T')}Z`.replace(/\.(\d{3})\d{3}Z$/, '.$1Z'))
}

/** The text form a `to_char(… 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` projection returns. */
function exactToIso(exact) {
  return `${exact.replace(' ', 'T')}Z`
}

/** Record both representations of a `leave_application.submitted_at` write. */
function stampExactTimestamp(name, row) {
  if (name !== 'leaveApplication') return
  if (row.submittedAt === undefined || row.submittedAt === null) return

  const exact = exactTimestampOf(row.submittedAt)
  row.submittedAtExact = exact
  row.submittedAt = driverDateOf(exact)
}

/** `submitted_at` alone: the order a query gets when it forgets the tiebreaker. */
function compareSubmittedAt(left, right) {
  if (left.submittedAtExact === right.submittedAtExact) return 0
  return left.submittedAtExact < right.submittedAtExact ? -1 : 1
}

/** `(submitted_at, id)` compared the way PostgreSQL orders it, at stored precision. */
function compareQueueRows(left, right) {
  if (left.submittedAtExact !== right.submittedAtExact) return left.submittedAtExact < right.submittedAtExact ? -1 : 1
  if (left.id === right.id) return 0
  return left.id < right.id ? -1 : 1
}

/** `(submitted_at, id) > (at, id)` — the keyset predicate, evaluated without a `Date`. */
function compareQueueKey(row, after) {
  if (row.submittedAtExact !== after.at) return row.submittedAtExact < after.at ? -1 : 1
  if (row.id === after.id) return 0
  return row.id < after.id ? -1 : 1
}

/**
 * Flatten a tagged-template call whose interpolations may themselves be `Prisma.sql` fragments.
 *
 * The real client splices a nested `Sql` into the statement it is building, numbering the combined
 * parameters in order; the fake has to do the same or the placeholders and the bound values drift
 * apart. A scalar interpolation becomes `?`, which is the marker the statement matchers look for.
 */
function isSqlFragment(value) {
  return value !== null && typeof value === 'object' && Array.isArray(value.strings) && Array.isArray(value.values)
}

function flattenSql(strings, values) {
  // `$queryRaw` accepts either a tagged template or a single composed `Prisma.sql` fragment; both
  // reach here as (strings, values) or (fragment).
  const source = Array.isArray(strings)
    ? { strings, values }
    : isSqlFragment(strings)
      ? { strings: strings.strings, values: strings.values }
      : { strings: [String(strings)], values: [] }
  let text = ''
  const bound = []

  source.strings.forEach((chunk, index) => {
    text += chunk
    if (index >= source.values.length) return

    const value = source.values[index]

    if (isSqlFragment(value)) {
      const nested = flattenSql(value.strings, value.values)
      text += nested.text
      bound.push(...nested.values)
      return
    }

    text += '?'
    bound.push(value)
  })

  return { text, values: bound }
}

/**
 * Order two column values for the range operators. Dates compare by instant, strings
 * lexicographically (which is correct for `YYYY-MM-DD` and for enum-like text), numbers
 * numerically; anything else is a shape the fake refuses to guess at.
 */
function compareValues(left, right) {
  if (left instanceof Date && right instanceof Date) return left.getTime() - right.getTime()
  if (typeof left === 'number' && typeof right === 'number') return left - right
  // PostgreSQL orders false before true, which is what `ORDER BY is_primary DESC` relies on.
  if (typeof left === 'boolean' && typeof right === 'boolean') return Number(left) - Number(right)
  if (typeof left === 'string' && typeof right === 'string') return left < right ? -1 : left > right ? 1 : 0

  throw new Error('fakeDb: unsupported comparison for range operator')
}

/**
 * The to-one relations a query may filter through.
 *
 * Prisma turns `where: { attendanceRecord: { employeeId } }` into a join, so the predicate is
 * evaluated by the database and no related row is ever returned. The fake stores rows without
 * relations, so a filter that names one would otherwise be read as an unknown operator and throw.
 * The map below is the whole of what this fake can resolve: a declared relation, its target model
 * and the foreign key that points at it. Anything else still throws, which is what keeps a query
 * this fake cannot evaluate from passing unexamined.
 */
const RELATIONS = {
  attendanceCorrection: {
    attendanceRecord: { model: 'attendanceRecord', foreignKey: 'attendanceRecordId' },
  },
  leaveCancellationRequest: {
    status: 'PENDING',
    submittedAt: null,
    decidedAt: null,
    decidedByUserId: null,
    decisionComment: null,
    withdrawnAt: null,
  },
  profileChangeRequest: {
    employee: { model: 'employee', foreignKey: 'employeeId' },
  },
  leaveApplication: {
    leaveType: { model: 'leaveType', foreignKey: 'leaveTypeId' },
  },
  leaveCancellationRequest: {
    employee: { model: 'employee', foreignKey: 'employeeId' },
    leaveApplication: { model: 'leaveApplication', foreignKey: 'leaveApplicationId' },
  },
}

function relatedRow(store, model, field, row) {
  const relation = RELATIONS[model]?.[field]
  if (relation === undefined) return { declared: false, row: null }

  const key = row[relation.foreignKey]

  if (key === null || key === undefined) return { declared: true, row: null }

  const related = (store?.[relation.model] ?? []).find((candidate) => candidate.id === key) ?? null
  return { declared: true, row: related }
}

function matches(row, where, context = {}) {
  if (!where) return true

  for (const [key, condition] of Object.entries(where)) {
    if (key === 'OR') {
      if (!condition.some((clause) => matches(row, clause, context))) return false
      continue
    }

    if (key === 'AND') {
      if (!condition.every((clause) => matches(row, clause, context))) return false
      continue
    }

    const relation = relatedRow(context.store, context.model, key, row)

    if (relation.declared === true) {
      // A to-one relation may be filtered with a nested `where` or compared with `null`.
      if (condition === null) {
        if (relation.row !== null) return false
        continue
      }

      if (relation.row === null) return false

      const nested = { ...context, model: RELATIONS[context.model][key].model }
      if (matches(relation.row, condition, nested) !== true) return false
      continue
    }

    const value = row[key] === undefined ? null : row[key]

    if (condition === null) {
      if (value !== null) return false
      continue
    }

    // Prisma compares a `@db.Date` or timestamp column by instant, not by object identity.
    if (value instanceof Date && condition instanceof Date) {
      if (value.getTime() !== condition.getTime()) return false
      continue
    }

    if (typeof condition === 'object') {
      // A single condition may carry several operators (`{ gte, lte }`), so each one is checked;
      // returning early on the first match would silently drop the upper bound of a date range.
      if (Object.hasOwn(condition, 'not') && value === condition.not) return false

      if (Object.hasOwn(condition, 'contains')) {
        const haystack = value === null ? '' : String(value)
        const needle = String(condition.contains)
        const found =
          condition.mode === 'insensitive'
            ? haystack.toLowerCase().includes(needle.toLowerCase())
            : haystack.includes(needle)
        if (!found) return false
      }

      if (Object.hasOwn(condition, 'startsWith')) {
        const haystack = value === null ? '' : String(value)
        const needle = String(condition.startsWith)
        const found =
          condition.mode === 'insensitive'
            ? haystack.toLowerCase().startsWith(needle.toLowerCase())
            : haystack.startsWith(needle)
        if (!found) return false
      }

      if (Object.hasOwn(condition, 'in') && !condition.in.includes(value)) return false
      if (Object.hasOwn(condition, 'gte') && compareValues(value, condition.gte) < 0) return false
      if (Object.hasOwn(condition, 'lte') && compareValues(value, condition.lte) > 0) return false
      if (Object.hasOwn(condition, 'gt') && compareValues(value, condition.gt) <= 0) return false
      if (Object.hasOwn(condition, 'lt') && compareValues(value, condition.lt) >= 0) return false

      const unknown = Object.keys(condition).filter(
        (operator) =>
          !['not', 'contains', 'startsWith', 'in', 'gte', 'lte', 'gt', 'lt', 'mode'].includes(operator),
      )
      if (unknown.length > 0) {
        throw new Error(`fakeDb: unsupported operator on "${key}": ${unknown.join(', ')}`)
      }

      continue
    }

    if (value !== condition) return false
  }

  return true
}

/**
 * The one exclusion constraint that a service can violate by writing in the wrong order.
 *
 * `ex_hr_employment_history_no_overlap` allows one effective period per employee, with an open
 * period (null `effective_to`) running to infinity. It is non-deferrable, so the statement order
 * matters: a successor inserted before its predecessor is closed would overlap it. The fake raises
 * the same class of failure so a service cannot pass here and fail on PostgreSQL.
 */
function assertNoPeriodOverlap(rows, candidate) {
  if (!(candidate.effectiveFrom instanceof Date) || typeof candidate.employeeId !== 'string') {
    return
  }

  const start = candidate.effectiveFrom.getTime()
  const end = candidate.effectiveTo instanceof Date ? candidate.effectiveTo.getTime() : Infinity

  for (const other of rows) {
    if (other === candidate || other.id === candidate.id) continue
    if (other.employeeId !== candidate.employeeId) continue

    const otherStart = other.effectiveFrom.getTime()
    const otherEnd = other.effectiveTo instanceof Date ? other.effectiveTo.getTime() : Infinity

    if (start < otherEnd && otherStart < end) {
      const error = new Error(
        `fakeDb: conflicting key value violates exclusion constraint "ex_hr_employment_history_no_overlap" (employee ${candidate.employeeId})`,
      )
      error.code = '23P01'
      throw error
    }
  }
}

function constraintError(message, code, constraint) {
  const error = new Error(`fakeDb: ${message} (constraint ${constraint})`)
  error.code = code
  error.constraint = constraint
  return error
}

/**
 * `att_schedule_assignment` mirrors `ex_att_schedule_assignment_no_overlap` and its range CHECK.
 * `[)` semantics mean a period ending on a date and the next starting on that date may coexist.
 */
function assertNoScheduleOverlap(rows, candidate) {
  if (!(candidate.effectiveFrom instanceof Date) || typeof candidate.employeeId !== 'string') {
    return
  }

  const start = candidate.effectiveFrom.getTime()
  const end = candidate.effectiveTo instanceof Date ? candidate.effectiveTo.getTime() : Infinity

  if (end < start) {
    throw constraintError('inverted schedule assignment range', '23514', 'chk_att_schedule_assignment_range')
  }

  for (const other of rows) {
    if (other === candidate || other.id === candidate.id) continue
    if (other.employeeId !== candidate.employeeId) continue

    const otherStart = other.effectiveFrom.getTime()
    const otherEnd = other.effectiveTo instanceof Date ? other.effectiveTo.getTime() : Infinity

    if (start < otherEnd && otherStart < end) {
      throw constraintError(
        `conflicting schedule assignment for employee ${candidate.employeeId}`,
        '23P01',
        'ex_att_schedule_assignment_no_overlap',
      )
    }
  }
}

/** The window CHECK: a shift ends after it starts unless it crosses midnight, then before. */
function assertShiftRules(rows, row) {
  const start = new Date(row.startTime).getTime()
  const end = new Date(row.endTime).getTime()

  const valid = row.crossesMidnight === true ? end < start : end > start
  if (!valid) {
    throw constraintError('shift window does not match crosses_midnight', '23514', 'chk_att_shift_window')
  }

  for (const field of ['breakMinutes', 'graceMinutes']) {
    if (!Number.isInteger(row[field]) || row[field] < 0 || row[field] >= 1440) {
      throw constraintError('shift minutes out of range', '23514', 'chk_att_shift_minutes')
    }
  }
}

/** A day row's boolean and its shift reference must agree, and the weekday must be 1..7. */
function assertWorkScheduleDayRules(rows, row) {
  if (!Number.isInteger(row.dayOfWeek) || row.dayOfWeek < 1 || row.dayOfWeek > 7) {
    throw constraintError('day_of_week must be 1..7', '23514', 'chk_att_schedule_day_of_week')
  }

  const hasShift = row.shiftId !== null && row.shiftId !== undefined
  if (row.isWorkingDay !== hasShift) {
    throw constraintError('is_working_day disagrees with shift_id', '23514', 'chk_att_schedule_day_shift')
  }
}

const PUNCHED_STATUSES = new Set(['PRESENT', 'LATE', 'HALF_DAY'])
const UNPUNCHED_STATUSES = new Set(['ABSENT', 'WEEKLY_OFF', 'HOLIDAY', 'ON_LEAVE'])

/**
 * The attendance-record CHECKs. `chk_att_record_punch_count` is the database half of BD-02/BD-03:
 * a forgotten punch is `MISSING_PUNCH` with one punch, and can never be stored as absence.
 */
function assertAttendanceRecordRules(rows, row) {
  for (const field of ['workedMinutes', 'breakMinutes', 'lateMinutes', 'earlyDepartureMinutes']) {
    if (!Number.isInteger(row[field]) || row[field] < 0) {
      throw constraintError(`${field} must be a non-negative integer`, '23514', 'chk_att_record_minutes')
    }
  }

  const punches = [row.firstClockInAt, row.lastClockOutAt].filter(
    (value) => value !== null && value !== undefined,
  ).length

  const expected = row.status === 'MISSING_PUNCH' ? 1 : PUNCHED_STATUSES.has(row.status) ? 2 : UNPUNCHED_STATUSES.has(row.status) ? 0 : null

  if (expected === null) {
    throw new Error(`fakeDb: unknown attendance status ${row.status}`)
  }

  if (punches !== expected) {
    throw constraintError(
      `status ${row.status} cannot carry ${punches} punch(es)`,
      '23514',
      'chk_att_record_punch_count',
    )
  }

  if (
    row.firstClockInAt !== null &&
    row.lastClockOutAt !== null &&
    new Date(row.lastClockOutAt).getTime() < new Date(row.firstClockInAt).getTime()
  ) {
    throw constraintError('clock-out precedes clock-in', '23514', 'chk_att_record_punch_order')
  }

  if (
    row.scheduledStart !== null &&
    row.scheduledEnd !== null &&
    new Date(row.scheduledEnd).getTime() <= new Date(row.scheduledStart).getTime()
  ) {
    throw constraintError('scheduled window is empty or inverted', '23514', 'chk_att_record_scheduled_window')
  }

  // BR-15 / LD-20: the leave reference and the status are an exact pair.
  const onLeave = row.status === 'ON_LEAVE'
  const linked = row.leaveApplicationId !== null && row.leaveApplicationId !== undefined
  if (onLeave !== linked) {
    throw constraintError('ON_LEAVE must mean leave_application_id is set', '23514', 'chk_att_record_leave_link')
  }

  if (onLeave && row.source !== 'SYSTEM') {
    throw constraintError('ON_LEAVE rows are written by the system', '23514', 'chk_att_record_leave_source')
  }
}

/**
 * LD-09: a balance cannot go negative, and the grant/usage counters cannot be negative.
 *
 * `adjustedDays` is the one signed bucket: a downward correction is a negative ledger entry, so the
 * column that sums it must be allowed to go below zero. The derived balance still may not.
 */
function assertLeaveBalanceRules(rows, row) {
  for (const field of ['entitledDays', 'accruedDays', 'carriedForwardDays', 'usedDays', 'pendingDays']) {
    if (Number(row[field]) < 0) {
      throw constraintError(`${field} cannot be negative`, '23514', 'chk_leave_balance_counters')
    }
  }

  const available =
    Number(row.entitledDays) + Number(row.accruedDays) + Number(row.carriedForwardDays) +
    Number(row.adjustedDays) - Number(row.usedDays) - Number(row.pendingDays)

  if (available < 0) {
    throw constraintError('available balance cannot be negative', '23514', 'chk_leave_balance_counters')
  }

  if (!Number.isInteger(row.periodYear) || row.periodYear < 2000 || row.periodYear > 2100) {
    throw constraintError('period year out of range', '23514', 'chk_leave_balance_period')
  }
}

/** LD-05: the ledger entry sign is part of its meaning, and zero is never an entry. */
function assertLeaveAccrualRules(rows, row) {
  const days = Number(row.days)

  if (!Number.isFinite(days) || days === 0) {
    throw constraintError('a ledger entry must move days', '23514', 'chk_leave_accrual_days')
  }

  if (!Number.isInteger(row.periodMonth) || row.periodMonth < 0 || row.periodMonth > 12) {
    throw constraintError('period month out of range', '23514', 'chk_leave_accrual_period')
  }

  if (typeof row.sourceKey !== 'string' || row.sourceKey.trim() === '') {
    throw constraintError('source key is required', '23514', 'chk_leave_accrual_source_key')
  }

  const positive = ['ACCRUAL', 'OPENING', 'CARRY_FORWARD'].includes(row.entryType)
  if (positive && days < 0) {
    throw constraintError(`${row.entryType} must be positive`, '23514', 'chk_leave_accrual_entry_sign')
  }
  if (row.entryType === 'EXPIRY' && days > 0) {
    throw constraintError('EXPIRY must be negative', '23514', 'chk_leave_accrual_entry_sign')
  }
  if (!positive && row.entryType !== 'EXPIRY' && row.entryType !== 'ADJUSTMENT') {
    throw new Error(`fakeDb: unknown ledger entry type ${row.entryType}`)
  }
}

/** The day row's portion and its day count must agree, and a day is never zero. */
function assertLeaveApplicationDayRules(rows, row) {
  const days = Number(row.days)

  if (row.dayPortion === 'FULL' && days !== 1) {
    throw constraintError('a FULL day is one day', '23514', 'chk_leave_application_day_portion')
  }
  if ((row.dayPortion === 'HALF_AM' || row.dayPortion === 'HALF_PM') && days !== 0.5) {
    throw constraintError('a half day is 0.5', '23514', 'chk_leave_application_day_portion')
  }
}

const OCCUPYING_STATUSES = new Set(['SUBMITTED', 'PENDING_APPROVAL', 'APPROVED'])

/**
 * LD-12: the exclusion constraint a service can violate by writing in the wrong order.
 *
 * Only active statuses occupy the calendar; DRAFT is excluded, and a withdrawal or cancellation
 * leaves the predicate, which is what "release the range transactionally" means in the database.
 */
function assertLeaveApplicationRules(rows, row) {
  const start = new Date(row.startDate).getTime()
  const end = new Date(row.endDate).getTime()

  if (end < start) {
    throw constraintError('end date precedes start date', '23514', 'chk_leave_application_range')
  }

  if (Number(row.totalDays) <= 0) {
    throw constraintError('an application must cost at least half a day', '23514', 'chk_leave_application_days')
  }

  if (typeof row.reason !== 'string' || row.reason.trim() === '') {
    throw constraintError('reason is required', '23514', 'chk_leave_application_reason')
  }

  if (row.status === 'PENDING_APPROVAL' && (row.approvalRequestId === null || row.approvalRequestId === undefined)) {
    throw constraintError('PENDING_APPROVAL requires an approval request', '23514', 'chk_leave_application_approval')
  }

  for (const status of ['APPROVED', 'REJECTED']) {
    if (row.status === status && (row.decidedAt == null || row.decidedByUserId == null)) {
      throw constraintError(`${status} requires a decision`, '23514', 'chk_leave_application_approval')
    }
  }

  if (row.status === 'WITHDRAWN' && row.withdrawnAt == null) {
    throw constraintError('WITHDRAWN requires withdrawn_at', '23514', 'chk_leave_application_approval')
  }

  if (row.status === 'CANCELLED') {
    const reason = row.cancellationReason
    if (row.cancelledAt == null || typeof reason !== 'string' || reason.trim() === '') {
      throw constraintError('CANCELLED requires a time and a reason', '23514', 'chk_leave_application_approval')
    }
  }

  if (!OCCUPYING_STATUSES.has(row.status)) return

  for (const other of rows) {
    if (other.id === row.id) continue
    if (other.employeeId !== row.employeeId) continue
    if (!OCCUPYING_STATUSES.has(other.status)) continue

    const otherStart = new Date(other.startDate).getTime()
    const otherEnd = new Date(other.endDate).getTime()

    if (start <= otherEnd && otherStart <= end) {
      throw constraintError(
        `overlapping leave for employee ${row.employeeId}`,
        '23P01',
        'ex_leave_application_no_overlap',
      )
    }
  }
}

/** D-07: a policy version's effective range cannot run backwards. */
function assertLeavePolicyRules(rows, row) {
  if (row.effectiveTo != null && new Date(row.effectiveTo).getTime() < new Date(row.effectiveFrom).getTime()) {
    throw constraintError('effective range is inverted', '23514', 'chk_leave_policy_range')
  }

  // LM-R4 §7.6: "verified" is a claim about a document, so it must carry the document, the person and
  // the figure. LM-R5-A adds that the figure must be positive and covered by the grant: a verified
  // floor above the company entitlement would grant less than the minimum it asserts.
  if (
    row.legalVerificationStatus === 'VERIFIED' &&
    (row.legalVerifiedAt == null ||
      row.legalVerifiedByUserId == null ||
      row.legalReference == null ||
      row.statutoryMinimumDays == null)
  ) {
    throw constraintError(
      'a verified policy carries its figure, reference and verifier',
      '23514',
      'chk_leave_policy_verification',
    )
  }

  if (
    row.legalVerificationStatus === 'VERIFIED' &&
    row.statutoryMinimumDays != null &&
    (Number(row.statutoryMinimumDays) <= 0 || Number(row.statutoryMinimumDays) > Number(row.annualEntitlementDays))
  ) {
    throw constraintError(
      'a verified floor is positive and no larger than the grant',
      '23514',
      'chk_leave_policy_verified_figure',
    )
  }

  // LM-R5-A: both figure-less states — "not assessed" and "assessed as no floor" — carry no figure.
  if (
    (row.legalVerificationStatus === 'NOT_APPLICABLE' || row.legalVerificationStatus === 'UNDER_REVIEW') &&
    row.statutoryMinimumDays != null
  ) {
    throw constraintError(
      `${row.legalVerificationStatus} means no statutory figure is on the row`,
      '23514',
      'chk_leave_policy_no_figure_states',
    )
  }

  if (
    row.legalVerificationStatus === 'PENDING_VERIFICATION' &&
    (row.statutoryMinimumDays == null || Number(row.statutoryMinimumDays) <= 0)
  ) {
    throw constraintError(
      'a claimed statutory figure is positive and present',
      '23514',
      'chk_leave_policy_pending_has_figure',
    )
  }
}

/**
 * The correction CHECKs: `APPROVED` implies `applied_at` (BD-11), a decision carries a reviewer,
 * a request asks for something, and a reason is mandatory.
 */
function assertAttendanceCorrectionRules(rows, row) {
  if (typeof row.reason !== 'string' || row.reason.trim() === '') {
    throw constraintError('reason is required', '23514', 'chk_att_correction_reason')
  }

  const approved = row.status === 'APPROVED'
  const applied = row.appliedAt !== null && row.appliedAt !== undefined
  if (approved !== applied) {
    throw constraintError('APPROVED must mean applied_at is set', '23514', 'chk_att_correction_applied')
  }

  const decided = row.status === 'APPROVED' || row.status === 'REJECTED'
  const reviewed = row.reviewedAt != null && row.reviewedByUserId != null
  if (decided !== reviewed) {
    throw constraintError('a decision requires a reviewer', '23514', 'chk_att_correction_review')
  }

  const requested = [row.requestedClockIn, row.requestedClockOut, row.requestedStatus].filter(
    (value) => value !== null && value !== undefined,
  ).length
  if (requested === 0) {
    throw constraintError('a correction must request a change', '23514', 'chk_att_correction_request')
  }
}

const MODEL_CONSTRAINTS = {
  employmentHistory: assertNoPeriodOverlap,
  shift: assertShiftRules,
  workScheduleDay: assertWorkScheduleDayRules,
  scheduleAssignment: assertNoScheduleOverlap,
  attendanceRecord: assertAttendanceRecordRules,
  attendanceCorrection: assertAttendanceCorrectionRules,
  leavePolicy: assertLeavePolicyRules,
  leaveBalance: assertLeaveBalanceRules,
  leaveAccrual: assertLeaveAccrualRules,
  leaveApplication: assertLeaveApplicationRules,
  leaveApplicationDay: assertLeaveApplicationDayRules,
}

/** Compound unique keys the foundation relies on. Single-column `@unique` is in UNIQUE_SELECTORS. */
const MODEL_UNIQUE_KEYS = {
  shift: [['code']],
  workSchedule: [['code']],
  workScheduleDay: [['workScheduleId', 'dayOfWeek']],
  attendanceRecord: [['employeeId', 'workDate']],
  clockEvent: [['employeeId', 'eventType', 'occurredAt']],
  leaveType: [['code']],
  leavePolicy: [['code', 'version']],
  employeeLeavePolicy: [['employeeId', 'leavePolicyId', 'effectiveFrom']],
  leaveBalance: [['employeeId', 'leaveTypeId', 'periodYear']],
  leaveAccrual: [['employeeId', 'leaveTypeId', 'periodYear', 'periodMonth', 'entryType', 'sourceKey']],
  leaveApplicationDay: [['leaveApplicationId', 'leaveDate']],
  leaveAttendanceProjection: [['attendanceRecordId', 'leaveApplicationId']],
  approvalWorkflow: [['code', 'version']],
  approvalWorkflowStep: [['workflowId', 'sequence']],
}

function sameValue(left, right) {
  if (left instanceof Date && right instanceof Date) return left.getTime() === right.getTime()
  return left === right
}

function assertUnique(name, rows, candidate) {
  const keys = MODEL_UNIQUE_KEYS[name]
  if (keys === undefined) return

  for (const key of keys) {
    const clash = rows.some(
      (other) =>
        other !== candidate &&
        other.id !== candidate.id &&
        key.every((field) => sameValue(other[field] ?? null, candidate[field] ?? null)),
    )

    if (clash) {
      const error = constraintError(
        `unique violation on ${name}(${key.join(', ')})`,
        'P2002',
        `${name}_${key.join('_')}_key`,
      )

      // PostgreSQL reports the index columns (snake_case), which is what a retry has to match.
      error.meta = { target: key.map((field) => field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)) }

      throw error
    }
  }
}

/** Simulates the append-only trigger on `att_clock_event`. */
const IMMUTABLE_MODELS = new Set(['clockEvent', 'leaveAccrual', 'leaveApplicationStatusHistory'])

function assertMutable(name, operation) {
  if (IMMUTABLE_MODELS.has(name) !== true) return

  const constraint = name === 'leaveAccrual'
    ? 'trg_leave_accrual_immutable'
    : name === 'leaveApplicationStatusHistory'
      ? 'trg_leave_status_history_immutable'
      : 'trg_att_clock_event_immutable'

  throw constraintError(`${name} is append-only: ${operation} is not permitted`, '23514', constraint)
}

function sortRows(rows, orderBy) {
  if (!orderBy) return rows

  const clauses = Array.isArray(orderBy) ? orderBy : [orderBy]

  return [...rows].sort((left, right) => {
    for (const clause of clauses) {
      for (const [field, direction] of Object.entries(clause)) {
        const a = left[field]
        const b = right[field]

        let comparison
        if (a === null || a === undefined) comparison = b === null || b === undefined ? 0 : -1
        else if (b === null || b === undefined) comparison = 1
        else comparison = compareValues(a, b)

        // Ties must fall through to the next clause, the way PostgreSQL evaluates a multi-key ORDER BY.
        // Comparing with `===` skipped a second key whenever two equal instants were distinct `Date`
        // objects, which made a `(submittedAt, id)` order look unsorted.
        if (comparison === 0) continue

        return direction === 'desc' ? -comparison : comparison
      }
    }
    return 0
  })
}

function assertUniqueSelector(name, where) {
  const allowed = UNIQUE_SELECTORS[name] ?? ['id']
  const keys = Object.keys(where ?? {})

  if (keys.length === 1 && allowed.includes(keys[0])) return

  throw new Error(
    `fakeDb: ${name}.findUnique() received where {${keys.join(', ')}}; Prisma accepts only a unique ` +
      `selector here (${allowed.join(', ')}). Use findFirst for a non-unique filter.`,
  )
}

/**
 * Apply a Prisma `select` to a stored row.
 *
 * A real client returns only the selected columns, so a service that forgets a column in its
 * `select` gets `undefined` in production. Without this the fake would hand back the whole row and
 * hide the mistake.
 *
 * A declared to-one relation (see `RELATIONS`) is projected too, because a service that reads
 * `request.employee.employeeNumber` must be given the same nested shape the real client returns.
 * An undeclared relation is still passed through untouched, so a query this fake cannot evaluate
 * fails loudly instead of looking correct.
 */
function project(row, select, context = undefined) {
  if (select === undefined || select === null) return row

  const projected = {}
  for (const [field, inclusion] of Object.entries(select)) {
    if (inclusion === false) continue

    const relation = context === undefined ? undefined : RELATIONS[context.model]?.[field]

    if (relation !== undefined) {
      const related = relatedRow(context.store, context.model, field, row).row
      projected[field] =
        related === null
          ? null
          : project(
              structuredClone(related),
              typeof inclusion === 'object' && inclusion !== null && inclusion.select !== undefined
                ? inclusion.select
                : undefined,
              { model: relation.model, store: context.store, journal: context.journal },
            )
      continue
    }

    if (row[field] === undefined) continue
    projected[field] = row[field]
  }
  return projected
}

/**
 * `context` carries the store a relation filter is resolved against, and the journal every read is
 * recorded in. The journal is what lets a test state a bound as a fact — "this call read at most
 * one attendance record" — instead of restating the query the service happens to issue.
 */
function createDelegate(name, rows, hooks, context = {}) {
  const defaults = COLUMN_DEFAULTS[name] ?? {}
  const scope = { store: context.store, model: name }
  const journal = context.journal ?? []

  const record = (operation, { where, take, read }) => {
    journal.push({ model: name, operation, where: where ?? null, take: take ?? null, read })
  }

  const selectMatching = (where) => rows.filter((candidate) => matches(candidate, where, scope))

  return {
    async findUnique({ where, select } = {}) {
      assertUniqueSelector(name, where)

      const row = rows.find((candidate) => matches(candidate, where, scope))
      record('findUnique', { where, read: row ? 1 : 0 })
      return row ? project(structuredClone(row), select, scope) : null
    },

    async findFirst({ where, orderBy, select } = {}) {
      const candidates = selectMatching(where)
      const [row] = sortRows(candidates, orderBy)
      record('findFirst', { where, read: row ? 1 : 0 })
      return row ? project(structuredClone(row), select, scope) : null
    },

    async findMany({ where, orderBy, skip = 0, take, select } = {}) {
      const selected = sortRows(selectMatching(where), orderBy)
      const paged = take === undefined ? selected.slice(skip) : selected.slice(skip, skip + take)
      record('findMany', { where, take, read: paged.length })
      return paged.map((row) => project(structuredClone(row), select, scope))
    },

    async count({ where } = {}) {
      const counted = selectMatching(where).length
      record('count', { where, read: counted })
      return counted
    },

    async createMany({ data, skipDuplicates = false } = {}) {
      const rowsToCreate = Array.isArray(data) ? data : [data]
      let count = 0

      for (const entry of rowsToCreate) {
        const row = {
          id: entry.id ?? randomUUID(),
          ...defaults,
          ...entry,
          createdAt: entry.createdAt ?? new Date(),
          updatedAt: entry.updatedAt ?? new Date(),
        }

        stampExactTimestamp(name, row)
        hooks.beforeCreate[name]?.(row)
        MODEL_CONSTRAINTS[name]?.(rows, row)

        try {
          assertUnique(name, rows, row)
        } catch (error) {
          if (skipDuplicates === true && error.code === 'P2002') continue
          throw error
        }

        rows.push(row)
        count += 1
      }

      return { count }
    },

    async create({ data, select }) {
      const row = {
        id: data.id ?? randomUUID(),
        ...defaults,
        ...data,
        createdAt: data.createdAt ?? new Date(),
        updatedAt: data.updatedAt ?? new Date(),
      }
      stampExactTimestamp(name, row)
      hooks.beforeCreate[name]?.(row)
      MODEL_CONSTRAINTS[name]?.(rows, row)
      assertUnique(name, rows, row)
      rows.push(row)
      return project(structuredClone(row), select, scope)
    },

    async updateMany({ where, data }) {
      assertMutable(name, 'UPDATE')

      const targets = selectMatching(where)

      for (const row of targets) {
        for (const [field, value] of Object.entries(data)) {
          if (value !== undefined) row[field] = value
        }
        stampExactTimestamp(name, row)
        row.updatedAt = new Date()
      }

      return { count: targets.length }
    },

    async update({ where, data, select }) {
      assertMutable(name, 'UPDATE')

      const row = rows.find((candidate) => matches(candidate, where))
      if (!row) {
        const error = new Error('Record to update not found')
        error.code = 'P2025'
        throw error
      }

      const merged = { ...row }
      for (const [field, value] of Object.entries(data)) {
        if (value !== undefined) merged[field] = value
      }
      MODEL_CONSTRAINTS[name]?.(rows, merged)
      assertUnique(name, rows, merged)

      for (const [field, value] of Object.entries(data)) {
        if (value !== undefined) row[field] = value
      }
      stampExactTimestamp(name, row)
      row.updatedAt = new Date()

      return project(structuredClone(row), select, scope)
    },

    async deleteMany({ where }) {
      assertMutable(name, 'DELETE')

      const before = rows.length
      const kept = rows.filter((candidate) => !matches(candidate, where, scope))
      rows.length = 0
      rows.push(...kept)

      return { count: before - kept.length }
    },

    async delete({ where }) {
      assertMutable(name, 'DELETE')

      const index = rows.findIndex((candidate) => matches(candidate, where, scope))
      if (index === -1) {
        const error = new Error('Record to delete does not exist')
        error.code = 'P2025'
        throw error
      }

      const [removed] = rows.splice(index, 1)
      return structuredClone(removed)
    },
  }
}

/**
 * @param {{ seed?: Record<string, object[]> }} [options]
 * @returns {object} a Prisma-shaped object plus test helpers (`$store`, `transactionCount`)
 */
export function createFakeDb({ seed = {} } = {}) {
  const store = {}
  const db = {}
  let transactionCount = 0

  /**
   * Write hooks, for tests that need to act at a precise moment inside a transaction — for
   * example reparenting a department between the reference resolution and the employee insert.
   * `beforeCreate.<model>` runs immediately before a row is stored.
   */
  const hooks = { beforeCreate: {} }

  /**
   * Every read the fake serves, in order.
   *
   * `read` is the number of rows the operation handed back (for `count`, the count). A test can
   * therefore assert a bound on what a service reads without restating its query, and a query that
   * grows back into a full scan shows up as a row count rather than as a review comment.
   */
  const journal = []

  for (const name of MODELS) {
    store[name] = (seed[name] ?? []).map((row) => {
      const seeded = { ...(COLUMN_DEFAULTS[name] ?? {}), ...row }
      stampExactTimestamp(name, seeded)
      return seeded
    })
    db[name] = createDelegate(name, store[name], hooks, { store, journal })
  }

  /**
   * Run `callback` and undo its writes when it throws, so a caller that fails inside a
   * transaction observes the same rollback PostgreSQL would perform. Rows are snapshotted
   * shallowly: a nested object mutated in place would not be restored.
   */
  db.$transaction = async (callback) => {
    transactionCount += 1

    const snapshot = {}
    for (const name of MODELS) {
      snapshot[name] = store[name].map((row) => ({ ...row }))
    }

    try {
      return await callback(db)
    } catch (error) {
      for (const name of MODELS) {
        store[name].splice(0, store[name].length, ...snapshot[name])
      }
      throw error
    }
  }

  /**
   * The raw statements the fake understands.
   *
   * `$queryRaw` exists for the locking statements the services issue: the `FOR SHARE` lock on a
   * department row during employee creation, and the `FOR UPDATE` lock on an employee or leave
   * application row during a state change. The fake returns the current row and records the call, so
   * a test can assert that the lock is issued and against which row. It does not model blocking: that
   * another transaction waits for the lock is a PostgreSQL guarantee, not something this fake can show.
   * Any other raw statement throws rather than guessing.
   */
  const rawCalls = []
  const statements = [
    {
      /**
       * The approval queue page (LM-R5.2).
       *
       * The page is read with raw SQL because the keyset predicate has to compare `submitted_at` at
       * its stored precision: a `Date` parameter would truncate the microseconds the cursor carries.
       * This implements exactly the fragments the service composes — the status, the nullable
       * employee scope, the tuple comparison, `ORDER BY submitted_at, id` and `LIMIT` — and nothing
       * else, so a query that grows a new predicate fails here instead of passing unexamined.
       */
      name: 'leave application queue page',
      matches: (sql) =>
        /FROM\s+leave_application/i.test(sql) &&
        // The projection must print microseconds. A format with three digits would silently truncate
        // the cursor, so it is not a shape this fake accepts.
        /to_char\s*\(\s*submitted_at[^)]*HH24:MI:SS\.US"Z"'\s*\)/i.test(sql) &&
        /ORDER\s+BY\s+submitted_at\s+ASC/i.test(sql),
      run: (values, sql) => {
        const scoped = /employee_id\s*=\s*ANY/i.test(sql)
        const keysetMatch = /\(\s*submitted_at\s*,\s*id\s*\)\s*(>=?)/i.exec(sql)
        const keyset = keysetMatch !== null
        const inclusive = keyset === true && keysetMatch[1] === '>='
        // The tiebreaker has to be in the ORDER BY, or equal timestamps fall back to insertion order.
        const orderedById = /ORDER\s+BY\s+submitted_at\s+ASC\s*,\s*id\s+ASC/i.test(sql)

        if (keyset === false && /\(\s*submitted_at\s*,\s*id\s*\)/i.test(sql)) {
          throw new Error('fakeDb: the queue keyset must compare (submitted_at, id)')
        }

        let index = 0
        const scopeText = scoped ? values[index++] : null
        const cursorAt = keyset ? values[index++] : null
        const cursorId = keyset ? values[index++] : null
        const limit = values[index++]

        if (index !== values.length) {
          throw new Error(`fakeDb: the queue page binds ${values.length} values, ${index} were read`)
        }

        const scope = scopeText === null || scopeText === undefined ? null : String(scopeText).split(',')
        const after = cursorAt === null || cursorAt === undefined
          ? null
          : { at: exactTimestampOf(String(cursorAt)), id: String(cursorId) }

        return store.leaveApplication
          .filter((row) => row.status === 'PENDING_APPROVAL')
          .filter((row) => row.submittedAt !== null && row.submittedAt !== undefined)
          .filter((row) => scope === null || scope.includes(row.employeeId))
          .filter((row) => after === null || compareQueueKey(row, after) >= (inclusive ? 0 : 1))
          .sort((left, right) => (orderedById ? compareQueueRows(left, right) : compareSubmittedAt(left, right)))
          .slice(0, Number(limit))
          .map((row) => ({ id: row.id, submittedAtExact: exactToIso(row.submittedAtExact) }))
      },
    },
    {
      name: 'department FOR SHARE',
      matches: (sql) => /FROM\s+org_department/i.test(sql) && /FOR\s+SHARE/i.test(sql),
      run: (values) => {
        const [id] = values
        const row = store.department.find((candidate) => candidate.id === id)
        if (row === undefined) return []

        return [
          {
            id: row.id,
            branch_id: row.branchId,
            is_active: row.isActive ?? true,
            deleted_at: row.deletedAt ?? null,
          },
        ]
      },
    },
    {
      name: 'leave application FOR UPDATE',
      matches: (sql) => /FROM\s+leave_application/i.test(sql) && /FOR\s+UPDATE/i.test(sql),
      run: (values) => {
        const [id] = values
        const row = store.leaveApplication.find((candidate) => candidate.id === id)
        return row === undefined ? [] : [{ id: row.id }]
      },
    },
    {
      name: 'profile change request FOR UPDATE',
      matches: (sql) => /FROM\s+ess_profile_change_request/i.test(sql) && /FOR\s+UPDATE/i.test(sql),
      run: (values) => {
        const [id] = values
        const row = store.profileChangeRequest.find((candidate) => candidate.id === id)
        return row === undefined ? [] : [{ id: row.id }]
      },
    },
    {
      name: 'leave cancellation request FOR UPDATE',
      matches: (sql) => /FROM\s+ess_leave_cancellation_request/i.test(sql) && /FOR\s+UPDATE/i.test(sql),
      run: (values) => {
        const [id] = values
        const row = store.leaveCancellationRequest.find((candidate) => candidate.id === id)
        return row === undefined ? [] : [{ id: row.id }]
      },
    },
    {
      name: 'employee FOR UPDATE',
      matches: (sql) => /FROM\s+hr_employee/i.test(sql) && /FOR\s+UPDATE/i.test(sql),
      run: (values) => {
        const [id] = values
        const row = store.employee.find((candidate) => candidate.id === id)
        return row === undefined ? [] : [{ id: row.id }]
      },
    },
  ]

  /**
   * PostgreSQL refuses `uuid = text`: the two types have no implicit comparison operator. Whether a
   * bound parameter is `text` or an unspecified literal that the server infers as `uuid` depends on
   * the driver, and the driver is not part of this test double. This fake models the strict binding
   * mode, in which every `id = $n` predicate must name its type, so a lock statement that drops its
   * `::uuid` cast fails here instead of passing silently. The cast is correct in both binding modes.
   */
  function assertTypedUuidPredicate(sql) {
    const untyped = /\bid\s*=\s*\?(?!\s*::\s*uuid)/i.test(sql)

    if (!untyped) return

    const error = new Error(
      `fakeDb: operator does not exist: uuid = text (42883) in raw statement "${sql.replace(/\s+/g, ' ').trim()}"; bind the id with ::uuid`,
    )
    error.code = '42883'
    throw error
  }

  db.$queryRaw = async (strings, ...values) => {
    const { text: sql, values: bound } = flattenSql(strings, values)
    assertTypedUuidPredicate(sql)
    const statement = statements.find((candidate) => candidate.matches(sql))
    if (statement === undefined) {
      throw new Error(`fakeDb: unsupported raw statement: ${sql.replace(/\s+/g, ' ').trim()}`)
    }

    rawCalls.push({ statement: statement.name, values: bound })
    return statement.run(bound, sql)
  }

  Object.defineProperty(db, 'transactionCount', { get: () => transactionCount })
  Object.defineProperty(db, 'rawQueries', { get: () => rawCalls })
  Object.defineProperty(db, 'queries', { get: () => journal })
  db.$store = store
  db.$hooks = hooks

  return db
}
