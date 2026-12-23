import { DASH, businessDatePart, formatBusinessDate, formatDuration, formatInstant } from '../../lib/format.js'
import { todayIsoDate, weekdayOf } from '../../ess/attendanceViewModel.js'

/**
 * Schedule configuration, as data.
 *
 * Everything these screens print is decided here, so the six screens place rows and nothing else.
 * Four rules run through the module, and each is a decision the server already made:
 *
 * - **A shift time is a wall clock, not an instant.** The column is a `@db.Time` and arrives as
 *   `1970-01-01T09:00:00.000Z`. It is read from the string's own digits and printed as written, so a
 *   browser west of the business's zone cannot move `09:00` to `08:00`. Nothing here ever builds a
 *   `Date` from a shift time.
 * - **`crossesMidnight` is derived, never asked.** The server refuses a payload whose flag disagrees
 *   with its two times, so the form derives the flag from them and shows the consequence ("ends the
 *   next day") instead of offering a third control that can contradict the other two.
 * - **A weekly pattern's off days include the weekdays it has no row for.** The resolver treats a
 *   weekday with no row as a weekly off, so this model counts it the same way rather than implying a
 *   pattern of five rows covers only five days.
 * - **An expected day is a window minus its break.** That is the server's own formula
 *   (`expectedWorkMinutes`), reused here so a weekly total on screen and the minutes attendance
 *   expects cannot disagree.
 *
 * Dates are business dates (`YYYY-MM-DD`). "Today" is the viewer's calendar date, taken from
 * `todayIsoDate` and passed in explicitly by every screen, so a test can decide what day it is.
 */

// ---------------------------------------------------------------------------- week

/** The week as the API numbers it: ISO order, Monday first, 1 through 7. */
export const WEEK = Object.freeze([
  Object.freeze({ dayOfWeek: 1, label: 'Monday', short: 'Mon' }),
  Object.freeze({ dayOfWeek: 2, label: 'Tuesday', short: 'Tue' }),
  Object.freeze({ dayOfWeek: 3, label: 'Wednesday', short: 'Wed' }),
  Object.freeze({ dayOfWeek: 4, label: 'Thursday', short: 'Thu' }),
  Object.freeze({ dayOfWeek: 5, label: 'Friday', short: 'Fri' }),
  Object.freeze({ dayOfWeek: 6, label: 'Saturday', short: 'Sat' }),
  Object.freeze({ dayOfWeek: 7, label: 'Sunday', short: 'Sun' }),
])

/** A weekday's full name, or a readable fallback for a number outside 1–7. */
export function dayName(dayOfWeek) {
  return WEEK.find((day) => day.dayOfWeek === Number(dayOfWeek))?.label ?? `Day ${dayOfWeek}`
}

/** A weekday's three-letter name, or `—`. */
export function dayShort(dayOfWeek) {
  return WEEK.find((day) => day.dayOfWeek === Number(dayOfWeek))?.short ?? DASH
}

/** Today as an ISO weekday (1 = Monday … 7 = Sunday), from the viewer's own calendar date. */
export function todayWeekday(now = new Date()) {
  const day = now.getDay()
  return day === 0 ? 7 : day
}

// ---------------------------------------------------------------------------- clocks

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/
const ISO_CLOCK = /T([01]\d|2[0-3]):([0-5]\d)/

/**
 * A stored time as `HH:MM`, or `null`.
 *
 * Accepts both forms the API can produce — a `HH:MM` string and a `@db.Time` column serialised as
 * `1970-01-01T09:00:00.000Z` — and reads the clock from the text. A `Date` is deliberately not
 * constructed: the stored value is a wall clock, and a zone conversion on a wall clock is a bug.
 */
export function wallClock(value) {
  if (typeof value !== 'string') return null

  const trimmed = value.trim()
  if (CLOCK.test(trimmed)) return trimmed

  const match = ISO_CLOCK.exec(trimmed)
  return match === null ? null : `${match[1]}:${match[2]}`
}

/** A clock or instant as whole minutes since midnight, or `null`. */
export function clockMinutes(value) {
  const clock = wallClock(value)
  if (clock === null) return null

  const [hour, minute] = clock.split(':').map(Number)
  return hour * 60 + minute
}

/**
 * Whether a window ends on the following day.
 *
 * `null` when either time is missing or malformed: an answer is owed only when both halves exist.
 * A window of zero length is not "crossing midnight"; it is not a window, and the form says so.
 */
export function crossesMidnightFrom(startTime, endTime) {
  const start = clockMinutes(startTime)
  const end = clockMinutes(endTime)
  if (start === null || end === null) return null

  return end <= start
}

/** The length of a shift window in minutes, mirroring the server's `windowMinutes`. */
export function windowMinutesOf(startTime, endTime, crossesMidnight) {
  const start = clockMinutes(startTime)
  const end = clockMinutes(endTime)
  if (start === null || end === null) return null

  if (crossesMidnight === true) return 1440 - start + end
  if (end > start) return end - start

  return 1440 - start + end
}

/**
 * The minutes attendance expects for a day on this shift: the window minus the unpaid break.
 *
 * The server's `expectedWorkMinutes` exactly, including its behaviour when the configuration is
 * broken: a break longer than the window produces a negative number rather than a floor at zero, and
 * this returns the same negative so a total on screen and the attendance calculation cannot disagree.
 * `expectedLabelOf` is what decides how to print that.
 */
