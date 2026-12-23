import { businessDatePart, formatBusinessDate, formatInstant, DASH } from '../../lib/format.js'
import {
  ATTENDANCE_STATUS_LABELS,
  CORRECTABLE_STATUSES,
  CORRECTION_STATUS_LABELS,
  formatDuration as durationLabel,
  formatTimeOfDay as punchTime,
  shiftIsoDate,
  todayIsoDate,
  weekdayOf,
} from '../../ess/attendanceViewModel.js'

/**
 * Attendance administration, as data.
 *
 * Everything a screen renders is decided here, so the five screens place rows and nothing else.
 * Four rules run through the whole module, and each of them is a decision the server already made:
 *
 * - **The status is the server's.** `ABSENT` exists only where a finalisation run wrote it; a single
 *   punch is `MISSING_PUNCH` and is never promoted to an absence by a screen. A status this model
 *   does not recognise is shown as it arrived.
 * - **Two kinds of time, formatted differently.** A punch (`firstClockInAt`) is an instant and is
 *   rendered in the viewer's zone; a shift boundary (`scheduledStart`) is a wall clock the server
 *   already formatted and is printed as sent. `workDate` is a business date and never crosses a zone.
 * - **Nothing is inferred from an absence of data.** A record with no punch says so; it does not say
 *   `00:00`. A window with no rows is an empty window, not zero attendance.
 * - **No identifier is printed.** A user id or an employee id the payload carries but nothing names
 *   is not rendered; the employee's own number and name are.
 *
 * The vocabulary itself — the seven statuses, the four correction states, the correctable subset —
 * is imported from the self-service view model rather than restated, because two label maps for one
 * enum drift and then disagree in front of a user.
 */

/** The filters `GET /attendance` reads. `from` and `to` are the range, not a filter. */
export const RECORD_FILTER_KEYS = Object.freeze([
  'from',
  'to',
  'employeeId',
  'branchId',
  'departmentId',
  'status',
])

/** The filters `GET /attendance/corrections` reads. */
export const CORRECTION_FILTER_KEYS = Object.freeze(['status', 'employeeId'])

/** The URL keys the summary screen keeps, so a report can be shared as a link. */
export const SUMMARY_FILTER_KEYS = Object.freeze(['from', 'to', 'groupBy', 'branchId', 'departmentId'])

/** The report grouping the server accepts. */
export const SUMMARY_GROUP_BY = Object.freeze(['status', 'department', 'branch'])

/** How a grouping is named on screen: the enum value is the API's, not the reader's. */
export function groupByLabel(groupBy) {
  if (groupBy === 'branch') return 'Branch'
  if (groupBy === 'department') return 'Department'
  if (groupBy === 'status') return 'Status'
  return null
}

/** The server's seven statuses, in the order a breakdown reads. */
export const ATTENDANCE_STATUS_VALUES = Object.freeze(Object.keys(ATTENDANCE_STATUS_LABELS))

/** The four correction states. */
export const CORRECTION_STATUS_VALUES = Object.freeze(Object.keys(CORRECTION_STATUS_LABELS))

/** Where a record came from. Three sources exist; a fourth would arrive with an import feature. */
export const ATTENDANCE_SOURCES = Object.freeze({
  WEB: 'Web punch',
  MANUAL: 'Administrative edit',
  SYSTEM: 'Absence finalization',
})

/**
 * Status → badge tone. Semantic, not decorative: success is a completed day, warning is a day that
 * needs somebody's attention, danger is a day recorded as absent, neutral is a day off.
 */
const STATUS_TONES = Object.freeze({
  PRESENT: 'success',
  LATE: 'warning',
  HALF_DAY: 'info',
  MISSING_PUNCH: 'warning',
  ABSENT: 'danger',
  WEEKLY_OFF: 'neutral',
  HOLIDAY: 'neutral',
})

const CORRECTION_TONES = Object.freeze({
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
})

/**
 * The statuses a supervisor acts on. `PRESENT` and the two rest days are not exceptions, and a
 * breakdown that flagged them would make every report look like a problem.
 */
const ATTENTION_STATUSES = Object.freeze(['MISSING_PUNCH', 'ABSENT', 'LATE'])

