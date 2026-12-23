import { formatDate } from './viewModel.js'
import { formatMoment } from './profileChangeViewModel.js'

/**
 * Leave cancellation request view models (ESS-09).
 *
 * Two lists, both about the employee's own rows. `eligible` comes from the server, which decides
 * which approved leaves may be asked about; the screen only draws the choices. A request shows its
 * own status and the reviewer's note, never the reviewer's identity — who decided is HR's record,
 * and the API does not send it.
 */

/** The request statuses, labelled. The codes are the server's enum. */
export const CANCELLATION_STATUS_LABELS = Object.freeze({
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
})

export const CANCELLATION_STATUS_OPTIONS = Object.freeze([
  { value: '', label: 'Any status' },
  ...Object.entries(CANCELLATION_STATUS_LABELS).map(([value, label]) => ({ value, label })),
])

/** `22 Dec 2026 – 24 Dec 2026`, or one date when the leave is a single day. */
export function describeDateRange(leave) {
  const start = formatDate(leave?.startDate)
  const end = formatDate(leave?.endDate)

  if (start === null && end === null) return 'Dates not on record'
  if (start === null) return `Until ${end}`
  if (end === null || leave.startDate === leave.endDate) return start
  return `${start} – ${end}`
}

/** `Annual leave`, or a neutral label when the type was not sent. */
export function describeLeaveType(leave) {
  const name = leave?.leaveType?.name
  if (typeof name !== 'string' || name.trim() === '') return 'Leave'
  return name.trim()
}

function describeDays(totalDays) {
  if (totalDays === null || totalDays === undefined) return null
  const days = Number(totalDays)
  if (!Number.isFinite(days)) return null
  return days === 1 ? '1 day' : `${days} days`
}

/** One leave the employee may ask to cancel, as the form offers it. */
export function describeEligibleLeave(row) {
  const reasons = {
    PENDING_APPROVAL: 'Still awaiting approval — withdraw it instead.',
    DRAFT: 'Not submitted yet.',
    CANCELLED: 'Already cancelled.',
    REJECTED: 'Rejected, so there is nothing to cancel.',
    WITHDRAWN: 'Withdrawn, so there is nothing to cancel.',
  }

  const unavailableReason =
    typeof row?.reasonUnavailable === 'string' && row.reasonUnavailable !== ''
      ? row.reasonUnavailable
      : reasons[row?.status] ?? null

  return {
    key: row.id,
    label: `${describeLeaveType(row)} · ${describeDateRange(row)}`,
    leaveType: describeLeaveType(row),
    dates: describeDateRange(row),
    days: describeDays(row.totalDays),
    canRequest: row.canRequestCancellation === true && row.pendingRequestId == null,
    pendingRequestId: typeof row.pendingRequestId === 'string' ? row.pendingRequestId : null,
    unavailableReason: unavailableReason ?? (row.pendingRequestId == null ? null : 'A request is already waiting.'),
  }
}

/** The form's choices, in the server's order. Nothing eligible is not an error. */
export function describeEligibleLeaves(data) {
  const leaves = Array.isArray(data?.leaves) ? data.leaves.map(describeEligibleLeave) : []
  const limits = data?.limits ?? {}

  return {
    rows: leaves,
    any: leaves.length,
    anyRequestable: leaves.some((leave) => leave.canRequest),
    limits: {
      reasonMinLength: Number.isInteger(limits.reasonMinLength) ? limits.reasonMinLength : 10,
      reasonMaxLength: Number.isInteger(limits.reasonMaxLength) ? limits.reasonMaxLength : 500,
    },
  }
}

/** One cancellation request, as a screen shows it. */
export function describeCancellationRequest(row) {
  const leave = row?.leave ?? null

  return {
    key: row.id,
    status: row.status,
    statusLabel: CANCELLATION_STATUS_LABELS[row.status] ?? row.status,
    leaveLabel: leave === null ? 'Leave' : describeLeaveType(leave),
    dates: leave === null ? null : describeDateRange(leave),
    days: leave === null ? null : describeDays(leave.totalDays),
    applicationNumber: typeof leave?.applicationNumber === 'string' ? leave.applicationNumber : null,
    reason: row.reason,
    submittedOn: formatMoment(row.submittedAt),
    decidedOn: formatMoment(row.decidedAt),
    decisionComment: row.decisionComment ?? null,
    withdrawnOn: formatMoment(row.withdrawnAt),
    isOpen: row.status === 'PENDING',
    canWithdraw: row.status === 'PENDING',
  }
}

/**
 * A page of cancellation requests.
 *
 * @param {{ requests?: object[], pagination?: object }|null} data
 */
export function describeCancellationRequests(data) {
  const rows = Array.isArray(data?.requests) ? data.requests.map(describeCancellationRequest) : []
  const pagination = data?.pagination ?? {}

  const page = Number.isInteger(pagination.page) ? pagination.page : 1
  const totalPages = Number.isInteger(pagination.totalPages) ? pagination.totalPages : 1

  return {
    rows,
    isEmpty: rows.length === 0,
    pagination: {
      page,
      label: rows.length === 0 ? null : `Page ${page} of ${totalPages}`,
      hasNextPage: pagination.hasNextPage === true,
      hasPreviousPage: pagination.hasPreviousPage === true,
    },
  }
}