export function expectedMinutesOf(shift) {
  if (shift === null || shift === undefined) return null

  const window = windowMinutesOf(shift.startTime, shift.endTime, shift.crossesMidnight === true)
  if (window === null) return null

  return window - Math.max(0, Number(shift.breakMinutes ?? 0) || 0)
}

/**
 * A minute count as text, naming the one broken configuration instead of printing a dash.
 *
 * A break longer than the window is refused by no endpoint — both numbers are individually legal — so
 * the client has to say what it sees. "Break exceeds window" is the fact; a dash would look like
 * missing data and a negative duration would read as a bug in the page.
 */
export function expectedLabelOf(minutes) {
  if (typeof minutes !== 'number' || Number.isNaN(minutes)) return DASH
  if (minutes < 0) return 'Break exceeds window'

  return formatDuration(minutes)
}

/** A window as the two clocks it is, and the sentence a screen prints. */
export function describeWindow(startTime, endTime, crossesMidnight = null) {
  const start = wallClock(startTime)
  const end = wallClock(endTime)

  if (start === null || end === null) return { start: null, end: null, text: DASH, overnight: false }

  return {
    start,
    end,
    text: `${start} – ${end}`,
    overnight: crossesMidnight === null ? crossesMidnightFrom(start, end) === true : crossesMidnight === true,
  }
}

// ---------------------------------------------------------------------------- status words

/** "Active" or "Inactive" for a record that cannot be deleted, only switched off. */
export function activeStatus(isActive) {
  return isActive === false
    ? { label: 'Inactive', tone: 'neutral', active: false }
    : { label: 'Active', tone: 'success', active: true }
}

/**
 * What switching a record off actually does, in the words of the resolver.
 *
 * These are not generic warnings. Each one is the behaviour of `server/src/attendance/schedulePlan.js`
 * and `scheduleAssignment.service.js`:
 *
 * - an inactive **shift** is not found by the resolver, so its days stop being scheduled — they are
 *   neither expected work nor an absence;
 * - an inactive **work schedule** is refused by `POST /schedule-assignments`, while assignments
 *   already made keep resolving from it, because the resolver reads the assignment and its day rows
 *   and never the schedule's flag;
 * - a cancelled **holiday** drops out of the calendar the resolver applies.
 */
export function deactivationConsequence(kind) {
  if (kind === 'shift') {
    return 'Days on a pattern that names this shift stop being scheduled: attendance will not expect work on them and will not record an absence. A pattern that names it cannot be saved again until another active shift is chosen.'
  }
  if (kind === 'workSchedule') {
    return 'No new assignment can name this pattern. Assignments already made keep resolving from it, so the people on it keep the same week.'
  }
  if (kind === 'holiday') {
    return 'The date stops counting as a holiday for the branches it applies to, and attendance resolution will treat it as an ordinary day.'
  }
  return 'The record stops being offered for new use.'
}

// ---------------------------------------------------------------------------- shifts

export const SHIFT_FILTER_KEYS = Object.freeze(['code', 'isActive'])

const MAX_CODE_LENGTH = 24
const MAX_NAME_LENGTH = 80

/** A form of empty shift values, with the fields the dialog always shows. */
export function emptyShiftValues() {
  return { code: '', name: '', startTime: '', endTime: '', breakMinutes: '0', graceMinutes: '0', isActive: true }
}

/** A stored shift as form values. Times arrive as columns and leave as `HH:MM`. */
export function shiftValuesFrom(shift) {
  return {
    code: typeof shift?.code === 'string' ? shift.code : '',
    name: typeof shift?.name === 'string' ? shift.name : '',
    startTime: wallClock(shift?.startTime) ?? '',
    endTime: wallClock(shift?.endTime) ?? '',
    breakMinutes: String(shift?.breakMinutes ?? 0),
    graceMinutes: String(shift?.graceMinutes ?? 0),
    isActive: shift?.isActive !== false,
  }
}

function wholeNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value)
  if (typeof value !== 'string' || value.trim() === '') return null

  const parsed = Number(value.trim())
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null
}

/**
 * The body `POST /shifts` and `PATCH /shifts/:id` accept.
 *
 * `crossesMidnight` is derived from the two times, which is the only way a payload can agree with
 * itself. Empty numeric inputs become `0`, which is the column default and what "no paid break"
 * means.
 */
export function shiftPayload(values = {}) {
  const startTime = wallClock(values.startTime)
  const endTime = wallClock(values.endTime)

  return {
    code: typeof values.code === 'string' ? values.code.trim() : '',
    name: typeof values.name === 'string' ? values.name.trim() : '',
    startTime: startTime ?? '',
    endTime: endTime ?? '',
    crossesMidnight: crossesMidnightFrom(startTime, endTime) === true,
    breakMinutes: wholeNumber(values.breakMinutes) ?? 0,
    graceMinutes: wholeNumber(values.graceMinutes) ?? 0,
    isActive: values.isActive !== false,
  }
}

/**
 * The values the server will certainly refuse, caught before the round trip.
 *
 * Deliberately a subset of `validateShiftPayload`: it names the same fields with the same wording for
 * the mistakes a person makes, and it never rejects something the server would accept. Whether the
 * window agrees with `crossesMidnight` is not here, because the flag is derived and cannot disagree.
 */