/** The server refuses a report wider than this (`MAX_REPORT_RANGE_DAYS`). */
export const MAX_REPORT_RANGE_DAYS = 366

/** One absence run may cover at most this many days (`MAX_FINALIZATION_DAYS`). */
export const MAX_FINALIZATION_DAYS = 7

/** The reason's column bounds, on both a direct edit and a decision comment. */
export const REASON_MIN_LENGTH = 10
export const REASON_MAX_LENGTH = 500
export const REVIEW_COMMENT_MAX_LENGTH = 300

/** The window a report opens on: a week, ending on the business date the server would use. */
export function defaultReportWindow(now = new Date()) {
  const to = todayIsoDate(now)
  return { from: shiftIsoDate(to, -(MAX_FINALIZATION_DAYS - 1)), to }
}

/** A status label, or the code itself when this build does not know it. */
export function statusLabel(status) {
  if (typeof status !== 'string' || status === '') return null
  return ATTENDANCE_STATUS_LABELS[status] ?? status
}

/** A correction state's label, or the code itself. */
export function correctionStatusLabel(status) {
  if (typeof status !== 'string' || status === '') return null
  return CORRECTION_STATUS_LABELS[status] ?? status
}

export function statusTone(status) {
  return STATUS_TONES[status] ?? 'neutral'
}

export function correctionStatusTone(status) {
  return CORRECTION_TONES[status] ?? 'neutral'
}

/** The statuses a filter or a direct edit may name, as `[{ value, label }]`. */
export function statusOptions(values = ATTENDANCE_STATUS_VALUES) {
  return values.map((status) => ({ value: status, label: statusLabel(status) }))
}

/** The subset a direct edit may set. Absence, holiday and weekly off are facts, not edits. */
export function correctableStatusOptions() {
  return statusOptions(CORRECTABLE_STATUSES)
}

export function correctionStatusOptions() {
  return CORRECTION_STATUS_VALUES.map((status) => ({ value: status, label: correctionStatusLabel(status) }))
}

/** A source label; an unknown source is shown as sent. */
export function sourceLabel(source) {
  if (typeof source !== 'string' || source === '') return null
  return ATTENDANCE_SOURCES[source] ?? source
}

/** The employee behind a record or a correction, or `null` when the payload carried none. */
export function employeeOf(row) {
  const employee = row?.employee ?? null
  if (employee === null || typeof employee !== 'object') return null

  const name = [employee.firstName, employee.lastName].filter((part) => typeof part === 'string' && part !== '').join(' ')

  return {
    id: typeof employee.id === 'string' ? employee.id : null,
    name: name === '' ? null : name,
    employeeNumber: typeof employee.employeeNumber === 'string' ? employee.employeeNumber : null,
    branchId: typeof employee.branchId === 'string' ? employee.branchId : null,
    departmentId: typeof employee.departmentId === 'string' ? employee.departmentId : null,
  }
}

/** A redacted employee, for a row whose employee the caller may not read. */
const UNKNOWN_EMPLOYEE = Object.freeze({ name: null, employeeNumber: null })

function employeeText(employee) {
  return employee?.name ?? null
}

/**
 * One attendance record as a table row.
 *
 * `hasPunch` separates "the day was never punched" from "the punch is at midnight": both punches are
 * `null` on an absence, a holiday and a weekly off, and a table that printed `00:00` there would be
 * inventing a time nobody recorded.
 */
