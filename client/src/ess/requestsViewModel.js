import { CORRECTION_STATUS_LABELS, formatTimeOfDay, weekdayOf } from './attendanceViewModel.js'
import { formatDate } from './viewModel.js'

/**
 * Employee request and document view models (ESS-04/05).
 *
 * The rules of the rest of self-service apply unchanged, plus one that is specific to a list built
 * from two modules: **a status is displayed in the vocabulary it arrived in.** A leave application
 * says `Pending approval` and a correction says `Pending`, because those are the words each module
 * uses and translating one into the other would invent a status neither module has. `typeLabel`
 * tells the reader which vocabulary they are reading.
 *
 * Nothing here renders an identifier. A request's `requestId` is a routing key: it becomes a link
 * and never a line of text. A document carries no identifier at all.
 */

/** The request types the API merges, as the list names them. */
export const REQUEST_TYPE = Object.freeze({
  LEAVE: 'leave',
  CORRECTION: 'correction',
})

export const REQUEST_TYPE_LABELS = Object.freeze({
  [REQUEST_TYPE.LEAVE]: 'Leave',
  [REQUEST_TYPE.CORRECTION]: 'Attendance correction',
})

/** Leave application statuses, labelled. The codes are the server's enum. */
export const LEAVE_STATUS_LABELS = Object.freeze({
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  PENDING_APPROVAL: 'Pending approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  WITHDRAWN: 'Withdrawn',
})

/** Document verification statuses, labelled. */
export const DOCUMENT_STATUS_LABELS = Object.freeze({
  PENDING: 'Pending review',
  VERIFIED: 'Verified',
  REJECTED: 'Rejected',
  EXPIRED: 'Expired',
})

/**
 * The statuses the filter offers.
 *
 * The union of both vocabularies, in the order a reader scans them. `PENDING` (a correction) and
 * `PENDING_APPROVAL` (a leave application) are separate entries because they are separate states,
 * and a filter offering only one of them would silently hide the other module's waiting requests.
 */
export const REQUEST_STATUS_OPTIONS = Object.freeze(
  Object.entries({ ...LEAVE_STATUS_LABELS, ...CORRECTION_STATUS_LABELS }).map(([value, label]) => ({
    value,
    label,
  })),
)

const LEAVE_RANGE_UNITS = Object.freeze({
  DAYS: 'day',
  HOURS: 'hour',
})