export function localShiftErrors(values = {}) {
  const errors = {}
  const code = typeof values.code === 'string' ? values.code.trim() : ''
  const name = typeof values.name === 'string' ? values.name.trim() : ''

  if (code === '') errors.code = 'is required'
  else if (code.length > MAX_CODE_LENGTH) errors.code = `must be at most ${MAX_CODE_LENGTH} characters`

  if (name === '') errors.name = 'is required'
  else if (name.length > MAX_NAME_LENGTH) errors.name = `must be at most ${MAX_NAME_LENGTH} characters`

  const startTime = wallClock(values.startTime)
  const endTime = wallClock(values.endTime)

  if (startTime === null) errors.startTime = 'must be a time of day in HH:MM format'
  if (endTime === null) errors.endTime = 'must be a time of day in HH:MM format'

  if (startTime !== null && endTime !== null && startTime === endTime) {
    errors.endTime = 'must differ from "startTime": a window of no length is not a shift'
  }

  const breakMinutes = wholeNumber(values.breakMinutes)
  if (breakMinutes === null || breakMinutes < 0 || breakMinutes > 480) {
    errors.breakMinutes = 'must be a whole number of minutes between 0 and 480'
  }

  const graceMinutes = wholeNumber(values.graceMinutes)
  if (graceMinutes === null || graceMinutes < 0 || graceMinutes > 120) {
    errors.graceMinutes = 'must be a whole number of minutes between 0 and 120'
  }

  return errors
}

/**
 * Server field errors, split into the fields the form has and the ones it derives.
 *
 * `crossesMidnight` is not a control, so an error naming it has nowhere to sit under. It is returned
 * as `window` and rendered beside the derived sentence instead — a validation message with no field
 * is a message the reader never sees.
 */
export function mapShiftFieldErrors(fieldErrors = {}) {
  const fields = {}
  let window = null

  for (const [field, message] of Object.entries(fieldErrors ?? {})) {
    if (field === 'crossesMidnight') window = message
    else fields[field] = message
  }

  return { fields, window }
}

/** One shift as a list row. */
export function describeShiftRow(shift) {
  const window = describeWindow(shift?.startTime, shift?.endTime, shift?.crossesMidnight)
  const expected = expectedMinutesOf(shift)
  const status = activeStatus(shift?.isActive)
  const breakMinutes = Number(shift?.breakMinutes ?? 0) || 0
  const graceMinutes = Number(shift?.graceMinutes ?? 0) || 0

  return {
    id: shift?.id ?? null,
    code: typeof shift?.code === 'string' ? shift.code : DASH,
    name: typeof shift?.name === 'string' ? shift.name : DASH,
    start: window.start,
    end: window.end,
    window: window.text,
    overnight: window.overnight,
    expectedMinutes: expected,
    expected: expectedLabelOf(expected),
    expectedInvalid: typeof expected === 'number' && expected < 0,
    breakMinutes,
    breakLabel: breakMinutes > 0 ? formatDuration(breakMinutes) : DASH,
    graceLabel: graceMinutes > 0 ? formatDuration(graceMinutes) : DASH,
    status,
    isActive: status.active,
    created: formatInstant(shift?.createdAt),
  }
}

/** A shift's whole record, for the read-only fact list under its name. */
export function describeShiftFacts(shift) {
  const row = describeShiftRow(shift)

  return [
    { label: 'Code', value: row.code },
    { label: 'Window', value: row.window },
    { label: 'Ends', value: row.overnight ? 'On the following day' : 'On the same day' },
    { label: 'Expected work', value: row.expected },
    { label: 'Unpaid break', value: row.breakLabel },
    { label: 'Grace', value: row.graceLabel },
    { label: 'Status', value: row.status.label },
    { label: 'Recorded', value: row.created },
  ]
}

/** `DAYCODE — Day shift`, or the name alone when there is no code. */
export function shiftOptionLabel(shift) {
  const code = typeof shift?.code === 'string' ? shift.code : ''
  const name = typeof shift?.name === 'string' ? shift.name : ''
  const window = describeWindow(shift?.startTime, shift?.endTime, shift?.crossesMidnight)

  const head = code === '' ? name : name === '' ? code : `${code} — ${name}`
  return `${head} (${window.text})`
}

/** An id → shift table from reference rows. */
export function shiftsById(rows) {
  const table = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (typeof row?.id === 'string') table.set(row.id, row)
  }
  return table
}

/**
 * Shifts a pattern row may name.
 *
 * A new choice has to be an active shift, because the service refuses a pattern that references an
 * inactive one. The shift a row already names stays in the list even when it has since been
 * deactivated: dropping it would silently rewrite the pattern to a different shift the next time
 * somebody saved the form.
 */
export function patternShiftOptions(shifts, days = []) {
  const rows = Array.isArray(shifts) ? shifts : []
  const referenced = new Set(
    (Array.isArray(days) ? days : []).map((day) => day?.shiftId).filter((id) => typeof id === 'string'),
  )

  return rows
    .filter((shift) => shift?.isActive !== false || referenced.has(shift.id))
    .map((shift) => ({
      value: shift.id,
      label:
        shift.isActive === false
          ? `${shiftOptionLabel(shift)} — inactive`
          : shiftOptionLabel(shift),
    }))
}