export function describeRecordRow(record) {
  if (record === null || typeof record !== 'object') return null

  const workDate = businessDatePart(record.workDate)
  const employee = employeeOf(record) ?? UNKNOWN_EMPLOYEE
  const checkIn = punchTime(record.firstClockInAt ?? null)
  const checkOut = punchTime(record.lastClockOutAt ?? null)
  const lateMinutes = typeof record.lateMinutes === 'number' ? record.lateMinutes : 0
  const earlyMinutes = typeof record.earlyDepartureMinutes === 'number' ? record.earlyDepartureMinutes : 0

  return {
    key: typeof record.id === 'string' ? record.id : `${workDate ?? 'unknown'}-${record.status ?? ''}`,
    id: typeof record.id === 'string' ? record.id : null,
    workDate,
    date: formatBusinessDate(workDate),
    weekday: weekdayOf(workDate),
    employeeId: typeof record.employeeId === 'string' ? record.employeeId : null,
    employeeName: employeeText(employee),
    employeeNumber: employee.employeeNumber,
    scheduled: scheduledWindow(record),
    checkIn,
    checkOut,
    hasPunch: checkIn !== null || checkOut !== null,
    worked: durationLabel(record.workedMinutes ?? null),
    breakTime: durationLabel(record.breakMinutes ?? null),
    late: lateMinutes > 0 ? durationLabel(lateMinutes) : null,
    earlyDeparture: earlyMinutes > 0 ? durationLabel(earlyMinutes) : null,
    status: typeof record.status === 'string' ? record.status : null,
    statusLabel: statusLabel(record.status ?? null),
    statusTone: statusTone(record.status),
    source: sourceLabel(record.source ?? null),
    isCorrected: record.isCorrected === true,
    remarks: typeof record.remarks === 'string' && record.remarks.trim() !== '' ? record.remarks : null,
  }
}

/**
 * The scheduled window of a record.
 *
 * `scheduledStart` and `scheduledEnd` are instants (the shift stored as wall clocks, resolved onto a
 * date), so they are printed in the reader's zone like the punches beside them — never as the raw
 * timestamp the API sent.
 */
function scheduledWindow(record) {
  const start = punchTime(record.scheduledStart ?? null)
  const end = punchTime(record.scheduledEnd ?? null)
  if (start === null || end === null) return null
  return `${start} – ${end}`
}

/** A page of records as rows, dropping anything this model cannot describe. */
export function describeRecordRows(records) {
  if (!Array.isArray(records)) return []
  return records.map((record) => describeRecordRow(record)).filter((row) => row !== null)
}

/**
 * One record's facts, for the record screen.
 *
 * Branch and department names are resolved by the caller from the organisation lists it could read:
 * the record carries their ids and no names, and a screen that printed an id would be showing its own
 * plumbing. A branch the caller cannot read is omitted rather than guessed at.
 *
 * @param {object} record `GET /attendance/:id`'s `data`
 * @param {{ branchName?: string|null, departmentName?: string|null }} [names]
 * @returns {{ label: string, value: string }[]}
 */
export function describeRecordFacts(record, { branchName = null, departmentName = null } = {}) {
  const row = describeRecordRow(record)
  if (row === null) return []

  const facts = [
    { label: 'Business date', value: [row.date, row.weekday].filter(Boolean).join(' · ') },
    { label: 'Status', value: row.statusLabel ?? DASH },
    { label: 'Scheduled', value: row.scheduled ?? 'No shift scheduled' },
    { label: 'First check-in', value: row.checkIn ?? 'No punch recorded' },
    { label: 'Last check-out', value: row.checkOut ?? 'No punch recorded' },
    { label: 'Worked', value: row.worked ?? 'Not calculated' },
    { label: 'Break', value: row.breakTime ?? DASH },
    { label: 'Late', value: row.late ?? 'On time' },
    { label: 'Early departure', value: row.earlyDeparture ?? 'Left on time' },
  ]

  if (branchName !== null) facts.push({ label: 'Branch', value: branchName })
  if (departmentName !== null) facts.push({ label: 'Department', value: departmentName })

  if (row.source !== null) facts.push({ label: 'Source', value: row.source })
  if (row.isCorrected) facts.push({ label: 'Corrected', value: 'Changed after it was recorded' })
  if (record.createdAt) facts.push({ label: 'Recorded', value: formatInstant(record.createdAt) })
  if (record.updatedAt) facts.push({ label: 'Last updated', value: formatInstant(record.updatedAt) })
  if (row.remarks !== null) facts.push({ label: 'Remarks', value: row.remarks })

  return facts
}

/**
 * Whether a direct edit is offered, and what to say beside it.
 *
 * A record with no status has nothing to correct, so the action is refused. A weekly off or a holiday
 * is refused by nobody — somebody who worked their day off is exactly what a correction is for — and
 * the note warns that the calendar fact will be replaced by a worked day. The server's own refusal of
 * a `null` punch or a status outside `CORRECTABLE_STATUSES` is checked in the dialog, not here.
 *
 * @param {string|null} status a record's status
 * @returns {{ allowed: boolean, reason: string|null, note: string|null }}
 */
