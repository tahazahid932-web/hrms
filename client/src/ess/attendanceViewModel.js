import { formatDate } from './viewModel.js'

/**
 * Employee attendance view models (ESS-03).
 *
 * The same two rules as the rest of self-service, applied to a screen where it is easy to break
 * them:
 *
 * - **Nothing is inferred.** A day with no attendance record is not an absence: it is a day with
 *   no record, and the plan says whether it was a working day, a weekly off or a holiday. Absence
 *   exists only where the server wrote the `ABSENT` status, which only finalization does.
 * - **No status is invented.** The seven statuses below are the approved enum. A record whose
 *   status this model does not recognise is reported as unknown rather than folded into one of
 *   them, and a value the API did not return produces no row at all.
 *
 * Two kinds of time appear here and they are formatted differently on purpose:
 * `formatTimeOfDay` renders an instant (a punch) in the viewer's timezone, while a shift's
 * `startTime`/`endTime` are wall clocks the server already formatted and are shown as sent.
 */

/** The approved attendance statuses, labelled for display. The codes are the API's own. */
export const ATTENDANCE_STATUS_LABELS = Object.freeze({
  PRESENT: 'Present',
  LATE: 'Late',
  ABSENT: 'Absent',
  HALF_DAY: 'Half day',
  WEEKLY_OFF: 'Weekly off',
  HOLIDAY: 'Holiday',
  MISSING_PUNCH: 'Missing punch',
})

/** The approved correction lifecycle. */
export const CORRECTION_STATUS_LABELS = Object.freeze({
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
})

/** Statuses that are a fact about the day rather than a pair of punches. */
const NO_PUNCH_STATUSES = Object.freeze(['ABSENT', 'WEEKLY_OFF', 'HOLIDAY'])

/** The statuses a correction may ask for — the server refuses absence, holiday and weekly off. */
export const CORRECTABLE_STATUSES = Object.freeze(['PRESENT', 'LATE', 'HALF_DAY', 'MISSING_PUNCH'])

/** What today looks like, as far as the response says. */
export const TODAY_STATE = Object.freeze({
  NOT_STARTED: 'not-started',
  CHECKED_IN: 'checked-in',
  CHECKED_OUT: 'checked-out',
  INCOMPLETE: 'incomplete',
  ABSENT: 'absent',
  HOLIDAY: 'holiday',
  WEEKLY_OFF: 'weekly-off',
  UNSCHEDULED: 'unscheduled',
  NO_PLAN: 'no-plan',
})

const TODAY_MESSAGES = Object.freeze({
  [TODAY_STATE.NOT_STARTED]: 'Not checked in yet.',
  [TODAY_STATE.CHECKED_IN]: 'You are checked in. Check out when your day ends.',
  [TODAY_STATE.CHECKED_OUT]: 'You have checked out for today.',
  [TODAY_STATE.INCOMPLETE]: 'This record is incomplete: one punch is missing.',
  [TODAY_STATE.ABSENT]: 'This day was finalised as an absence by your administrator.',
  [TODAY_STATE.HOLIDAY]: 'Today is a holiday for your branch.',
  [TODAY_STATE.WEEKLY_OFF]: 'Today is a weekly off in your schedule.',
  [TODAY_STATE.UNSCHEDULED]: 'No working day is scheduled for you today.',
  [TODAY_STATE.NO_PLAN]: 'No attendance or schedule information is available for today.',
})

const WEEKDAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])

function statusLabel(status) {
  if (typeof status !== 'string') return null
  return ATTENDANCE_STATUS_LABELS[status] ?? status
}

/**
 * An instant as `HH:MM` in the viewer's timezone.
 *
 * A punch is an absolute moment, so this is the one place a timezone conversion is correct. A
 * date-only column serialised at midnight UTC would shift a day west of Greenwich if it were
 * treated the same way, which is why `formatDate` reads those in UTC instead.
 */