// ---------------------------------------------------------------------------- work schedules

export const SCHEDULE_FILTER_KEYS = Object.freeze(['code', 'branchId', 'isActive'])

/** One row per weekday, all off, which is the only honest starting point for a pattern. */
export function emptyScheduleValues() {
  return {
    code: '',
    name: '',
    branchId: '',
    isActive: true,
    days: WEEK.map((day) => ({ dayOfWeek: day.dayOfWeek, isWorkingDay: false, shiftId: '' })),
  }
}

/** A stored schedule as form values. A weekday with no stored row is off. */
export function scheduleValuesFrom(schedule) {
  const stored = new Map(
    (Array.isArray(schedule?.days) ? schedule.days : [])
      .filter((day) => day?.dayOfWeek !== undefined)
      .map((day) => [Number(day.dayOfWeek), day]),
  )

  return {
    code: typeof schedule?.code === 'string' ? schedule.code : '',
    name: typeof schedule?.name === 'string' ? schedule.name : '',
    branchId: typeof schedule?.branchId === 'string' ? schedule.branchId : '',
    isActive: schedule?.isActive !== false,
    days: WEEK.map((day) => {
      const row = stored.get(day.dayOfWeek)
      if (row === undefined) return { dayOfWeek: day.dayOfWeek, isWorkingDay: false, shiftId: '' }

      return {
        dayOfWeek: day.dayOfWeek,
        isWorkingDay: row.isWorkingDay === true,
        shiftId:
          row.isWorkingDay === true && typeof row.shiftId === 'string'
            ? row.shiftId
            : typeof row.shiftId === 'string'
              ? row.shiftId
              : '',
      }
    }),
  }
}

/**
 * The body `POST /work-schedules` and `PATCH /work-schedules/:id` accept.
 *
 * The pattern is written whole, all seven rows, on every save: the server replaces the pattern inside
 * one transaction, and a partial list would leave weekdays that nobody chose.
 */
export function schedulePayload(values = {}) {
  const days = Array.isArray(values.days) ? values.days : []

  return {
    code: typeof values.code === 'string' ? values.code.trim() : '',
    name: typeof values.name === 'string' ? values.name.trim() : '',
    branchId: typeof values.branchId === 'string' && values.branchId !== '' ? values.branchId : null,
    isActive: values.isActive !== false,
    days: WEEK.map((day) => {
      const row = days.find((entry) => Number(entry?.dayOfWeek) === day.dayOfWeek) ?? {}
      const isWorkingDay = row.isWorkingDay === true

      return {
        dayOfWeek: day.dayOfWeek,
        isWorkingDay,
        shiftId: isWorkingDay && typeof row.shiftId === 'string' && row.shiftId !== '' ? row.shiftId : null,
      }
    }),
  }
}

/**
 * The pattern mistakes that can be named before the round trip, keyed the way the server keys them.
 *
 * A working day without a shift is the one the server states per row (`days[3].shiftId`), so it is
 * reported here under the same name and mapped back onto the weekday by `mapScheduleFieldErrors`.
 */
export function localScheduleErrors(values = {}) {
  const errors = {}
  const code = typeof values.code === 'string' ? values.code.trim() : ''
  const name = typeof values.name === 'string' ? values.name.trim() : ''

  if (code === '') errors.code = 'is required'
  else if (code.length > MAX_CODE_LENGTH) errors.code = `must be at most ${MAX_CODE_LENGTH} characters`

  if (name === '') errors.name = 'is required'
  else if (name.length > MAX_NAME_LENGTH) errors.name = `must be at most ${MAX_NAME_LENGTH} characters`

  const days = Array.isArray(values.days) ? values.days : []
  if (days.length === 0) errors.days = 'must be an array of 1 to 7 weekday entries'

  const missing = days
    .map((day, index) => ({ day, index }))
    .filter(({ day }) => day?.isWorkingDay === true && (typeof day?.shiftId !== 'string' || day.shiftId === ''))

  for (const { day, index } of missing) {
    const position = WEEK.findIndex((entry) => entry.dayOfWeek === Number(day.dayOfWeek))
    errors[`days[${position === -1 ? index : position}].shiftId`] = `${dayName(day.dayOfWeek)} is a working day with no shift`
  }

  return errors
}

/**
 * Server field errors for a pattern, split into the three scalar fields and the weekday rows.
 *
 * The server names a row `days[3].shiftId` — an index into the body it received, which is not the
 * weekday a person is looking at. This maps the index back through the values that were sent, so the
 * message sits under the row it is about rather than under the fourth row of the form.
 */
export function mapScheduleFieldErrors(fieldErrors = {}, { days = [] } = {}) {
  const fields = {}
  const dayErrors = {}
  const order = Array.isArray(days) ? days : []

  for (const [field, message] of Object.entries(fieldErrors ?? {})) {
    const rowMatch = /^days\[(\d+)\](?:\.\w+)?$/.exec(field)
    if (rowMatch !== null) {
      const index = Number(rowMatch[1])
      const dayOfWeek = Number(order[index]?.dayOfWeek ?? index + 1)
      dayErrors[dayOfWeek] = message
      continue
    }

    fields[field] = message
  }

  return { fields, dayErrors }
}