export function directEditAvailability(status) {
  if (status === null || status === undefined) {
    return { allowed: false, reason: 'This record has no status, so it cannot be corrected here.', note: null }
  }

  if (status === 'WEEKLY_OFF' || status === 'HOLIDAY') {
    return {
      allowed: true,
      reason: null,
      note: 'This day is a weekly off or a holiday. Correct it only if it was actually worked: the day stops being a rest day and becomes a worked one.',
    }
  }

  return { allowed: true, reason: null, note: null }
}

/** A status breakdown as rows, largest first, with each status's share of the records shown. */
export function statusBreakdown(byStatus, { order = ATTENDANCE_STATUS_VALUES } = {}) {
  if (byStatus === null || typeof byStatus !== 'object') return []

  const total = Object.values(byStatus).reduce((sum, count) => sum + (Number.isFinite(count) ? count : 0), 0)

  return order
    .filter((status) => Number.isFinite(byStatus[status]) && byStatus[status] > 0)
    .map((status) => ({
      status,
      label: statusLabel(status),
      tone: statusTone(status),
      count: byStatus[status],
      share: total === 0 ? 0 : Math.round((byStatus[status] / total) * 1000) / 10,
    }))
    // Ties keep a stable, alphabetical order so two reads of the same counts never draw in a
    // different sequence.
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label))
}

/** Statuses that need somebody's attention, from the report's own counts. */
export function attentionRows(byStatus) {
  return statusBreakdown(byStatus, { order: ATTENTION_STATUSES })
}

/**
 * The report, as the summary screen renders it.
 *
 * Two orderings are changed on purpose, and both are stated in the screen:
 *
 * - `groups` arrive largest first, which is the order a table under a "busiest first" heading wants;
 * - `daily` arrives newest first, and a trend is read left to right, so it is reversed here.
 *
 * @param {object} payload `GET /attendance/summary`'s `data`
 * @param {{ labels?: { branch?: Map<string,string>, department?: Map<string,string> } }} [options]
 */
export function describeSummary(payload, { labels = {} } = {}) {
  if (payload === null || typeof payload !== 'object') return null

  const byStatus = payload.byStatus !== null && typeof payload.byStatus === 'object' ? payload.byStatus : {}
  const totals = payload.totals ?? {}
  const groupBy = SUMMARY_GROUP_BY.includes(payload.groupBy) ? payload.groupBy : 'status'
  const breakdown = statusBreakdown(byStatus)
  const records = Number.isFinite(totals.records) ? totals.records : 0

  return {
    from: typeof payload.from === 'string' ? payload.from : null,
    to: typeof payload.to === 'string' ? payload.to : null,
    range: `${formatBusinessDate(payload.from)} – ${formatBusinessDate(payload.to)}`,
    groupBy,
    totals: {
      records,
      worked: durationLabel(Number.isFinite(totals.workedMinutes) ? totals.workedMinutes : 0) ?? '0m',
    },
    isEmpty: records === 0,
    breakdown,
    attention: attentionRows(byStatus),
    groups: groupBy === 'status' ? [] : describeGroups(payload.groups, groupBy, labels),
    daily: describeDaily(payload.daily),
  }
}

function groupLabel(key, groupBy, labels) {
  if (key === 'UNASSIGNED') return 'Unassigned'
  const table = groupBy === 'branch' ? labels.branch : labels.department
  const label = table instanceof Map ? table.get(key) : undefined
  return label ?? 'Not in the lists your account can read'
}

function describeGroups(groups, groupBy, labels) {
  if (!Array.isArray(groups)) return []

  return groups.map((group) => ({
    key: typeof group?.key === 'string' ? group.key : 'UNASSIGNED',
    label: groupLabel(group?.key, groupBy, labels),
    records: Number.isFinite(group?.records) ? group.records : 0,
    worked: durationLabel(Number.isFinite(group?.workedMinutes) ? group.workedMinutes : 0) ?? '0m',
    breakdown: statusBreakdown(group?.byStatus ?? {}),
  }))
}

