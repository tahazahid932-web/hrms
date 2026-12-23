import { businessDatePart, formatBusinessDate, formatDays, formatInstant } from '../../lib/format.js'
import { displayName, fullName } from '../employees/viewModel.js'

/**
 * A day amount from the API, which sends decimals as strings (`"1.75"`) because they are `DECIMAL`
 * columns. `formatDays` takes a number and renders `—` for anything else, so the conversion happens
 * once, here, rather than in every column that shows a day count.
 */
function dayCount(value) {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * The leave module's vocabulary: statuses, tones, units, accrual frequencies and the row shapes the
 * screens draw.
 *
 * The codes are the server's enums, copied rather than invented. A screen that renamed a status would
 * disagree with the API and with the notification an employee receives.
 */

/** `leave_application.status`. */
export const APPLICATION_STATUSES = Object.freeze([
  'DRAFT',
  'SUBMITTED',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'WITHDRAWN',
])

export const APPLICATION_STATUS_LABELS = Object.freeze({
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  PENDING_APPROVAL: 'Awaiting approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  WITHDRAWN: 'Withdrawn',
})

const APPLICATION_STATUS_TONES = Object.freeze({
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  PENDING_APPROVAL: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
  WITHDRAWN: 'neutral',
})

/** The states a decision can still change; everything else is terminal. */
export const OPEN_STATUSES = Object.freeze(['DRAFT', 'SUBMITTED', 'PENDING_APPROVAL'])

export const LEAVE_UNITS = Object.freeze({
  WORKING_DAY: 'Working days',
  CALENDAR_DAY: 'Calendar days',
})

export const ACCRUAL_FREQUENCIES = Object.freeze(['NONE', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'])

export const ACCRUAL_FREQUENCY_LABELS = Object.freeze({
  NONE: 'No accrual',
  MONTHLY: 'Monthly',
  QUARTERLY: 'Quarterly',
  HALF_YEARLY: 'Half-yearly',
  YEARLY: 'Yearly',
})

export const LEGAL_VERIFICATION_LABELS = Object.freeze({
  UNDER_REVIEW: 'Under review',
  PENDING_VERIFICATION: 'Awaiting verification',
  VERIFIED: 'Verified',
  NOT_APPLICABLE: 'Not applicable',
})

const LEGAL_VERIFICATION_TONES = Object.freeze({
  UNDER_REVIEW: 'warning',
  PENDING_VERIFICATION: 'warning',
  VERIFIED: 'success',
  NOT_APPLICABLE: 'neutral',
})

export const LEDGER_ENTRY_LABELS = Object.freeze({
  ACCRUAL: 'Accrual',
  OPENING: 'Opening balance',
  CARRY_FORWARD: 'Carried forward',
  EXPIRY: 'Expired',
  ADJUSTMENT: 'Adjustment',
})

export const CANCELLATION_STATUS_LABELS = Object.freeze({
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
})

const CANCELLATION_STATUS_TONES = Object.freeze({
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  WITHDRAWN: 'neutral',
})

/** The four decisions an approver can record, as the API names them. */
export const DECISIONS = Object.freeze({
  APPROVE: 'approve',
  REJECT: 'reject',
  REQUEST_CHANGES: 'request-changes',
})

export const DECISION_LABELS = Object.freeze({
  [DECISIONS.APPROVE]: 'Approve',
  [DECISIONS.REJECT]: 'Reject',
  [DECISIONS.REQUEST_CHANGES]: 'Return for changes',
})

/** A status label, or the raw code when the server sends one this build does not know. */
export function applicationStatusLabel(status) {
  if (typeof status !== 'string' || status === '') return null
  return APPLICATION_STATUS_LABELS[status] ?? status.replace(/_/g, ' ').toLowerCase()
}

export function applicationStatusTone(status) {
  return APPLICATION_STATUS_TONES[status] ?? 'neutral'
}

export function statusOptions({ anyLabel = 'Any status' } = {}) {
  return [
    { value: '', label: anyLabel },
    ...APPLICATION_STATUSES.map((status) => ({ value: status, label: APPLICATION_STATUS_LABELS[status] })),
  ]
}

export function legalVerificationLabel(status) {
  if (typeof status !== 'string' || status === '') return null
  return LEGAL_VERIFICATION_LABELS[status] ?? status
}

export function legalVerificationTone(status) {
  return LEGAL_VERIFICATION_TONES[status] ?? 'neutral'
}

export function cancellationStatusLabel(status) {
  return CANCELLATION_STATUS_LABELS[status] ?? status ?? null
}

export function cancellationStatusTone(status) {
  return CANCELLATION_STATUS_TONES[status] ?? 'neutral'
}

export function unitLabel(unit) {
  return LEAVE_UNITS[unit] ?? unit ?? null
}

export function accrualFrequencyLabel(frequency) {
  return ACCRUAL_FREQUENCY_LABELS[frequency] ?? frequency ?? null
}

export function ledgerEntryLabel(entryType) {
  return LEDGER_ENTRY_LABELS[entryType] ?? entryType ?? null
}

/** `18 Dec 2026 – 22 Dec 2026`, or the one date when the request is a single day. */
export function describeDateRange(row) {
  const start = formatBusinessDate(businessDatePart(row?.startDate))
  const end = formatBusinessDate(businessDatePart(row?.endDate))

  if (start === null && end === null) return 'Dates not on record'
  if (start === null) return `Until ${end}`
  if (end === null) return start
  if (businessDatePart(row.startDate) === businessDatePart(row.endDate)) return start
  return `${start} – ${end}`
}

/** `3 working days`, `1 day`, or a dash when the server sent no amount. */
/** `3 working days`, `1 calendar day`, or `null` when the server sent no amount. */
export function describeDays(days, unit = 'WORKING_DAY') {
  const count = dayCount(days)
  if (count === null) return null

  const rounded = Math.round(count * 100) / 100
  const noun = rounded === 1 ? 'day' : 'days'
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(2)} ${unit === 'CALENDAR_DAY' ? 'calendar' : 'working'} ${noun}`
}

/** The one-line summary a table row or a picker shows for an application. */
export function describeApplication(application) {
  const type = application?.leaveType?.name ?? application?.leaveType?.code ?? 'Leave'
  const range = describeDateRange(application)
  return `${type} · ${range}`
}

/** Monday's name and date for each day of a request, as the detail page lists them. */
export function describeDayRow(day) {
  const date = formatBusinessDate(businessDatePart(day?.leaveDate))
  const portion = day?.dayPortion === 'HALF' ? 'Half day' : day?.dayPortion === 'FULL' ? 'Full day' : day?.dayPortion

  return {
    key: String(day?.leaveDate ?? ''),
    date: date ?? 'Date not on record',
    portion: portion ?? '—',
    days: formatDays(dayCount(day?.days)) ?? '—',
    workingDay: day?.isWorkingDay !== false,
  }
}

/**
 * A balance row, with the two numbers kept apart.
 *
 * `availableDays` is derived from the ledger; `cachedAvailableDays` is the stored counter. When they
 * disagree the row says so, and no screen picks one of them on the employee's behalf.
 */
export function describeBalanceRow(row) {
  return {
    key: row?.leaveType?.id ?? row?.leaveTypeId ?? '',
    code: row?.leaveType?.code ?? null,
    name: row?.leaveType?.name ?? 'Leave',
    entitledDays: formatDays(dayCount(row?.entitledDays)) ?? '—',
    accruedDays: formatDays(dayCount(row?.accruedDays)) ?? '—',
    carriedForwardDays: formatDays(dayCount(row?.carriedForwardDays)) ?? '—',
    adjustedDays: formatDays(dayCount(row?.adjustedDays)) ?? '—',
    usedDays: formatDays(dayCount(row?.usedDays)) ?? '—',
    pendingDays: formatDays(dayCount(row?.pendingDays)) ?? '—',
    availableDays: formatDays(dayCount(row?.availableDays)) ?? '—',
    rawAvailableDays: row?.availableDays ?? null,
    cachePresent: row?.cachePresent === true,
    cacheConsistent: row?.cacheConsistent === true,
    cachedAvailableDays: formatDays(dayCount(row?.cachedAvailableDays)) ?? '—',
    entries: Array.isArray(row?.entries) ? row.entries.map(describeLedgerEntry) : [],
  }
}

/** The leave-type form's starting values, and the body it submits. */
export function emptyTypeValues() {
  return {
    code: '',
    name: '',
    isPaid: 'true',
    requiresDocument: 'false',
    requiresApproval: 'true',
    allowHalfDay: 'true',
    genderRestriction: '',
    maxConsecutiveDays: '',
    isActive: 'true',
  }
}

export function typeValuesFrom(record) {
  const bool = (value, fallback) => (typeof value === 'boolean' ? String(value) : fallback)

  return {
    code: record?.code ?? '',
    name: record?.name ?? '',
    isPaid: bool(record?.isPaid, 'true'),
    requiresDocument: bool(record?.requiresDocument, 'false'),
    requiresApproval: bool(record?.requiresApproval, 'true'),
    allowHalfDay: bool(record?.allowHalfDay, 'true'),
    genderRestriction: record?.genderRestriction ?? '',
    maxConsecutiveDays: record?.maxConsecutiveDays === null || record?.maxConsecutiveDays === undefined ? '' : String(record.maxConsecutiveDays),
    isActive: bool(record?.isActive, 'true'),
  }
}

export function buildTypePayload(values) {
  const errors = {}

  if (values.code.trim().length < 2) errors.code = 'A code of 2 to 24 characters, such as ANNUAL.'
  if (values.name.trim().length < 2) errors.name = 'A name of 2 to 80 characters.'

  const days = values.maxConsecutiveDays.trim()

  if (days !== '' && (!Number.isInteger(Number(days)) || Number(days) < 1 || Number(days) > 365)) {
    errors.maxConsecutiveDays = 'A whole number of days between 1 and 365, or leave it empty.'
  }

  if (Object.keys(errors).length > 0) return { payload: null, errors }

  return {
    errors: {},
    payload: {
      code: values.code.trim().toUpperCase(),
      name: values.name.trim(),
      isPaid: values.isPaid === 'true',
      requiresDocument: values.requiresDocument === 'true',
      requiresApproval: values.requiresApproval === 'true',
      allowHalfDay: values.allowHalfDay === 'true',
      genderRestriction: values.genderRestriction === '' ? null : values.genderRestriction,
      maxConsecutiveDays: days === '' ? null : Number(days),
      isActive: values.isActive === 'true',
    },
  }
}

/**
 * A directory row's name.
 *
 * The employee list nests the parts under `name`, so a screen that read `row.firstName` would print
 * nothing and look like a directory with no names in it. `fullName` is the employees module's own
 * reading of that object, borrowed rather than reimplemented.
 */
export function employeeName(employee) {
  if (employee === null || employee === undefined) return null
  return fullName(employee.name) ?? null
}

/** "Ada Lovelace (SW-0001)" for a picker option. */
export function employeeOptionLabel(employee) {
  if (employee === null || employee === undefined) return 'Unnamed employee'
  return displayName(employee.name, employee.employeeNumber)
}

/**
 * One policy version as a table row.
 *
 * `statutoryState` is the server's own summary of the statutory position, and it is preferred over
 * `statutoryMinimumDays`, because a figure that nobody verified is a proposal rather than a floor:
 * `pendingStatutoryMinimumDays` carries it while `statutoryState` says it is not in force.
 */
export function describePolicyRow(policy, leaveTypes = new Map()) {
  const type = leaveTypes.get(policy?.leaveTypeId) ?? policy?.leaveType ?? null
  const confirmed = dayCount(policy?.statutoryMinimumDays)
  const pending = dayCount(policy?.pendingStatutoryMinimumDays)
  const effective = dayCount(policy?.effectiveEntitlementDays)

  return {
    id: policy?.id ?? policy?.code ?? '',
    code: policy?.code ?? '—',
    name: policy?.name ?? 'Policy',
    version: policy?.version ?? 1,
    leaveTypeId: policy?.leaveTypeId ?? null,
    leaveTypeName: type?.name ?? '—',
    establishmentType: policy?.establishmentType ?? null,
    entitlementUnit: policy?.entitlementUnit ?? 'WORKING_DAY',
    entitlement: formatDays(dayCount(policy?.annualEntitlementDays)) ?? '—',
    effectiveEntitlement: formatDays(effective) ?? '—',
    accrualFrequency: policy?.accrualFrequency ?? null,
    accrualAmount: formatDays(dayCount(policy?.accrualAmount)) ?? '—',
    statutoryStatus: policy?.statutoryState ?? policy?.legalVerificationStatus ?? null,
    statutoryMinimum:
      confirmed === null
        ? pending === null
          ? 'No statutory figure'
          : `${formatDays(pending)} — proposed, not verified`
        : `${formatDays(confirmed)} confirmed`,
    carryForward:
      dayCount(policy?.carryForwardLimitDays) === null
        ? 'Nothing carries over'
        : `${formatDays(dayCount(policy.carryForwardLimitDays))} up to ${dayCount(policy?.carryForwardExpiryMonths) ?? '—'} months`,
    effective: describeDateRange({ startDate: policy?.effectiveFrom, endDate: policy?.effectiveTo }),
    active: policy?.isActive === true,
  }
}

/** One leave type as a table row. */
export function describeLeaveTypeRow(type) {
  return {
    id: type?.id ?? type?.code ?? '',
    code: type?.code ?? '—',
    name: type?.name ?? 'Leave type',
    paid: type?.isPaid === true ? 'Paid' : 'Unpaid',
    approval: type?.requiresApproval === true ? 'Needs approval' : 'No approval',
    document: type?.requiresDocument === true ? 'Document required' : 'No document',
    halfDay: type?.allowHalfDay === true ? 'Half days allowed' : 'Whole days only',
    genderRestriction: type?.genderRestriction ?? null,
    maxConsecutiveDays: dayCount(type?.maxConsecutiveDays),
    active: type?.isActive === true,
  }
}

export function describeLedgerEntry(entry) {
  return {
    key: entry?.id ?? `${entry?.entryType}-${entry?.sourceKey}`,
    entryType: ledgerEntryLabel(entry?.entryType),
    days: formatDays(dayCount(entry?.days)) ?? '—',
    sourceKey: entry?.sourceKey ?? null,
    note: entry?.note ?? null,
    occurredAt: formatInstant(entry?.occurredAt) ?? '—',
  }
}

/**
 * A decision moment, or `null` when there is none.
 *
 * `formatInstant` answers an em dash for a missing instant, and a row that prints "Decided —" under
 * a draft reads as broken data. Absence of a decision is expressed by leaving the line out.
 */
function decisionMoment(value) {
  return value === null || value === undefined ? null : formatInstant(value)
}

/** One application as a table row: status, dates, days and the two decision timestamps. */
export function describeApplicationRow(application) {
  return {
    ...application,
    key: application?.id ?? application?.applicationNumber ?? '',
    number: application?.applicationNumber ?? '—',
    typeName: application?.leaveType?.name ?? 'Leave',
    typeCode: application?.leaveType?.code ?? null,
    range: describeDateRange(application),
    days: describeDays(application?.totalDays, application?.entitlementUnit) ?? '—',
    statusLabel: applicationStatusLabel(application?.status) ?? '—',
    submitted: formatInstant(application?.submittedAt) ?? '—',
    decided: decisionMoment(application?.decidedAt),
    reason: application?.reason ?? '—',
    decisionComment: application?.decisionComment ?? null,
  }
}

/**
 * A queue row.
 *
 * The queue payload names the employee by id only, so `employeeName` arrives from the directory when
 * it can be resolved and stays `null` when it cannot: a row that invented a name would be worse than
 * one that says it does not know.
 */
export function describeQueueRow(application, employees = new Map()) {
  const row = describeApplicationRow(application)
  const employee = employees.get(application?.employeeId) ?? null

  return {
    ...row,
    employeeName: employeeName(employee),
    employeeNumber: employee?.employeeNumber ?? null,
    waitingSince: formatInstant(application?.submittedAt),
  }
}

/** What the queue screen says about the three counts it was given, without conflating them. */
export function describeQueueCounts(queue) {
  if (queue === null || queue === undefined) return null

  const pendingTotal = Number(queue.pendingTotal ?? 0)
  const pageTotal = Number(queue.total ?? 0)
  const candidates = Number(queue.candidates ?? 0)
  const missing = Number(queue.anomalies?.missingSubmittedAt ?? 0)

  const parts = [`${pendingTotal} waiting in your scope`]

  if (pageTotal !== pendingTotal) parts.push(`${pageTotal} on this page after filtering`)
  if (candidates > pendingTotal) parts.push(`${candidates} candidate rows examined`)

  return {
    summary: parts.join(' · '),
    hasMore: queue.hasMore === true,
    nextCursor: typeof queue.nextCursor === 'string' && queue.nextCursor !== '' ? queue.nextCursor : null,
    truncated: queue.truncated === true,
    missingSubmittedAt: missing,
  }
}

/** A reconciliation finding, in words an administrator can act on. */
export function describeReconciliationRow(row) {
  const problems = []

  if (row?.cachePresent === false) problems.push('no cached balance row')
  if (row?.cachePresent === true && row?.cacheConsistent === false) {
    problems.push(
      `cache says ${formatDays(dayCount(row?.cachedAvailableDays)) ?? '—'} against ${formatDays(dayCount(row?.availableDays)) ?? '—'} derived`,
    )
  }
  if (Number(row?.missingEntries ?? 0) > 0) problems.push(`${row.missingEntries} ledger entries missing`)
  if (row?.reservedWithoutBalance === true) problems.push('days reserved against a balance that does not exist')

  return {
    key: row?.employeeId ?? row?.id ?? '',
    employeeId: row?.employeeId ?? null,
    leaveTypeCode: row?.leaveType?.code ?? row?.leaveTypeCode ?? null,
    periodYear: row?.periodYear ?? null,
    availableDays: formatDays(dayCount(row?.availableDays)) ?? '—',
    cachedAvailableDays: formatDays(dayCount(row?.cachedAvailableDays)) ?? '—',
    verdict: problems.length === 0 ? 'Consistent' : problems.join('; '),
    consistent: problems.length === 0,
  }
}

/**
 * A day count with no unit qualifier.
 *
 * The cancellation payload nests the leave but not its `entitlementUnit`, so this row cannot say
 * "working days" without inventing an answer the API did not send. The employee's own cancellation
 * screen prints the same bare count, and two screens describing one request should agree.
 */
function describeBareDays(value) {
  const count = dayCount(value)
  if (count === null) return null

  const rounded = Math.round(count * 100) / 100
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(2)} ${rounded === 1 ? 'day' : 'days'}`
}

/** The cancellation states as filter options; the labels are the ones the badge prints. */
export const CANCELLATION_STATUS_OPTIONS = Object.freeze([
  { value: '', label: 'Any state' },
  ...Object.entries(CANCELLATION_STATUS_LABELS).map(([value, label]) => ({ value, label })),
])

/**
 * A cancellation request as the review queue draws it.
 *
 * The row nests the leave it is about under `leave`, which carries the application number, window and
 * day count but no employee name: the name is resolved from the directory at render, because the
 * payload names the employee by id alone.
 */
export function describeCancellationRow(row) {
  const leave = row?.leave ?? null

  return {
    key: row?.id ?? '',
    employeeId: row?.employeeId ?? null,
    applicationId: leave?.id ?? null,
    applicationNumber: leave?.applicationNumber ?? '—',
    leaveTypeName: leave?.leaveType?.name ?? 'Leave',
    range: leave === null ? 'Dates not on record' : describeDateRange(leave),
    days: (leave === null ? null : describeBareDays(leave.totalDays)) ?? '—',
    reason: row?.reason ?? '—',
    status: row?.status ?? null,
    statusLabel: cancellationStatusLabel(row?.status) ?? '—',
    submitted: formatInstant(row?.submittedAt),
    decided: decisionMoment(row?.decidedAt),
    decisionComment: row?.decisionComment ?? null,
    withdrawn: decisionMoment(row?.withdrawnAt),
    isOpen: row?.status === 'PENDING',
  }
}

/** The current business year, which is the default period on three screens. */
export function currentPeriodYear(now = new Date()) {
  return now.getFullYear()
}

export default {
  ACCRUAL_FREQUENCIES,
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LABELS,
  CANCELLATION_STATUS_LABELS,
  CANCELLATION_STATUS_OPTIONS,
  DECISIONS,
  DECISION_LABELS,
  LEGAL_VERIFICATION_LABELS,
  OPEN_STATUSES,
  accrualFrequencyLabel,
  applicationStatusLabel,
  applicationStatusTone,
  cancellationStatusLabel,
  cancellationStatusTone,
  currentPeriodYear,
  describeApplication,
  describeApplicationRow,
  describeBalanceRow,
  describeCancellationRow,
  describeDateRange,
  describeDayRow,
  employeeName,
  employeeOptionLabel,
  describeDays,
  describeLeaveTypeRow,
  describeLedgerEntry,
  describePolicyRow,
  describeQueueCounts,
  describeQueueRow,
  describeReconciliationRow,
  legalVerificationLabel,
  legalVerificationTone,
  ledgerEntryLabel,
  statusOptions,
  unitLabel,
}