/**
 * The pattern as seven rows, whether or not the schedule has a row for each weekday.
 *
 * A weekday the schedule does not mention is marked `hasRow: false`: the resolver treats it as an off
 * day, and a screen that simply omitted it would suggest the week had five days.
 */
export function describeScheduleDays(days, { shiftsById: shiftTable = null } = {}) {
  const stored = new Map(
    (Array.isArray(days) ? days : [])
      .filter((day) => day?.dayOfWeek !== undefined)
      .map((day) => [Number(day.dayOfWeek), day]),
  )

  return WEEK.map((week) => {
    const row = stored.get(week.dayOfWeek)
    if (row === undefined) {
      return {
        dayOfWeek: week.dayOfWeek,
        label: week.label,
        short: week.short,
        hasRow: false,
        isWorkingDay: false,
        shiftId: null,
        shift: null,
        shiftLabel: null,
        window: null,
        overnight: false,
        expectedMinutes: null,
        expectedLabel: DASH,
        unresolved: false,
      }
    }

    const shift = resolveShift(row, shiftTable)
    const window = shift === null ? null : describeWindow(shift.startTime, shift.endTime, shift.crossesMidnight)
    const unresolved = row.isWorkingDay === true && isUnresolved(row, shift, shiftTable)

    return {
      dayOfWeek: week.dayOfWeek,
      label: week.label,
      short: week.short,
      hasRow: true,
      isWorkingDay: row.isWorkingDay === true,
      shiftId: typeof row.shiftId === 'string' ? row.shiftId : null,
      shift,
      shiftLabel: shift === null ? null : [shift.code, shift.name].filter(Boolean).join(' — '),
      window: window === null ? null : window.text,
      overnight: window === null ? false : window.overnight,
      expectedMinutes: expectedOf(shift),
      expectedLabel: expectedLabelOf(expectedOf(shift)),
      unresolved,
    }
  })
}

/**
 * The expected minutes of a day, or `null` when they cannot be known.
 *
 * The shift embedded in a day row carries its window but not its break, so the expected minutes are
 * only computable from the shift reference list. Reporting the window as the expectation would
 * quietly overstate every pattern by the length of its break, so an unknown break is reported as
 * unknown and the weekly total says so.
 */
function expectedOf(shift) {
  if (shift === null) return null
  return typeof shift.breakMinutes === 'number' ? expectedMinutesOf(shift) : null
}

/** The shift a day row names, preferring the full row from the reference list when it is loaded. */
function resolveShift(day, shiftTable) {
  const id = typeof day?.shiftId === 'string' ? day.shiftId : null
  if (id === null) return null

  const fromTable = shiftTable === null ? undefined : shiftTable.get(id)
  if (fromTable !== undefined) return fromTable

  return day?.shift ?? null
}

/**
 * Whether a working day would not resolve to a scheduled day.
 *
 * Only answerable when the shift list is loaded: the day rows embed a shift without its `isActive`
 * flag, so the reference list is the only place this client can learn that a pattern names a shift
 * that has since been switched off.
 */
function isUnresolved(day, shift, shiftTable) {
  if (typeof day?.shiftId !== 'string') return true
  if (shift === null) return shiftTable !== null

  return shiftTable === null ? false : shift.isActive === false
}

/** The totals a pattern comes to, counted the way the resolver counts them. */
export function summarizePattern(grid) {
  const rows = Array.isArray(grid) ? grid : []
  const working = rows.filter((row) => row.isWorkingDay)
  const unresolved = working.filter((row) => row.unresolved)
  const scheduled = working.filter((row) => row.unresolved !== true)
  const known = scheduled.filter((row) => typeof row.expectedMinutes === 'number')
  const weeklyMinutes = known.reduce((total, row) => total + row.expectedMinutes, 0)
  const weeklyKnown = known.length === scheduled.length

  return {
    workingDays: working.length,
    offDays: rows.length - working.length,
    missingRows: rows.filter((row) => row.hasRow === false).length,
    unresolvedDays: unresolved.length,
    weeklyMinutes,
    weeklyKnown,
    weeklyValid: weeklyKnown && weeklyMinutes >= 0,
    weeklyLabel: weeklyKnown ? expectedLabelOf(weeklyMinutes) : DASH,
  }
}

/** One work schedule as a list row, with the grid the list draws beside it. */
export function describeScheduleRow(schedule, { shiftsById: shiftTable = null, branchLabel = null } = {}) {
  const grid = describeScheduleDays(schedule?.days, { shiftsById: shiftTable })
  const totals = summarizePattern(grid)
  const status = activeStatus(schedule?.isActive)
  const shiftCodes = [
    ...new Set(
      grid
        .filter((row) => row.isWorkingDay && row.shift !== null)
        .map((row) => row.shift.code)
        .filter((code) => typeof code === 'string' && code !== ''),
    ),
  ]

  const parts = [`${totals.workingDays} working ${totals.workingDays === 1 ? 'day' : 'days'}`]
  if (shiftCodes.length > 0) parts.push(shiftCodes.join(', '))
  if (totals.unresolvedDays > 0) {
    parts.push(`${totals.unresolvedDays} with no active shift`)
  }

  return {
    id: schedule?.id ?? null,
    code: typeof schedule?.code === 'string' ? schedule.code : DASH,
    name: typeof schedule?.name === 'string' ? schedule.name : DASH,
    branchLabel: schedule?.branchId
      ? (branchLabel ?? 'A branch outside your lists')
      : 'Organisation-wide',
    grid,
    shiftCodes,
    workingLabel: totals.workingDays === 0 ? 'No working days' : parts.join(' · '),
    status,
    isActive: status.active,
    created: formatInstant(schedule?.createdAt),
    ...totals,
  }
}