function textOf(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * A status code as a label in its own vocabulary.
 *
 * A code this model does not know is shown as it arrived rather than guessed at.
 */
export function requestStatusLabel(type, status) {
  const code = textOf(status)
  if (code === null) return null

  if (type === REQUEST_TYPE.CORRECTION) return CORRECTION_STATUS_LABELS[code] ?? code
  return LEAVE_STATUS_LABELS[code] ?? code
}

/** `3 days`, `1 hour`, from the unit the application was made in. */
export function formatLeaveLength(totalDays, entitlementUnit) {
  const amount = numberOrNull(totalDays)
  if (amount === null) return null

  const unit = LEAVE_RANGE_UNITS[entitlementUnit] ?? 'day'
  return `${amount} ${unit}${amount === 1 ? '' : 's'}`
}

/** `28 Dec 2026`, `28 Dec 2026 – 30 Dec 2026`, or one date when it is a single day. */
export function formatLeaveRange(startDate, endDate) {
  const start = formatDate(startDate)
  const end = formatDate(endDate)

  if (start === null) return end
  if (end === null || start === end) return start
  return `${start} – ${end}`
}

/**
 * The approval line of one request.
 *
 * A request with no workflow says so with `null`, and the screen shows no approval line at all —
 * a correction is reviewed directly and never had one.
 */
export function describeApproval(approval) {
  if (approval === null || approval === undefined) return null

  const status = textOf(approval.status)
  const step = approval.currentStep ?? null
  const stepName = textOf(step?.name)
  const done = numberOrNull(approval.stepsDone)
  const total = numberOrNull(approval.stepsTotal)

  const progress = done === null || total === null || total === 0 ? null : `${done} of ${total} steps decided`

  return {
    status,
    label: status === null ? null : (LEAVE_STATUS_LABELS[status] ?? status),
    stepName,
    progress,
    isPending: step !== null,
  }
}

/**
 * One row of the merged list.
 *
 * @param {object|null} request
 */
export function describeRequest(request) {
  const type = textOf(request?.type)
  if (type === null) return null

  const status = textOf(request?.status)
  const leaveRange = formatLeaveRange(request?.startDate, request?.endDate)
  const workDate = formatDate(request?.workDate)

  const lines = []
  if (type === REQUEST_TYPE.LEAVE) {
    const length = formatLeaveLength(request?.totalDays, request?.entitlementUnit)
    if (leaveRange !== null) lines.push(length === null ? leaveRange : `${leaveRange} · ${length}`)
    const leaveTypeName = textOf(request?.leaveType?.name)
    if (leaveTypeName !== null) lines.push(leaveTypeName)
  }

  if (type === REQUEST_TYPE.CORRECTION) {
    const requestedStatus = textOf(request?.requestedStatus)
    const clockIn = formatTimeOfDay(request?.requestedClockIn)
    const clockOut = formatTimeOfDay(request?.requestedClockOut)
    const parts = []

    if (requestedStatus !== null) parts.push(statusCodeLabel(requestedStatus))
    if (clockIn !== null) parts.push(`in ${clockIn}`)
    if (clockOut !== null) parts.push(`out ${clockOut}`)
    if (parts.length > 0) lines.push(parts.join(' · '))
  }

  const submittedOn = formatDate(request?.submittedAt)
  const decidedOn = formatDate(request?.decidedAt)

  return {
    key: `${type}:${textOf(request?.requestId) ?? textOf(request?.reference) ?? 'unknown'}`,
    request,
    type,
    typeLabel: REQUEST_TYPE_LABELS[type] ?? type,
    title:
      type === REQUEST_TYPE.LEAVE
        ? (textOf(request?.leaveType?.name) ?? 'Leave request')
        : `Correction for ${workDate ?? 'a working day'}`,
    reference: textOf(request?.reference),
    status,
    statusLabel: requestStatusLabel(type, status),
    lines,
    submittedOn,
    decidedOn,
    dateLabel: type === REQUEST_TYPE.LEAVE ? null : workDate,
    weekdayLabel: type === REQUEST_TYPE.LEAVE ? null : weekdayOf(request?.workDate),
    approval: describeApproval(request?.approval),
  }
}

/** ATTENDANCE status codes, labelled, for a correction's requested status. */
function statusCodeLabel(code) {
  return code
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

/** The list, with the count of the page the server returned. */
export function describeRequests(payload) {
  const rows = Array.isArray(payload?.requests) ? payload.requests : []
  const described = rows.map(describeRequest).filter((row) => row !== null)

  return {
    rows: described,
    isEmpty: described.length === 0,
    pagination: describePagination(payload?.pagination),
  }
}

/**
 * A step of an approval, as the detail screen shows it.
 *
 * The state is the server's own derived state; the label is display only, and an unknown state is
 * shown as it arrived.
 */
export const APPROVAL_STEP_LABELS = Object.freeze({
  approved: 'Approved',
  rejected: 'Rejected',
  'changes-requested': 'Changes requested',
  current: 'Waiting here',
  pending: 'Not reached yet',
  'not-reached': 'Not reached',
})

export function describeApprovalSteps(approval) {
  const steps = Array.isArray(approval?.steps) ? approval.steps : []

  return steps
    .map((step) => {
      const state = textOf(step?.state)
      if (state === null) return null

      const approvals = numberOrNull(step.approvals)
      const required = numberOrNull(step.required)

      return {
        key: `step-${step.sequence}`,
        sequence: step.sequence,
        name: textOf(step?.name),
        state,
        label: APPROVAL_STEP_LABELS[state] ?? state,
        signatures:
          approvals === null || required === null || required < 2 ? null : `${approvals} of ${required} signatures`,
      }
    })
    .filter((step) => step !== null)
}

/** The status timeline of a leave application, oldest first. */
export function describeHistory(history) {
  const rows = Array.isArray(history) ? history : []

  return rows
    .map((entry) => {
      const to = textOf(entry?.toStatus)
      const occurredAt = textOf(entry?.occurredAt)
      if (to === null && occurredAt === null) return null

      return {
        key: `${occurredAt ?? 'unknown'}:${to ?? 'unknown'}`,
        label: to === null ? null : (LEAVE_STATUS_LABELS[to] ?? to),
        note: textOf(entry?.note),
        on: formatDate(occurredAt),
      }
    })
    .filter((row) => row !== null)
}

/** The days a leave application covers. */
export function describeLeaveDays(days) {
  const rows = Array.isArray(days) ? days : []

  return rows
    .map((day) => {
      const date = formatDate(day?.date)
      if (date === null) return null

      const amount = numberOrNull(day?.days)

      return {
        key: `${day.date}`,
        date,
        weekday: weekdayOf(day?.date),
        portion: textOf(day?.portion) === 'HALF_DAY' ? 'Half day' : null,
        amount: amount === null ? null : formatLeaveLength(amount, 'DAYS'),
        isWorkingDay: day?.isWorkingDay === true,
      }
    })
    .filter((row) => row !== null)
}

/**
 * One request's detail, as the detail screen reads it.
 *
 * A correction has no workflow and no day list, so both sections are empty for it rather than
 * filled with placeholders.
 */
export function describeRequestDetail(request) {
  const row = describeRequest(request)
  if (row === null) return null

  const detailRows = []

  const add = (label, value) => {
    if (value !== null && value !== undefined && value !== '') detailRows.push({ label, value })
  }

  if (row.type === REQUEST_TYPE.LEAVE) {
    add('Reference', row.reference)
    add('Leave type', textOf(request?.leaveType?.name))
    add('Dates', formatLeaveRange(request?.startDate, request?.endDate))
    add('Length', formatLeaveLength(request?.totalDays, request?.entitlementUnit))
    add('Retrospective', request?.isRetrospective === true ? 'Yes' : null)
    add('Reason', textOf(request?.reason))
    add('Contact during leave', textOf(request?.contactDuringLeave))
    add('Submitted', row.submittedOn)
    add('Decided', row.decidedOn)
    add('Decision comment', textOf(request?.decisionComment))
    add('Withdrawn', formatDate(request?.withdrawnAt))
    add('Withdrawal reason', textOf(request?.cancellationReason))
  } else {
    add('Working day', row.dateLabel)
    add('Weekday', row.weekdayLabel)
    add('Requested status', textOf(request?.requestedStatus) === null ? null : statusCodeLabel(request.requestedStatus))
    add('Requested check-in', formatTimeOfDay(request?.requestedClockIn))
    add('Requested check-out', formatTimeOfDay(request?.requestedClockOut))
    add('Reason', textOf(request?.reason))
    add('Submitted', row.submittedOn)
    add('Decided', row.decidedOn)
    add('Decision comment', textOf(request?.reviewComment))
    add('Applied to the record', formatDate(request?.appliedAt))
  }

  return {
    ...row,
    rows: detailRows,
    isEmpty: detailRows.length === 0,
    approvalSteps: describeApprovalSteps(request?.approval),
    history: row.type === REQUEST_TYPE.LEAVE ? describeHistory(request?.history) : [],
    days: row.type === REQUEST_TYPE.LEAVE ? describeLeaveDays(request?.days) : [],
  }
}

/**
 * One document row.
 *
 * The file is a name, a media type and a size, because that is all the API offers: no storage key,
 * no URL. `fileLabel` is what a reader uses to confirm a scan is on file.
 */
export function describeDocument(document) {
  if (document === null || document === undefined) return null

  const typeName = textOf(document?.documentType?.name)
  const fileName = textOf(document?.file?.name)
  const status = textOf(document?.status)
  const expiry = formatDate(document?.expiryDate)

  const sizeBytes = numberOrNull(document?.file?.sizeBytes)

  return {
    key: `${typeName ?? 'document'}:${textOf(document?.reference) ?? ''}:${textOf(document?.issueDate) ?? ''}`,
    title: typeName ?? 'Document type not recorded',
    typeLabel: textOf(document?.documentType?.code),
    isMandatory: document?.documentType?.isMandatory === true,
    reference: textOf(document?.reference),
    issuedOn: formatDate(document?.issueDate),
    expiresOn: expiry,
    status,
    statusLabel: status === null ? null : (DOCUMENT_STATUS_LABELS[status] ?? status),
    verifiedOn: formatDate(document?.verifiedAt),
    rejectionReason: textOf(document?.rejectionReason),
    fileLabel:
      fileName === null
        ? null
        : sizeBytes === null
          ? fileName
          : `${fileName} · ${formatBytes(sizeBytes)}`,
    mediaType: textOf(document?.file?.mimeType),
  }
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** The document centre, with the count of the page the server returned. */
export function describeDocuments(payload) {
  const rows = Array.isArray(payload?.documents) ? payload.documents : []
  const described = rows.map(describeDocument).filter((row) => row !== null)

  return {
    rows: described,
    isEmpty: described.length === 0,
    pagination: describePagination(payload?.pagination),
  }
}

/** The page the server served, so a screen can offer the next and previous one. */
export function describePagination(pagination) {
  const page = numberOrNull(pagination?.page)
  const pageSize = numberOrNull(pagination?.pageSize)
  const total = numberOrNull(pagination?.total)
  const totalPages = numberOrNull(pagination?.totalPages)

  return {
    page,
    pageSize,
    total,
    totalPages,
    label: page === null || totalPages === null ? null : `Page ${page} of ${Math.max(totalPages, 1)}`,
    hasNextPage: pagination?.hasNextPage === true,
    hasPreviousPage: pagination?.hasPreviousPage === true,
  }
}
