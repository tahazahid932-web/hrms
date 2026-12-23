/**
 * The tone an ESS status is drawn in.
 *
 * The design system's vocabulary is semantic — success is approved or completed, warning is pending
 * or attention, danger is rejected or failed, info is in progress, neutral is closed — and a module
 * maps its own statuses onto it rather than choosing a colour. The status codes are the server's;
 * the labels stay with the view models, so this file holds nothing but the mapping.
 */

const TONES = Object.freeze({
  // attendance record and day state
  PRESENT: 'success',
  LATE: 'warning',
  HALF_DAY: 'info',
  MISSING_PUNCH: 'warning',
  ABSENT: 'danger',
  WEEKLY_OFF: 'neutral',
  'WEEKLY-OFF': 'neutral',
  HOLIDAY: 'neutral',
  'CHECKED-IN': 'info',
  'CHECKED-OUT': 'success',
  INCOMPLETE: 'warning',
  'NOT-STARTED': 'neutral',
  UNSCHEDULED: 'neutral',
  'NO-PLAN': 'neutral',
  SCHEDULED: 'info',
  // request and document lifecycle
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  PENDING: 'warning',
  PENDING_APPROVAL: 'warning',
  'PENDING-APPROVAL': 'warning',
  APPROVED: 'success',
  VERIFIED: 'success',
  REJECTED: 'danger',
  EXPIRED: 'danger',
  CANCELLED: 'neutral',
  WITHDRAWN: 'neutral',
})

/** @param {unknown} status @returns {'success'|'warning'|'danger'|'info'|'neutral'} */
export function statusTone(status) {
  if (typeof status !== 'string') return 'neutral'

  return TONES[status.trim().toUpperCase()] ?? 'neutral'
}

export default statusTone