/**
 * The daily series, oldest first, with a width for a bar.
 *
 * `width` is a percentage of the busiest day in the same window, which is how a bar chart is read.
 * A day with no record is kept: a gap in a trend is information, and dropping the day would draw a
 * week as four consecutive days.
 */
function describeDaily(daily) {
  if (!Array.isArray(daily)) return []

  const rows = daily
    .map((day) => {
      const byStatus = day?.byStatus !== null && typeof day?.byStatus === 'object' ? day.byStatus : {}
      const total = Object.values(byStatus).reduce((sum, count) => sum + (Number.isFinite(count) ? count : 0), 0)

      return {
        date: typeof day?.date === 'string' ? day.date : null,
        label: formatBusinessDate(day?.date),
        weekday: weekdayOf(day?.date),
        total,
        breakdown: statusBreakdown(byStatus),
      }
    })
    .filter((row) => row.date !== null)
    .sort((left, right) => (left.date < right.date ? -1 : 1))

  const busiest = rows.reduce((max, row) => Math.max(max, row.total), 0)

  return rows.map((row) => ({
    ...row,
    width: busiest === 0 ? 0 : Math.round((row.total / busiest) * 100),
  }))
}

/**
 * One employee's history, from `GET /attendance/employees/:employeeId`.
 *
 * The endpoint publishes no summary block, so the counts below are counts of the rows it returned,
 * over the window it returned — and the screen says exactly that rather than implying a total for a
 * period nobody asked about. The employee's own name comes from the rows: a caller may hold
 * `attendance.read` without `employee.read`, so this screen never reads a profile it may not open.
 */
export function describeEmployeeHistory(payload) {
  if (payload === null || typeof payload !== 'object') return null

  const rows = describeRecordRows(payload.data)
  const employee = rows.find((row) => row.employeeName !== null) ?? null
  const byStatus = {}

  let workedMinutes = 0
  for (const row of payload.data ?? []) {
    if (row === null || typeof row !== 'object') continue
    if (typeof row.status === 'string') byStatus[row.status] = (byStatus[row.status] ?? 0) + 1
    if (Number.isFinite(row.workedMinutes)) workedMinutes += row.workedMinutes
  }

  return {
    from: typeof payload.from === 'string' ? payload.from : null,
    to: typeof payload.to === 'string' ? payload.to : null,
    range: `${formatBusinessDate(payload.from)} – ${formatBusinessDate(payload.to)}`,
    employeeName: employee?.employeeName ?? null,
    employeeNumber: employee?.employeeNumber ?? null,
    employeeId: employee?.employeeId ?? null,
    rows,
    counts: {
      records: rows.length,
      worked: durationLabel(workedMinutes) ?? '0m',
    },
    breakdown: statusBreakdown(byStatus),
  }
}

/**
 * One correction in the approval queue.
 *
 * The queue row carries `requestedByUserId` and `reviewedByUserId`. Neither is rendered, and no
 * attempt is made to name the requester beyond the employee the request is about: the API publishes
 * no user directory, so a screen can only show what it was given.
 */
export function describeCorrectionRow(correction) {
  if (correction === null || typeof correction !== 'object') return null

  const employee = employeeOf(correction) ?? UNKNOWN_EMPLOYEE
  const record = correction.record ?? null
  const workDate = businessDatePart(record?.workDate)
  const status = typeof correction.status === 'string' ? correction.status : null

  return {
    key: typeof correction.id === 'string' ? correction.id : `${workDate ?? 'unknown'}`,
    id: typeof correction.id === 'string' ? correction.id : null,
    employeeId: typeof correction.employeeId === 'string' ? correction.employeeId : employee.id,
    employeeName: employeeText(employee),
    employeeNumber: employee.employeeNumber,
    recordId: typeof correction.attendanceRecordId === 'string' ? correction.attendanceRecordId : null,
    workDate,
    date: formatBusinessDate(workDate),
    weekday: weekdayOf(workDate),
    recordStatus: typeof record?.status === 'string' ? record.status : null,
    recordStatusLabel: statusLabel(record?.status ?? null),
    recordStatusTone: statusTone(record?.status),
    requestedStatus: typeof correction.requestedStatus === 'string' ? correction.requestedStatus : null,
    requestedStatusLabel: statusLabel(correction.requestedStatus ?? null),
    requestedCheckIn: punchTime(correction.requestedClockIn ?? null),
    requestedCheckOut: punchTime(correction.requestedClockOut ?? null),
    changes: describeRequestedChanges(correction),
    reason: typeof correction.reason === 'string' && correction.reason.trim() !== '' ? correction.reason : null,
    status,
    statusLabel: correctionStatusLabel(status),
    statusTone: correctionStatusTone(status),
    pending: status === 'PENDING',
    createdAt: formatInstant(correction.createdAt),
    decidedAt: formatInstant(correction.reviewedAt),
    appliedAt: formatInstant(correction.appliedAt),
    reviewComment:
      typeof correction.reviewComment === 'string' && correction.reviewComment.trim() !== ''
        ? correction.reviewComment
        : null,
  }
}