/** A work schedule's whole record, for the fact list on its page. */
export function describeScheduleFacts(schedule, options = {}) {
  const row = describeScheduleRow(schedule, options)

  return [
    { label: 'Code', value: row.code },
    { label: 'Applies to', value: row.branchLabel },
    { label: 'Working days', value: `${row.workingDays} of 7` },
    { label: 'Expected week', value: row.weeklyLabel },
    { label: 'Status', value: row.status.label },
    { label: 'Recorded', value: row.created },
  ]
}

/**
 * Which patterns work on a given weekday, and on which shift.
 *
 * A day view of *configuration*, not a roster: the API publishes no assignment-by-date read, so the
 * only honest answer to "who works Thursday" is "these patterns have Thursday as a working day".
 * The screen says so instead of implying it knows who is on which pattern.
 */
export function dayView(schedules, dayOfWeek, { shiftsById: shiftTable = null } = {}) {
  const weekday = Number(dayOfWeek)
  const rows = []
  let offCount = 0
  let totalMinutes = 0
  let unknownExpectations = 0

  for (const schedule of Array.isArray(schedules) ? schedules : []) {
    const described = describeScheduleRow(schedule, { shiftsById: shiftTable })
    const day = described.grid.find((row) => row.dayOfWeek === weekday)

    if (day === undefined || day.isWorkingDay !== true || day.unresolved === true) {
      offCount += 1
      continue
    }

    if (typeof day.expectedMinutes === 'number') totalMinutes += day.expectedMinutes
    else unknownExpectations += 1

    rows.push({
      scheduleId: described.id,
      code: described.code,
      name: described.name,
      shiftLabel: day.shiftLabel,
      window: day.window,
      overnight: day.overnight,
      expected: day.expectedLabel,
      expectedMinutes: day.expectedMinutes,
      branchLabel: described.branchLabel,
    })
  }

  return {
    dayOfWeek: weekday,
    label: dayName(weekday),
    rows,
    workingCount: rows.length,
    offCount,
    totalMinutes,
    unknownExpectations,
    totalLabel: unknownExpectations > 0 ? DASH : expectedLabelOf(totalMinutes),
  }
}

// ---------------------------------------------------------------------------- holidays

export const HOLIDAY_FILTER_KEYS = Object.freeze(['branchId', 'holidayType', 'isActive'])

/** The four types the server's enum defines, with the wording the interface uses. */
export const HOLIDAY_TYPES = Object.freeze([
  Object.freeze({ value: 'PUBLIC', label: 'Public', tone: 'info' }),
  Object.freeze({ value: 'COMPANY', label: 'Company', tone: 'success' }),
  Object.freeze({ value: 'OPTIONAL', label: 'Optional', tone: 'warning' }),
  Object.freeze({ value: 'RESTRICTED', label: 'Restricted', tone: 'neutral' }),
])

/** A type's label, or the code itself when this build does not know it. */
export function holidayTypeLabel(type) {
  return HOLIDAY_TYPES.find((entry) => entry.value === type)?.label ?? type ?? DASH
}

/** A type's badge tone, or `neutral`. */
export function holidayTypeTone(type) {
  return HOLIDAY_TYPES.find((entry) => entry.value === type)?.tone ?? 'neutral'
}

/** The type picker's options. */
export function holidayTypeOptions() {
  return HOLIDAY_TYPES.map((entry) => ({ value: entry.value, label: entry.label }))
}

/**
 * A holiday form's starting values.
 *
 * The date defaults to today: a holiday is nearly always entered for a date somebody is looking at,
 * and an empty date input is the one field a person forgets to fill.
 */
export function emptyHolidayValues({ today = todayIsoDate(), branchId = '' } = {}) {
  return {
    name: '',
    holidayDate: today,
    holidayType: 'PUBLIC',
    branchId,
    isRecurringAnnually: false,
    isActive: true,
  }
}

/** A stored holiday as form values. The date column is a `@db.Date`, so only its day part survives. */
export function holidayValuesFrom(holiday) {
  return {
    name: typeof holiday?.name === 'string' ? holiday.name : '',
    holidayDate: businessDatePart(holiday?.holidayDate) ?? '',
    holidayType: typeof holiday?.holidayType === 'string' ? holiday.holidayType : 'PUBLIC',
    branchId: typeof holiday?.branchId === 'string' ? holiday.branchId : '',
    isRecurringAnnually: holiday?.isRecurringAnnually === true,
    isActive: holiday?.isActive !== false,
  }
}

/** The body `POST /holidays` and `PATCH /holidays/:id` accept. */
export function holidayPayload(values = {}) {
  return {
    name: typeof values.name === 'string' ? values.name.trim() : '',
    holidayDate: businessDatePart(values.holidayDate) ?? '',
    holidayType: values.holidayType,
    branchId: typeof values.branchId === 'string' && values.branchId !== '' ? values.branchId : null,
    isRecurringAnnually: values.isRecurringAnnually === true,
    isActive: values.isActive !== false,
  }
}