export function formatTimeOfDay(value) {
  if (value === null || value === undefined || value === '') return null

  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null

  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** Minutes as `7h 30m`, `1h`, `45m`. A value the API did not send produces nothing. */
export function formatDuration(minutes) {
  if (typeof minutes !== 'number' || Number.isNaN(minutes) || minutes < 0) return null

  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60

  if (hours === 0) return `${rest}m`
  if (rest === 0) return `${hours}h`
  return `${hours}h ${rest}m`
}

/** A shift's wall-clock window as `09:00 – 17:30`, without any timezone conversion. */
export function formatShiftWindow(shift) {
  if (shift === null || shift === undefined) return null

  const start = typeof shift.startTime === 'string' ? shift.startTime : null
  const end = typeof shift.endTime === 'string' ? shift.endTime : null
  if (start === null || end === null) return null

  return `${start} – ${end}`
}

/** Minutes of expected work in a shift: the window less the unpaid break. */
export function scheduledWorkMinutes(shift) {
  if (shift === null || shift === undefined) return null

  const start = typeof shift.startTime === 'string' ? shift.startTime : null
  const end = typeof shift.endTime === 'string' ? shift.endTime : null
  if (start === null || end === null) return null

  const toMinutes = (clock) => {
    const [hour, minute] = clock.split(':').map(Number)
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null
    return hour * 60 + minute
  }

  const from = toMinutes(start)
  const to = toMinutes(end)
  if (from === null || to === null) return null

  const window = to >= from ? to - from : to + 24 * 60 - from
  const breakMinutes = typeof shift.breakMinutes === 'number' ? shift.breakMinutes : 0

  return Math.max(0, window - Math.max(0, breakMinutes))
}

/** The weekday abbreviation of a `YYYY-MM-DD` date, read in UTC like every date-only column. */
export function weekdayOf(isoDate) {
  if (typeof isoDate !== 'string' || isoDate === '') return null

  const date = new Date(`${isoDate.slice(0, 10)}T00:00:00.000Z`)
  if (Number.isNaN(date.getTime())) return null

  return WEEKDAYS[date.getUTCDay()] ?? null
}

/** Today as `YYYY-MM-DD` in the viewer's timezone, for defaulting a date input. */
export function todayIsoDate(now = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')

  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** `YYYY-MM-DD` shifted by whole days, without a timezone conversion. */
export function shiftIsoDate(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00.000Z`)
  if (Number.isNaN(date.getTime())) return null

  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function isWorkingPlan(plan) {
  return plan !== null && plan !== undefined && plan.scheduled === true
}

/**
 * Today's card.
 *
 * `canCheckIn` and `canCheckOut` describe what the *form* can send, not whether the punch is
 * allowed: the server re-checks employment state, duplicates and ordering, and its refusal is what
 * the screen shows. An employee whose shift is a weekly off can still press the button — the
 * backend decides, and the note explains the schedule without pretending to be a rule.
 *
 * @param {{ today?: object|null }|null} payload the `today` member of `GET /attendance/me`
 */
export function describeToday(payload) {
  const today = payload?.today ?? null
  const plan = today?.plan ?? null
  const record = today?.record ?? null

  const checkedIn = record !== null && record.firstClockInAt !== null && record.firstClockInAt !== undefined
  const checkedOut = record !== null && record.lastClockOutAt !== null && record.lastClockOutAt !== undefined

  let state
  if (record !== null && NO_PUNCH_STATUSES.includes(record.status)) {
    state =
      record.status === 'ABSENT'
        ? TODAY_STATE.ABSENT
        : record.status === 'HOLIDAY'
          ? TODAY_STATE.HOLIDAY
          : TODAY_STATE.WEEKLY_OFF
  } else if (checkedIn && !checkedOut) {
    state = TODAY_STATE.CHECKED_IN
  } else if (checkedIn && checkedOut) {
    state = TODAY_STATE.CHECKED_OUT
  } else if (record !== null) {
    // A record with no usable pair: a lone check-out, or a punch an administrator has since
    // removed. It is neither "not started" nor complete, so it is reported as it is.
    state = TODAY_STATE.INCOMPLETE
  } else if (plan === null) {
    state = TODAY_STATE.NO_PLAN
  } else if (plan.isHoliday === true) {
    state = TODAY_STATE.HOLIDAY
  } else if (plan.isWeeklyOff === true) {
    state = TODAY_STATE.WEEKLY_OFF
  } else if (isWorkingPlan(plan)) {
    state = TODAY_STATE.NOT_STARTED
  } else {
    state = TODAY_STATE.UNSCHEDULED
  }

  const shift = plan?.shift ?? null
  const expectedMinutes = scheduledWorkMinutes(shift)

  return {
    workDate: typeof today?.workDate === 'string' ? today.workDate : null,
    date: formatDate(today?.workDate ?? null),
    weekday: weekdayOf(today?.workDate ?? null),
    state,
    message: TODAY_MESSAGES[state] ?? null,
    status: typeof record?.status === 'string' ? record.status : null,
    statusLabel: state === TODAY_STATE.CHECKED_IN ? 'Checked in' : statusLabel(record?.status ?? null),
    checkIn: formatTimeOfDay(record?.firstClockInAt ?? null),
    checkOut: formatTimeOfDay(record?.lastClockOutAt ?? null),
    // A duration needs both ends of the pair: zero is an absent value, not a measurement.
    worked:
      record?.firstClockInAt && record?.lastClockOutAt
        ? formatDuration(record.workedMinutes ?? null)
        : null,
    shiftName: typeof shift?.name === 'string' ? shift.name : null,
    shiftWindow: formatShiftWindow(shift),
    expected: formatDuration(expectedMinutes),
    breakMinutes: typeof shift?.breakMinutes === 'number' ? shift.breakMinutes : null,
    isHoliday: plan?.isHoliday === true,
    isWeeklyOff: plan?.isWeeklyOff === true,
    scheduled: isWorkingPlan(plan),
    planReason: typeof plan?.reason === 'string' ? plan.reason : null,
    // A punch is only offered when the form could send a coherent request.
    canCheckIn: !checkedIn,
    canCheckOut: checkedIn && !checkedOut,
    hasRecord: record !== null,
  }
}

/**
 * One history row per record the API returned.
 *
 * The duration is shown only for a completed pair: a `MISSING_PUNCH` record carries zero worked
 * minutes, and printing "0h" would read as "did no work" rather than "the punch is missing".
 *
 * @param {object[]} records the `data` member of `GET /attendance/me`
 */
export function describeHistory(records) {
  if (!Array.isArray(records)) return []

  return records.map((record) => {
    const complete =
      record?.firstClockInAt !== null &&
      record?.firstClockInAt !== undefined &&
      record?.lastClockOutAt !== null &&
      record?.lastClockOutAt !== undefined

    const workDate = typeof record?.workDate === 'string' ? record.workDate : null

    return {
      key: typeof record?.id === 'string' ? record.id : `${workDate ?? 'unknown'}-${record?.status ?? ''}`,
      date: formatDate(workDate),
      weekday: weekdayOf(workDate),
      status: typeof record?.status === 'string' ? record.status : null,
      statusLabel: statusLabel(record?.status ?? null),
      checkIn: formatTimeOfDay(record?.firstClockInAt ?? null),
      checkOut: formatTimeOfDay(record?.lastClockOutAt ?? null),
      duration: complete ? formatDuration(record?.workedMinutes ?? null) : null,
      shiftName: typeof record?.shift?.name === 'string' ? record.shift.name : null,
      isCorrected: record?.isCorrected === true,
      remarks: typeof record?.remarks === 'string' && record.remarks.trim() !== '' ? record.remarks : null,
    }
  })
}

function describePatternDay(day) {
  const shift = day?.shift ?? null

  return {
    dayOfWeek: typeof day?.dayOfWeek === 'number' ? day.dayOfWeek : null,
    isWorkingDay: day?.isWorkingDay === true,
    shiftName: typeof shift?.name === 'string' ? shift.name : null,
    shiftWindow: formatShiftWindow(shift),
    breakMinutes: typeof shift?.breakMinutes === 'number' ? shift.breakMinutes : null,
  }
}

function describePlanDay(day) {
  const shift = day?.shift ?? null
  const workDate = typeof day?.workDate === 'string' ? day.workDate : null

  return {
    key: workDate ?? `day-${day?.workDate ?? 'unknown'}`,
    workDate,
    date: formatDate(workDate),
    weekday: weekdayOf(workDate),
    isHoliday: day?.isHoliday === true,
    isWeeklyOff: day?.isWeeklyOff === true,
    scheduled: day?.scheduled === true,
    shiftName: typeof shift?.name === 'string' ? shift.name : null,
    shiftWindow: formatShiftWindow(shift),
    expected: formatDuration(scheduledWorkMinutes(shift)),
    reason: typeof day?.reason === 'string' ? day.reason : null,
  }
}

/**
 * The schedule screen's view of `GET /attendance/me/schedule`.
 *
 * `assignment` is the configuration in force on the first day of the window and `days` is the
 * resolved answer per date; where they disagree the per-date answer is the one shown, because it
 * is the same resolution the punch flow uses.
 */
export function describeSchedule(payload) {
  const assignment = payload?.assignment ?? null

  return {
    from: formatDate(payload?.from ?? null),
    to: formatDate(payload?.to ?? null),
    today: typeof payload?.today === 'string' ? payload.today : null,
    hasAssignment: assignment !== null,
    scheduleName: typeof assignment?.workSchedule?.name === 'string' ? assignment.workSchedule.name : null,
    scheduleCode: typeof assignment?.workSchedule?.code === 'string' ? assignment.workSchedule.code : null,
    effectiveFrom: formatDate(assignment?.effectiveFrom ?? null),
    effectiveTo: formatDate(assignment?.effectiveTo ?? null),
    isOpenEnded: assignment !== null && (assignment?.effectiveTo === null || assignment?.effectiveTo === undefined),
    pattern: Array.isArray(assignment?.days) ? assignment.days.map(describePatternDay) : [],
    days: Array.isArray(payload?.days) ? payload.days.map(describePlanDay) : [],
    holidays: (Array.isArray(payload?.holidays) ? payload.holidays : []).map((holiday) => ({
      key: `${holiday?.holidayDate ?? 'unknown'}-${holiday?.name ?? ''}`,
      name: typeof holiday?.name === 'string' ? holiday.name : null,
      date: formatDate(holiday?.holidayDate ?? null),
      weekday: weekdayOf(holiday?.holidayDate ?? null),
      type: typeof holiday?.holidayType === 'string' ? holiday.holidayType : null,
      recurring: holiday?.isRecurringAnnually === true,
    })),
  }
}

function describeRequestedChange(correction) {
  const parts = []

  if (typeof correction?.requestedStatus === 'string') {
    parts.push(`Status: ${statusLabel(correction.requestedStatus)}`)
  }
  if (correction?.requestedClockIn !== null && correction?.requestedClockIn !== undefined) {
    parts.push(`Check in: ${formatTimeOfDay(correction.requestedClockIn) ?? '—'}`)
  }
  if (correction?.requestedClockOut !== null && correction?.requestedClockOut !== undefined) {
    parts.push(`Check out: ${formatTimeOfDay(correction.requestedClockOut) ?? '—'}`)
  }

  return parts
}

/**
 * The correction history.
 *
 * Only a `PENDING` request may be withdrawn — the server enforces that, and the button is offered
 * on the same condition so the screen never invites a refusal it already knows about. The approver
 * is never named: the payload carries no approver identity, and this model would not render one.
 *
 * @param {object[]} corrections the `data` member of `GET /attendance/me/corrections`
 */
export function describeCorrections(corrections) {
  if (!Array.isArray(corrections)) return []

  return corrections.map((correction) => {
    const workDate = typeof correction?.record?.workDate === 'string' ? correction.record.workDate : null

    return {
      key: typeof correction?.id === 'string' ? correction.id : `${workDate ?? 'unknown'}`,
      id: typeof correction?.id === 'string' ? correction.id : null,
      date: formatDate(workDate),
      weekday: weekdayOf(workDate),
      recordStatusLabel: statusLabel(correction?.record?.status ?? null),
      status: typeof correction?.status === 'string' ? correction.status : null,
      statusLabel:
        typeof correction?.status === 'string'
          ? (CORRECTION_STATUS_LABELS[correction.status] ?? correction.status)
          : null,
      requested: describeRequestedChange(correction),
      reason: typeof correction?.reason === 'string' ? correction.reason : null,
      reviewComment:
        typeof correction?.reviewComment === 'string' && correction.reviewComment.trim() !== ''
          ? correction.reviewComment
          : null,
      decidedOn: formatDate(correction?.reviewedAt ?? null),
      appliedOn: formatDate(correction?.appliedAt ?? null),
      createdAt: formatDate(correction?.createdAt ?? null),
      canCancel: correction?.status === 'PENDING' && typeof correction?.id === 'string',
    }
  })
}

/**
 * Turn a form into the correction payload, or say why it cannot be sent.
 *
 * The server validates the same fields again; this only stops a request that would be refused for
 * a reason the user can see before sending it. The times are converted from the entered wall clock
 * using the browser's timezone, which is the employee's own — the server stores an instant.
 *
 * @param {{ workDate?: string, requestedStatus?: string, checkIn?: string, checkOut?: string,
 *   reason?: string }} form
 * @returns {{ payload: object|null, errors: object }}
 */
export function buildCorrectionPayload(form = {}) {
  const errors = {}

  const workDate = typeof form.workDate === 'string' ? form.workDate.trim() : ''
  if (workDate === '') errors.workDate = 'Choose the date you are correcting.'
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) errors.workDate = 'Use a date in YYYY-MM-DD form.'

  const requestedStatus = typeof form.requestedStatus === 'string' ? form.requestedStatus.trim() : ''
  if (requestedStatus !== '' && !CORRECTABLE_STATUSES.includes(requestedStatus)) {
    errors.requestedStatus = 'Choose one of the listed statuses.'
  }

  const toInstant = (value) => {
    if (typeof value !== 'string' || value.trim() === '') return null
    const date = new Date(`${workDate}T${value.trim()}:00`)
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
  }

  const requestedClockIn = toInstant(form.checkIn)
  const requestedClockOut = toInstant(form.checkOut)

  if (requestedClockIn === undefined) errors.checkIn = 'Use a time in HH:MM form.'
  if (requestedClockOut === undefined) errors.checkOut = 'Use a time in HH:MM form.'

  const reason = typeof form.reason === 'string' ? form.reason.trim() : ''
  if (reason.length < 10) errors.reason = 'Explain the correction in at least 10 characters.'
  else if (reason.length > 500) errors.reason = 'Keep the reason under 500 characters.'

  const asksForChange =
    requestedStatus !== '' ||
    (requestedClockIn !== null && requestedClockIn !== undefined) ||
    (requestedClockOut !== null && requestedClockOut !== undefined)

  if (!asksForChange) {
    errors.requestedStatus = 'Request at least one change: a status, a check-in or a check-out time.'
  }

  if (Object.keys(errors).length > 0) return { payload: null, errors }

  const payload = { workDate, reason }
  if (requestedStatus !== '') payload.requestedStatus = requestedStatus
  if (requestedClockIn !== null && requestedClockIn !== undefined) payload.requestedClockIn = requestedClockIn
  if (requestedClockOut !== null && requestedClockOut !== undefined) payload.requestedClockOut = requestedClockOut

  return { payload, errors: {} }
}