export function describeCorrectionRows(corrections) {
  if (!Array.isArray(corrections)) return []
  return corrections.map((correction) => describeCorrectionRow(correction)).filter((row) => row !== null)
}

/**
 * What a request asks to change, field by field.
 *
 * Only the fields the request names appear. A request that names a status and no times is not a
 * request to change the times, and a reviewer who reads one row per named field cannot misread it.
 */
function describeRequestedChanges(correction) {
  const changes = []
  const current = correction?.record?.status

  if (typeof correction?.requestedStatus === 'string') {
    changes.push({
      field: 'Status',
      from: statusLabel(current ?? null) ?? DASH,
      to: statusLabel(correction.requestedStatus),
    })
  }

  if (correction?.requestedClockIn !== null && correction?.requestedClockIn !== undefined) {
    changes.push({ field: 'Check in', from: DASH, to: punchTime(correction.requestedClockIn) ?? DASH })
  }

  if (correction?.requestedClockOut !== null && correction?.requestedClockOut !== undefined) {
    changes.push({ field: 'Check out', from: DASH, to: punchTime(correction.requestedClockOut) ?? DASH })
  }

  return changes
}

/**
 * A decision's body, or the reason it cannot be sent.
 *
 * The server accepts an absent comment and stores `null`; sending an empty string instead would
 * store a comment that says nothing, so an empty box becomes `null` here and nowhere else.
 *
 * @param {{ comment?: string }} form
 */
export function reviewPayload(form = {}) {
  const errors = {}
  const comment = typeof form.comment === 'string' ? form.comment.trim() : ''

  if (comment.length > REVIEW_COMMENT_MAX_LENGTH) {
    errors.reviewComment = `Keep the comment under ${REVIEW_COMMENT_MAX_LENGTH} characters.`
  }

  if (Object.keys(errors).length > 0) return { payload: null, errors }

  return { payload: { reviewComment: comment === '' ? null : comment }, errors: {} }
}

/**
 * A direct edit's body, or the reason it cannot be sent.
 *
 * Three changes are possible and at least one is required. A field left blank is *not sent*, because
 * the API refuses `null`: "this punch never existed" and "somebody erased this punch" must stay
 * different facts. The reason is the audit trail's only explanation, so it is required here exactly
 * as the server requires it.
 *
 * @param {{ status?: string, checkIn?: string, checkOut?: string, reason?: string }} form
 *   `checkIn` and `checkOut` are `datetime-local` values; they are converted to instants with the
 *   browser's own zone, which is the zone the supervisor is reading the record in
 */