/** The holiday mistakes a form can name before the round trip. */
export function localHolidayErrors(values = {}) {
  const errors = {}
  const name = typeof values.name === 'string' ? values.name.trim() : ''

  if (name === '') errors.name = 'is required'
  else if (name.length > 120) errors.name = 'must be at most 120 characters'

  if (businessDatePart(values.holidayDate) === null) errors.holidayDate = 'is required as a calendar date'

  if (typeof values.holidayType !== 'string' || values.holidayType === '') {
    errors.holidayType = 'is required'
  }

  return errors
}

/**
 * One holiday as a list row.
 *
 * `labelOf` resolves a branch id to a name from the branch reference; `branchLabel` is the fallback
 * for a caller that already knows the one branch it is showing. A branch this account cannot read is
 * reported as such rather than printed as an id.
 */
export function describeHolidayRow(holiday, { today = todayIsoDate(), branchLabel = null, labelOf = null } = {}) {
  const date = businessDatePart(holiday?.holidayDate)
  const status = activeStatus(holiday?.isActive)

  return {
    id: holiday?.id ?? null,
    name: typeof holiday?.name === 'string' ? holiday.name : DASH,
    date,
    dateLabel: date === null ? DASH : formatBusinessDate(date),
    weekday: date === null ? null : weekdayOf(date),
    type: typeof holiday?.holidayType === 'string' ? holiday.holidayType : null,
    typeLabel: holidayTypeLabel(holiday?.holidayType),
    typeTone: holidayTypeTone(holiday?.holidayType),
    scope:
      typeof holiday?.branchId === 'string'
        ? (labelOf?.(holiday.branchId) ?? branchLabel ?? 'A branch outside your lists')
        : 'Organisation-wide',
    isBranchSpecific: typeof holiday?.branchId === 'string',
    recurring: holiday?.isRecurringAnnually === true,
    recurringLabel: holiday?.isRecurringAnnually === true ? 'Repeats annually' : DASH,
    status,
    isActive: status.active,
    isUpcoming: date !== null && today !== undefined && date >= today,
  }
}

/**
 * The holidays that still lie ahead, soonest first.
 *
 * Cancelled ones are left out because the resolver leaves them out: `holidayApplicability` matches
 * `isActive: true`, so a cancelled date is an ordinary day and listing it under "next holidays"
 * would promise a day off nobody will get.
 */
export function upcomingHolidays(rows, { today = todayIsoDate(), limit = null } = {}) {
  const ahead = (Array.isArray(rows) ? rows : [])
    .map((holiday) => describeHolidayRow(holiday, { today }))
    .filter((row) => row.isActive && row.isUpcoming && row.date !== null)
    .sort((left, right) => left.date.localeCompare(right.date))

  return limit === null ? ahead : ahead.slice(0, limit)
}

/**
 * Holidays grouped by calendar year, oldest year first.
 *
 * This is a grouping of the rows in hand, not a year report: the endpoint has no year filter and no
 * year grouping, so the screen must say when the list it grouped was one page of a longer one.
 */
export function groupHolidaysByYear(rows, options = {}) {
  const described = (Array.isArray(rows) ? rows : []).map((holiday) => describeHolidayRow(holiday, options))
  const byYear = new Map()

  for (const row of described) {
    const year = row.date === null ? 'Undated' : row.date.slice(0, 4)
    const group = byYear.get(year) ?? []
    group.push(row)
    byYear.set(year, group)
  }

  return [...byYear.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([year, group]) => ({
      year,
      rows: group.sort((left, right) => String(left.date).localeCompare(String(right.date))),
      count: group.length,
    }))
}

// ---------------------------------------------------------------------------- assignments

export const ASSIGNMENT_STATE = Object.freeze({
  CURRENT: 'current',
  UPCOMING: 'upcoming',
  ENDED: 'ended',
  UNKNOWN: 'unknown',
})

const ASSIGNMENT_STATE_WORDS = Object.freeze({
  [ASSIGNMENT_STATE.CURRENT]: { label: 'In force', tone: 'success' },
  [ASSIGNMENT_STATE.UPCOMING]: { label: 'Starts later', tone: 'info' },
  [ASSIGNMENT_STATE.ENDED]: { label: 'Ended', tone: 'neutral' },
  [ASSIGNMENT_STATE.UNKNOWN]: { label: 'Undated', tone: 'neutral' },
})

/** Where an assignment stands on a business date. */
export function assignmentState(assignment, { today = todayIsoDate() } = {}) {
  const from = businessDatePart(assignment?.effectiveFrom)
  const to = businessDatePart(assignment?.effectiveTo)

  if (from === null) return ASSIGNMENT_STATE.UNKNOWN
  if (today !== undefined && from > today) return ASSIGNMENT_STATE.UPCOMING
  if (to !== null && today !== undefined && to < today) return ASSIGNMENT_STATE.ENDED

  return ASSIGNMENT_STATE.CURRENT
}

/** The words for a state, with a badge tone. */
export function assignmentStateWords(state) {
  return ASSIGNMENT_STATE_WORDS[state] ?? { label: state ?? DASH, tone: 'neutral' }
}

/** One assignment as a row: the pattern it names, its window of dates, and where it stands. */
export function describeAssignmentRow(assignment, { today = todayIsoDate(), schedulesById: table = null } = {}) {
  const from = businessDatePart(assignment?.effectiveFrom)
  const to = businessDatePart(assignment?.effectiveTo)
  const state = assignmentState(assignment, { today })
  const words = assignmentStateWords(state)
  const embedded = assignment?.workSchedule ?? (table === null ? null : table.get(assignment?.workScheduleId) ?? null)

  return {
    id: assignment?.id ?? null,
    scheduleId: typeof assignment?.workScheduleId === 'string' ? assignment.workScheduleId : null,
    scheduleLabel:
      embedded === null
        ? 'A pattern outside your lists'
        : [embedded.code, embedded.name].filter(Boolean).join(' — '),
    effectiveFrom: from,
    effectiveTo: to,
    fromLabel: from === null ? DASH : formatBusinessDate(from),
    toLabel: to === null ? 'No end date' : formatBusinessDate(to),
    isOpenEnded: to === null,
    state,
    stateLabel: words.label,
    stateTone: words.tone,
  }
}

/**
 * What an employee's assignments come to today, and what changes next.
 *
 * At most one assignment is in force — the server's exclusion constraint guarantees it — so the
 * interesting facts are whether one exists at all and when the next one starts.
 */
export function assignmentSummary(rows, { today = todayIsoDate() } = {}) {
  const described = (Array.isArray(rows) ? rows : [])
    .map((assignment) => describeAssignmentRow(assignment, { today }))
    .sort((left, right) => String(right.effectiveFrom).localeCompare(String(left.effectiveFrom)))

  const current = described.find((row) => row.state === ASSIGNMENT_STATE.CURRENT) ?? null
  const upcoming = described
    .filter((row) => row.state === ASSIGNMENT_STATE.UPCOMING)
    .sort((left, right) => String(left.effectiveFrom).localeCompare(String(right.effectiveFrom)))[0] ?? null

  return {
    rows: described,
    current,
    upcoming,
    endedCount: described.filter((row) => row.state === ASSIGNMENT_STATE.ENDED).length,
    hasGap: current === null,
    nextChange: upcoming === null ? null : upcoming.effectiveFrom,
  }
}

/** A new assignment's starting values: the pattern in force is offered as the one to continue. */
export function emptyAssignmentValues({ employeeId = '', workScheduleId = '', today = todayIsoDate() } = {}) {
  return { employeeId, workScheduleId, effectiveFrom: today, effectiveTo: '' }
}

/** The body `POST /schedule-assignments` accepts. An empty end date is "no end", sent as `null`. */
export function assignmentPayload(values = {}) {
  const from = businessDatePart(values.effectiveFrom)
  const to = businessDatePart(values.effectiveTo)

  return {
    employeeId: typeof values.employeeId === 'string' ? values.employeeId : '',
    workScheduleId: typeof values.workScheduleId === 'string' ? values.workScheduleId : '',
    effectiveFrom: from ?? '',
    effectiveTo: to,
  }
}

/** The mistakes a new assignment can name before the round trip. Overlap is the server's to answer. */
export function localAssignmentErrors(values = {}) {
  const errors = {}

  if (typeof values.employeeId !== 'string' || values.employeeId === '') errors.employeeId = 'is required'
  if (typeof values.workScheduleId !== 'string' || values.workScheduleId === '') {
    errors.workScheduleId = 'is required'
  }

  const from = businessDatePart(values.effectiveFrom)
  const to = businessDatePart(values.effectiveTo)

  if (from === null) errors.effectiveFrom = 'is required as a calendar date'
  if (to !== null && from !== null && to < from) {
    errors.effectiveTo = 'must not be before "effectiveFrom"'
  }

  return errors
}

/** The body `PATCH /schedule-assignments/:id` accepts. It is the only field the endpoint takes. */
export function closePayload(values = {}) {
  return { effectiveTo: businessDatePart(values?.effectiveTo) ?? '' }
}

/** The mistakes closing an assignment can name before the round trip. */
export function closeAssignmentErrors(values = {}, assignment = null) {
  const errors = {}
  const date = businessDatePart(values?.effectiveTo)
  const start = businessDatePart(assignment?.effectiveFrom)

  if (date === null) errors.effectiveTo = 'is required as a calendar date'
  else if (start !== null && date < start) {
    errors.effectiveTo = 'must not be before the assignment start'
  }

  return errors
}

/** The pattern picker's options: an assignment may only name an active schedule. */
export function scheduleOptions(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row?.isActive !== false && typeof row?.id === 'string')
    .map((row) => ({
      value: row.id,
      label: [row.code, row.name].filter(Boolean).join(' — '),
    }))
}

/** An id → work schedule table, for rows that carry an id and no name. */
export function schedulesById(rows) {
  const table = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (typeof row?.id === 'string') table.set(row.id, row)
  }
  return table
}

// ---------------------------------------------------------------------------- filters

/** The boolean an `isActive` filter select holds, as the string the URL and the API use. */
export function booleanOptions(label) {
  return [
    { value: 'true', label },
    { value: 'false', label: 'Inactive' },
  ]
}

export default {
  ASSIGNMENT_STATE,
  HOLIDAY_TYPES,
  WEEK,
}