export function directCorrectionPayload(form = {}) {
  const errors = {}

  const status = typeof form.status === 'string' ? form.status.trim() : ''
  if (status !== '' && !CORRECTABLE_STATUSES.includes(status)) {
    errors.status = 'Choose one of the listed statuses.'
  }

  const toInstant = (value) => {
    if (typeof value !== 'string' || value.trim() === '') return null
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
  }

  const firstClockInAt = toInstant(form.checkIn)
  const lastClockOutAt = toInstant(form.checkOut)

  if (firstClockInAt === undefined) errors.firstClockInAt = 'Use a date and time, or leave it blank.'
  if (lastClockOutAt === undefined) errors.lastClockOutAt = 'Use a date and time, or leave it blank.'

  const reason = typeof form.reason === 'string' ? form.reason.trim() : ''
  if (reason.length < REASON_MIN_LENGTH) {
    errors.reason = `Explain the change in at least ${REASON_MIN_LENGTH} characters.`
  } else if (reason.length > REASON_MAX_LENGTH) {
    errors.reason = `Keep the reason under ${REASON_MAX_LENGTH} characters.`
  }

  const asksForChange = status !== '' || firstClockInAt !== null || lastClockOutAt !== null
  if (!asksForChange) {
    errors.status = 'Change at least one field: a status, a check-in or a check-out.'
  }

  if (
    firstClockInAt !== null &&
    firstClockInAt !== undefined &&
    lastClockOutAt !== null &&
    lastClockOutAt !== undefined &&
    Date.parse(lastClockOutAt) <= Date.parse(firstClockInAt)
  ) {
    errors.lastClockOutAt = 'The check-out must be after the check-in.'
  }

  if (Object.keys(errors).length > 0) return { payload: null, errors }

  const payload = { reason }
  if (status !== '') payload.status = status
  if (firstClockInAt !== null) payload.firstClockInAt = firstClockInAt
  if (lastClockOutAt !== null) payload.lastClockOutAt = lastClockOutAt

  return { payload, errors: {} }
}

function daysBetween(from, to) {
  const start = Date.parse(`${from}T00:00:00.000Z`)
  const end = Date.parse(`${to}T00:00:00.000Z`)
  if (Number.isNaN(start) || Number.isNaN(end)) return null
  return Math.round((end - start) / 86_400_000)
}

/**
 * A report's range, or the reason it cannot be sent.
 *
 * The server requires both ends and refuses a window of more than 366 days. Both are checked here so
 * a report is not requested with a range the server will reject — the request would be cheap, but the
 * refusal the user then reads would be about the client's own arithmetic.
 *
 * @param {{ from?: string, to?: string }} values
 * @returns {{ range: { from: string, to: string }|null, errors: object }}
 */
export function reportRange(values = {}, { maxDays = MAX_REPORT_RANGE_DAYS } = {}) {
  const errors = {}

  const from = typeof values.from === 'string' ? values.from.trim() : ''
  const to = typeof values.to === 'string' ? values.to.trim() : ''

  if (from === '') errors.from = 'Choose the first day of the report.'
  if (to === '') errors.to = 'Choose the last day of the report.'

  if (Object.keys(errors).length === 0) {
    const span = daysBetween(from, to)
    if (span === null) {
      errors.from = 'Use a date in YYYY-MM-DD form.'
    } else if (span < 0) {
      errors.from = 'The first day must not be after the last.'
    } else if (span > maxDays) {
      errors.to = `A report covers at most ${maxDays} days.`
    }
  }

  if (Object.keys(errors).length > 0) return { range: null, errors }

  return { range: { from, to }, errors: {} }
}

/**
 * An absence run's body, or the reason it cannot be sent.
 *
 * Stricter than a report on purpose: a run writes rows, so it covers at most seven days and may not
 * end in the future. Both refusals are the server's, repeated here so the confirm dialog can state
 * them before anybody presses the button.
 *
 * @param {{ from?: string, to?: string }} values
 * @param {{ today?: string }} [options] the business date, for the past-only rule
 */
export function finalizationPayload(values = {}, { today = todayIsoDate() } = {}) {
  const { range, errors } = reportRange(values, { maxDays: MAX_FINALIZATION_DAYS })
  if (range === null) return { payload: null, errors }

  if (range.to > today) {
    return { payload: null, errors: { to: 'An absence run cannot cover a day that has not finished.' } }
  }

  return { payload: range, errors: {} }
}

/** How many days an absence run covers, counted inclusively, or `null` when the range is invalid. */
export function dayCount(values = {}) {
  const { from, to } = values
  if (typeof from !== 'string' || typeof to !== 'string' || from === '' || to === '') return null

  const span = daysBetween(from, to)
  return span === null || span < 0 ? null : span + 1
}

export default describeRecordRow
