import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import {
  SCHEDULE_ROUTES,
  assignmentsPath,
  isSchedulePath,
  workSchedulePath,
} from '../src/modules/schedule/paths.js'
import {
  HOLIDAY_FILTER_KEYS as CLIENT_HOLIDAY_FILTERS,
  SCHEDULE_FILTER_KEYS as CLIENT_SCHEDULE_FILTERS,
  SHIFT_FILTER_KEYS as CLIENT_SHIFT_FILTERS,
} from '../src/modules/schedule/viewModel.js'
import { HOLIDAY_SORT_FIELDS, SCHEDULE_SORT_FIELDS } from '../src/api/schedule.js'
import {
  HOLIDAY_RULES as SERVER_HOLIDAY_RULES,
  MAX_BREAK_MINUTES,
  MAX_GRACE_MINUTES,
  SCHEDULE_LIST_FILTERS as SERVER_SCHEDULE_FILTERS,
  SHIFT_LIST_FILTERS as SERVER_SHIFT_FILTERS,
  SHIFT_RULES as SERVER_SHIFT_RULES,
} from '../../server/src/validation/schedule.validation.js'
const SERVER_HOLIDAY_TYPES = SERVER_HOLIDAY_RULES.holidayType.values

import {
  ASSIGNMENT_STATE,
  HOLIDAY_TYPES,
  WEEK,
  assignmentPayload,
  assignmentState,
  assignmentSummary,
  booleanOptions,
  closeAssignmentErrors,
  closePayload,
  crossesMidnightFrom,
  dayName,
  dayView,
  deactivationConsequence,
  describeAssignmentRow,
  describeHolidayRow,
  describeScheduleDays,
  describeScheduleRow,
  describeShiftRow,
  describeWindow,
  emptyAssignmentValues,
  emptyHolidayValues,
  emptyScheduleValues,
  emptyShiftValues,
  expectedLabelOf,
  expectedMinutesOf,
  groupHolidaysByYear,
  holidayPayload,
  holidayTypeLabel,
  holidayTypeOptions,
  holidayValuesFrom,
  localAssignmentErrors,
  localHolidayErrors,
  localScheduleErrors,
  localShiftErrors,
  mapScheduleFieldErrors,
  mapShiftFieldErrors,
  patternShiftOptions,
  scheduleOptions,
  schedulePayload,
  scheduleValuesFrom,
  shiftOptionLabel,
  shiftPayload,
  shiftValuesFrom,
  summarizePattern,
  todayWeekday,
  upcomingHolidays,
  wallClock,
  windowMinutesOf,
} from '../src/modules/schedule/viewModel.js'

// ------------------------------------------------------------------ fixtures

/** A shift as the API sends it: a `@db.Time` column serialised as an instant on 1970-01-01. */
const dayShift = {
  id: 'shift-day',
  code: 'DAY',
  name: 'Day shift',
  startTime: '1970-01-01T09:00:00.000Z',
  endTime: '1970-01-01T17:00:00.000Z',
  crossesMidnight: false,
  breakMinutes: 60,
  graceMinutes: 10,
  isActive: true,
  createdAt: '2026-01-05T08:00:00.000Z',
}

const nightShift = {
  id: 'shift-night',
  code: 'NIGHT',
  name: 'Night shift',
  startTime: '1970-01-01T22:00:00.000Z',
  endTime: '1970-01-01T06:00:00.000Z',
  crossesMidnight: true,
  breakMinutes: 30,
  graceMinutes: 5,
  isActive: false,
}

/** Monday to Friday on the day shift, Saturday and Sunday off — the shape most patterns take. */
const weekdays = {
  id: 'ws-std5',
  code: 'STD-5',
  name: 'Standard five day',
  branchId: null,
  isActive: true,
  createdAt: '2026-01-06T08:00:00.000Z',
  days: [1, 2, 3, 4, 5].map((dayOfWeek) => ({
    dayOfWeek,
    isWorkingDay: true,
    shiftId: dayShift.id,
    shift: dayShift,
  })),
}

const shiftTable = new Map([
  [dayShift.id, dayShift],
  [nightShift.id, nightShift],
])

// ------------------------------------------------------------------ routes

test('a work schedule has a page, and the path escapes the id it is built from', () => {
  assert.equal(workSchedulePath({ id: 'ws-1' }), '/schedule/work-schedules/ws-1')
  assert.equal(workSchedulePath('ws-1'), workSchedulePath({ id: 'ws-1' }))
  assert.equal(workSchedulePath({ id: 'a/b' }), '/schedule/work-schedules/a%2Fb')
  assert.equal(workSchedulePath({}), null)
  assert.equal(workSchedulePath(null), null)
})

test('the assignments screen takes its employee as a query parameter', () => {
  assert.equal(assignmentsPath(), SCHEDULE_ROUTES.ASSIGNMENTS)
  assert.equal(assignmentsPath({ employeeId: 'emp-1' }), '/schedule/assignments?employeeId=emp-1')
  assert.equal(assignmentsPath({ employeeId: '' }), SCHEDULE_ROUTES.ASSIGNMENTS)
})

test('only a path inside /schedule counts as a schedule path', () => {
  assert.equal(isSchedulePath('/schedule'), true)
  assert.equal(isSchedulePath('/schedule/holidays'), true)
  assert.equal(isSchedulePath('/schedules/holidays'), false)
  assert.equal(isSchedulePath('/admin/schedule'), false)
  assert.equal(isSchedulePath(null), false)
})

test('every schedule route constant is a path the router table actually declares', async () => {
  const source = await readFile(new URL('../src/app/routes/scheduleRoutes.jsx', import.meta.url), 'utf8')

  for (const [name, path] of Object.entries(SCHEDULE_ROUTES)) {
    assert.ok(source.includes(`path: SCHEDULE_ROUTES.${name}`), `${name} (${path}) has no route`)
  }

  const declared = [...source.matchAll(/path: SCHEDULE_ROUTES\.(\w+)/g)].map((match) => match[1])
  assert.deepEqual(declared.sort(), Object.keys(SCHEDULE_ROUTES).sort())
})

// ------------------------------------------------------------------ clocks

test('a shift time is read from its own digits, never converted through a Date', () => {
  assert.equal(wallClock('09:00'), '09:00')
  assert.equal(wallClock('1970-01-01T09:00:00.000Z'), '09:00')
  assert.equal(wallClock('1970-01-01T22:05:00.000Z'), '22:05')
  assert.equal(wallClock(' 07:30 '), '07:30')
  assert.equal(wallClock('9:00'), null)
  assert.equal(wallClock('24:00'), null)
  assert.equal(wallClock(''), null)
  assert.equal(wallClock(null), null)
  assert.equal(wallClock(undefined), null)
})

test('a window that ends before it starts crosses midnight, and one with no length is not a window', () => {
  assert.equal(crossesMidnightFrom('09:00', '17:00'), false)
  assert.equal(crossesMidnightFrom('22:00', '06:00'), true)
  assert.equal(crossesMidnightFrom('00:00', '23:59'), false)
  assert.equal(crossesMidnightFrom('09:00', '09:00'), true)
  assert.equal(crossesMidnightFrom('09:00', ''), null)
  assert.equal(crossesMidnightFrom(null, null), null)
})

test('the window length follows the server formula, including across midnight', () => {
  assert.equal(windowMinutesOf('09:00', '17:00', false), 480)
  assert.equal(windowMinutesOf('22:00', '06:00', true), 480)
  assert.equal(windowMinutesOf('09:00', '09:00', true), 1440)
  assert.equal(windowMinutesOf('bad', '09:00', false), null)
})

test('expected minutes are the window minus the break, which is what attendance expects', () => {
  assert.equal(expectedMinutesOf(dayShift), 420)
  assert.equal(expectedMinutesOf(nightShift), 450)
  assert.equal(expectedMinutesOf({ ...dayShift, breakMinutes: 0 }), 480)
  // The server floors the break at zero but not the result: a break longer than the window is negative.
  assert.equal(expectedMinutesOf({ ...dayShift, breakMinutes: 9000 }), -8520)
  assert.equal(expectedMinutesOf(null), null)
})

test('expected minutes are printed, and a break longer than the window is named', () => {
  assert.equal(expectedLabelOf(420), '7h')
  assert.equal(expectedLabelOf(0), '0m')
  assert.equal(expectedLabelOf(null), '—')
  assert.equal(expectedLabelOf(-30), 'Break exceeds window')

  const broken = describeShiftRow({ ...dayShift, breakMinutes: 600 })
  assert.equal(broken.expectedMinutes, -120)
  assert.equal(broken.expected, 'Break exceeds window')
  assert.equal(broken.expectedInvalid, true)
})

test('a window reads as two clocks and says when it ends the next day', () => {
  assert.deepEqual(describeWindow('22:00', '06:00'), {
    start: '22:00',
    end: '06:00',
    text: '22:00 – 06:00',
    overnight: true,
  })
  assert.equal(describeWindow('09:00', '17:00').text, '09:00 – 17:00')
  assert.equal(describeWindow('22:00', '06:00', false).overnight, false)
  assert.equal(describeWindow('', '').start, null)
})

// ------------------------------------------------------------------ shift form

test('the shift payload derives crossesMidnight instead of asking for it', () => {
  const body = shiftPayload({
    code: ' NIGHT ',
    name: ' Night shift ',
    startTime: '22:00',
    endTime: '06:00',
    breakMinutes: '30',
    graceMinutes: '',
    isActive: true,
  })

  assert.deepEqual(body, {
    code: 'NIGHT',
    name: 'Night shift',
    startTime: '22:00',
    endTime: '06:00',
    crossesMidnight: true,
    breakMinutes: 30,
    graceMinutes: 0,
    isActive: true,
  })

  assert.equal(shiftPayload({ startTime: '09:00', endTime: '17:00' }).crossesMidnight, false)
})

test('the shift form refuses locally what the server would refuse, and nothing else', () => {
  const errors = localShiftErrors({ code: '', name: '', startTime: '', endTime: '' })

  assert.equal(errors.code, 'is required')
  assert.equal(errors.name, 'is required')
  assert.match(errors.startTime, /HH:MM/)
  assert.match(errors.endTime, /HH:MM/)

  assert.deepEqual(
    localShiftErrors({
      code: 'DAY',
      name: 'Day',
      startTime: '09:00',
      endTime: '09:00',
      breakMinutes: '0',
      graceMinutes: '0',
    }),
    { endTime: 'must differ from "startTime": a window of no length is not a shift' },
  )

  assert.match(localShiftErrors({ ...emptyShiftValues(), breakMinutes: '481' }).breakMinutes, /480/)
  assert.match(localShiftErrors({ ...emptyShiftValues(), graceMinutes: '121' }).graceMinutes, /120/)
  assert.match(localShiftErrors({ ...emptyShiftValues(), code: 'x'.repeat(25) }).code, /24 characters/)
})

test('the local shift limits are the limits the server declares', () => {
  assert.equal(MAX_BREAK_MINUTES, 480)
  assert.equal(MAX_GRACE_MINUTES, 120)

  const body = shiftPayload({ code: 'D', name: 'D', startTime: '09:00', endTime: '17:00' })
  for (const field of ['code', 'name', 'startTime', 'endTime']) {
    assert.ok(Object.hasOwn(SERVER_SHIFT_RULES, field), `the server no longer validates ${field}`)
  }
  assert.deepEqual(Object.keys(body).sort(), Object.keys(SERVER_SHIFT_RULES).sort())
})

test('a server error naming crossesMidnight gets a place to sit, because there is no such control', () => {
  const mapped = mapShiftFieldErrors({
    code: 'is taken',
    crossesMidnight: 'must agree with the ordering of the two times',
  })

  assert.deepEqual(mapped.fields, { code: 'is taken' })
  assert.equal(mapped.window, 'must agree with the ordering of the two times')
  assert.equal(mapShiftFieldErrors().window, null)
})

test('a shift row prints its window, its expected minutes and its status', () => {
  const row = describeShiftRow(dayShift)

  assert.equal(row.window, '09:00 – 17:00')
  assert.equal(row.overnight, false)
  assert.equal(row.expected, '7h')
  assert.equal(row.breakLabel, '1h')
  assert.equal(row.graceLabel, '10m')
  assert.equal(row.status.label, 'Active')
  assert.equal(describeShiftRow(nightShift).overnight, true)
  assert.equal(describeShiftRow(nightShift).status.label, 'Inactive')
  assert.equal(describeShiftRow({}).code, '—')
})

test('shift values round-trip through the form without touching a zone', () => {
  const values = shiftValuesFrom(dayShift)

  assert.deepEqual(values, {
    code: 'DAY',
    name: 'Day shift',
    startTime: '09:00',
    endTime: '17:00',
    breakMinutes: '60',
    graceMinutes: '10',
    isActive: true,
  })

  assert.deepEqual(shiftValuesFrom({}), emptyShiftValues())
})

test('a pattern may name a shift that is now inactive, and no other inactive one', () => {
  const options = patternShiftOptions([dayShift, nightShift], [{ shiftId: nightShift.id }])

  assert.deepEqual(options.map((option) => option.value), [dayShift.id, nightShift.id])
  assert.match(options[1].label, /inactive/)

  const withoutReference = patternShiftOptions([dayShift, nightShift], [])
  assert.deepEqual(withoutReference.map((option) => option.value), [dayShift.id])
})

test('a shift option names the code, the name and the window', () => {
  assert.equal(shiftOptionLabel(dayShift), 'DAY — Day shift (09:00 – 17:00)')
  assert.equal(shiftOptionLabel({ code: 'X', name: '', startTime: '08:00', endTime: '12:00' }), 'X (08:00 – 12:00)')
})

// ------------------------------------------------------------------ patterns

test('the week is ISO order, Monday first', () => {
  assert.deepEqual(WEEK.map((day) => day.dayOfWeek), [1, 2, 3, 4, 5, 6, 7])
  assert.equal(dayName(1), 'Monday')
  assert.equal(dayName(7), 'Sunday')
  assert.equal(dayName(9), 'Day 9')
})

test('the pattern payload always writes seven rows, and an off day carries no shift', () => {
  const body = schedulePayload({
    code: ' STD-5 ',
    name: ' Standard ',
    branchId: '',
    isActive: true,
    days: [
      { dayOfWeek: 1, isWorkingDay: true, shiftId: 'shift-day' },
      { dayOfWeek: 6, isWorkingDay: false, shiftId: 'shift-day' },
    ],
  })

  assert.equal(body.code, 'STD-5')
  assert.equal(body.name, 'Standard')
  assert.equal(body.branchId, null)
  assert.equal(body.days.length, 7)
  assert.deepEqual(body.days[0], { dayOfWeek: 1, isWorkingDay: true, shiftId: 'shift-day' })
  assert.deepEqual(body.days[5], { dayOfWeek: 6, isWorkingDay: false, shiftId: null })
  assert.deepEqual(body.days[6], { dayOfWeek: 7, isWorkingDay: false, shiftId: null })
})

test('a stored pattern becomes seven editable rows, and a missing weekday is an off day', () => {
  const values = scheduleValuesFrom(weekdays)

  assert.equal(values.days.length, 7)
  assert.deepEqual(values.days[0], { dayOfWeek: 1, isWorkingDay: true, shiftId: 'shift-day' })
  assert.deepEqual(values.days[5], { dayOfWeek: 6, isWorkingDay: false, shiftId: '' })

  assert.deepEqual(scheduleValuesFrom({}), emptyScheduleValues())
})

test('a working day with no shift is refused under its own weekday', () => {
  const values = emptyScheduleValues()
  values.code = 'X'
  values.name = 'X'
  values.days[2] = { dayOfWeek: 3, isWorkingDay: true, shiftId: '' }

  const errors = localScheduleErrors(values)
  assert.equal(errors['days[2].shiftId'], 'Wednesday is a working day with no shift')
  assert.equal(errors.code, undefined)

  const mapped = mapScheduleFieldErrors(errors, { days: values.days })
  assert.equal(mapped.dayErrors[3], 'Wednesday is a working day with no shift')
  assert.deepEqual(mapped.fields, {})
})

test('the server row index is mapped back onto the weekday it was sent as', () => {
  // The server numbers the rows it received, not the weekdays it knows.
  const days = [
    { dayOfWeek: 7, isWorkingDay: true, shiftId: 'shift-day' },
    { dayOfWeek: 2, isWorkingDay: true, shiftId: 'shift-day' },
  ]

  const mapped = mapScheduleFieldErrors({ 'days[1].shiftId': 'is required on a working day' }, { days })
  assert.equal(mapped.dayErrors[2], 'is required on a working day')

  const fallback = mapScheduleFieldErrors({ 'days[0]': 'must be an object' })
  assert.equal(fallback.dayErrors[1], 'must be an object')
})

test('the pattern grid keeps all seven days and marks one the pattern never mentions', () => {
  const grid = describeScheduleDays(weekdays.days, { shiftsById: shiftTable })

  assert.equal(grid.length, 7)
  assert.equal(grid[0].hasRow, true)
  assert.equal(grid[0].window, '09:00 – 17:00')
  assert.equal(grid[0].expectedMinutes, 420)
  assert.equal(grid[5].hasRow, false)
  assert.equal(grid[5].isWorkingDay, false)
})

test('a working day whose shift is switched off is drawn as unresolved, not as work', () => {
  const grid = describeScheduleDays(
    [{ dayOfWeek: 1, isWorkingDay: true, shiftId: nightShift.id, shift: nightShift }],
    { shiftsById: shiftTable },
  )

  assert.equal(grid[0].isWorkingDay, true)
  assert.equal(grid[0].unresolved, true)
  assert.equal(grid[0].expectedMinutes, 450)
})

test('expected minutes are unknown when the break is unknown, rather than overstated', () => {
  const embedded = { id: 's1', code: 'D', name: 'D', startTime: '1970-01-01T09:00:00.000Z', endTime: '1970-01-01T17:00:00.000Z' }
  const grid = describeScheduleDays([{ dayOfWeek: 1, isWorkingDay: true, shiftId: 's1', shift: embedded }])
  const totals = summarizePattern(grid)

  assert.equal(grid[0].expectedMinutes, null)
  assert.equal(totals.weeklyKnown, false)
  assert.equal(totals.weeklyLabel, '—')
})

test('the week counts a day the pattern never mentions as an off day', () => {
  const totals = summarizePattern(describeScheduleDays(weekdays.days, { shiftsById: shiftTable }))

  assert.equal(totals.workingDays, 5)
  assert.equal(totals.offDays, 2)
  assert.equal(totals.missingRows, 2)
  assert.equal(totals.unresolvedDays, 0)
  assert.equal(totals.weeklyMinutes, 2100)
  assert.equal(totals.weeklyLabel, '35h')
})

test('a pattern row prints its week, its total and its branch in words', () => {
  const row = describeScheduleRow(weekdays, { shiftsById: shiftTable })

  assert.equal(row.workingLabel, '5 working days · DAY')
  assert.equal(row.weeklyLabel, '35h')
  assert.equal(row.branchLabel, 'Organisation-wide')
  assert.equal(row.status.label, 'Active')

  const branchRow = describeScheduleRow({ ...weekdays, branchId: 'branch-1' }, {
    shiftsById: shiftTable,
    branchLabel: 'Head office',
  })
  assert.equal(branchRow.branchLabel, 'Head office')

  const unknownBranch = describeScheduleRow({ ...weekdays, branchId: 'branch-9' }, { shiftsById: shiftTable })
  assert.equal(unknownBranch.branchLabel, 'A branch outside your lists')
})

test('deactivating a pattern and a shift do not mean the same thing, and the dialog says so', () => {
  assert.notEqual(deactivationConsequence('shift'), deactivationConsequence('workSchedule'))
  assert.match(deactivationConsequence('shift'), /stop being scheduled/)
  assert.match(deactivationConsequence('workSchedule'), /Assignments already made/)
  assert.match(deactivationConsequence('holiday'), /ordinary day/)
})

test('the day view lists the patterns that work a weekday, and counts the rest as off', () => {
  const view = dayView([weekdays, { ...weekdays, id: 'ws-2', code: 'ONLY-MON', days: [weekdays.days[0]] }], 1, {
    shiftsById: shiftTable,
  })

  assert.equal(view.label, 'Monday')
  assert.deepEqual(view.rows.map((row) => row.code), ['STD-5', 'ONLY-MON'])
  assert.equal(view.workingCount, 2)
  assert.equal(view.totalMinutes, 840)
  assert.equal(view.totalLabel, '14h')

  const saturday = dayView([weekdays], 6, { shiftsById: shiftTable })
  assert.equal(saturday.workingCount, 0)
  assert.equal(saturday.offCount, 1)
})

test('today is an ISO weekday, whatever the calendar calls Sunday', () => {
  assert.equal(todayWeekday(new Date('2026-12-21T09:00:00')), 1)
  assert.equal(todayWeekday(new Date('2026-12-27T09:00:00')), 7)
})

// ------------------------------------------------------------------ holidays

test('the holiday types are the enum the server validates against', () => {
  assert.deepEqual(HOLIDAY_TYPES.map((entry) => entry.value), SERVER_HOLIDAY_TYPES)
  assert.deepEqual(holidayTypeOptions().map((option) => option.value), SERVER_HOLIDAY_TYPES)
  assert.equal(holidayTypeLabel('RESTRICTED'), 'Restricted')
  assert.equal(holidayTypeLabel('SOMETHING_NEW'), 'SOMETHING_NEW')
})

test('the holiday payload sends an empty branch as null, which is organisation-wide', () => {
  assert.deepEqual(
    holidayPayload({
      name: ' Republic day ',
      holidayDate: '2026-01-26',
      holidayType: 'PUBLIC',
      branchId: '',
      isRecurringAnnually: true,
    }),
    {
      name: 'Republic day',
      holidayDate: '2026-01-26',
      holidayType: 'PUBLIC',
      branchId: null,
      isRecurringAnnually: true,
      isActive: true,
    },
  )
})

test('a holiday form names the fields it is missing before asking the server', () => {
  const errors = localHolidayErrors({ name: '', holidayDate: '', holidayType: '' })

  assert.equal(errors.name, 'is required')
  assert.ok(errors.holidayDate)
  assert.ok(errors.holidayType)
  assert.deepEqual(localHolidayErrors({ name: 'X', holidayDate: '2026-01-26', holidayType: 'PUBLIC' }), {})
})

test('holiday values round-trip, and the initial form opens on today', () => {
  const values = holidayValuesFrom({
    name: 'Diwali',
    holidayDate: '2026-11-08T00:00:00.000Z',
    holidayType: 'OPTIONAL',
    branchId: null,
    isRecurringAnnually: true,
    isActive: false,
  })

  assert.deepEqual(values, {
    name: 'Diwali',
    holidayDate: '2026-11-08',
    holidayType: 'OPTIONAL',
    branchId: '',
    isRecurringAnnually: true,
    isActive: false,
  })

  assert.equal(emptyHolidayValues({ today: '2026-12-21' }).holidayDate, '2026-12-21')
})

test('a holiday row prints its date, weekday, type and scope', () => {
  const row = describeHolidayRow(
    { name: 'Diwali', holidayDate: '2026-11-08T00:00:00.000Z', holidayType: 'OPTIONAL', branchId: null, isRecurringAnnually: true, isActive: true },
    { today: '2026-12-21' },
  )

  assert.equal(row.date, '2026-11-08')
  assert.equal(row.weekday, 'Sun')
  assert.equal(row.typeLabel, 'Optional')
  assert.equal(row.scope, 'Organisation-wide')
  assert.equal(row.isUpcoming, false)
  assert.equal(row.recurringLabel, 'Repeats annually')
})

test('a branch holiday is named from the branch reference, never printed as an id', () => {
  const holiday = { name: 'Founders day', holidayDate: '2027-02-01', holidayType: 'COMPANY', branchId: 'branch-1' }

  assert.equal(describeHolidayRow(holiday, { labelOf: () => 'Head office' }).scope, 'Head office')
  assert.equal(describeHolidayRow(holiday, { labelOf: () => null }).scope, 'A branch outside your lists')
  assert.equal(describeHolidayRow(holiday, { branchLabel: 'Head office' }).scope, 'Head office')
})

test('the holidays ahead skip the past and the cancelled ones, soonest first', () => {
  const rows = [
    { name: 'Later', holidayDate: '2027-03-01', isActive: true },
    { name: 'Past', holidayDate: '2025-03-01', isActive: true },
    { name: 'Sooner', holidayDate: '2026-12-25', isActive: true },
    { name: 'Cancelled', holidayDate: '2026-12-31', isActive: false },
  ]

  assert.deepEqual(
    upcomingHolidays(rows, { today: '2026-12-21' }).map((row) => row.name),
    ['Sooner', 'Later'],
  )
  assert.deepEqual(upcomingHolidays(rows, { today: '2026-12-21', limit: 1 }).map((row) => row.name), ['Sooner'])
})

test('holidays group by calendar year, oldest year first, each year in date order', () => {
  const groups = groupHolidaysByYear(
    [
      { name: 'B', holidayDate: '2027-01-05', isActive: true },
      { name: 'C', holidayDate: '2026-12-25', isActive: true },
      { name: 'A', holidayDate: '2026-01-26', isActive: true },
    ],
    { today: '2026-12-21' },
  )

  assert.deepEqual(groups.map((group) => group.year), ['2026', '2027'])
  assert.deepEqual(groups[0].rows.map((row) => row.name), ['A', 'C'])
  assert.equal(groups[1].count, 1)
})

// ------------------------------------------------------------------ assignments

test('an assignment stands where the date sits between its first and last day', () => {
  const today = '2026-12-21'

  assert.equal(assignmentState({ effectiveFrom: '2026-01-01', effectiveTo: null }, { today }), ASSIGNMENT_STATE.CURRENT)
  assert.equal(assignmentState({ effectiveFrom: '2026-12-21' }, { today }), ASSIGNMENT_STATE.CURRENT)
  assert.equal(assignmentState({ effectiveFrom: '2027-01-01' }, { today }), ASSIGNMENT_STATE.UPCOMING)
  assert.equal(assignmentState({ effectiveFrom: '2026-01-01', effectiveTo: '2026-12-20' }, { today }), ASSIGNMENT_STATE.ENDED)
  assert.equal(assignmentState({ effectiveFrom: '2026-01-01', effectiveTo: '2026-12-21' }, { today }), ASSIGNMENT_STATE.CURRENT)
  assert.equal(assignmentState({}, { today }), ASSIGNMENT_STATE.UNKNOWN)
})

test('an assignment row names its pattern from the embedded record, or from the reference', () => {
  const embedded = describeAssignmentRow(
    { workScheduleId: 'ws-std5', effectiveFrom: '2026-01-01', effectiveTo: null, workSchedule: { code: 'STD-5', name: 'Standard five day' } },
    { today: '2026-12-21' },
  )

  assert.equal(embedded.scheduleLabel, 'STD-5 — Standard five day')
  assert.equal(embedded.toLabel, 'No end date')
  assert.equal(embedded.isOpenEnded, true)
  assert.equal(embedded.stateLabel, 'In force')

  const fromReference = describeAssignmentRow(
    { workScheduleId: 'ws-std5', effectiveFrom: '2026-01-01' },
    { today: '2026-12-21', schedulesById: new Map([['ws-std5', { code: 'STD-5', name: 'Standard five day' }]]) },
  )
  assert.equal(fromReference.scheduleLabel, 'STD-5 — Standard five day')

  const unknown = describeAssignmentRow({ workScheduleId: 'ws-9', effectiveFrom: '2026-01-01' }, { today: '2026-12-21' })
  assert.equal(unknown.scheduleLabel, 'A pattern outside your lists')
})

test('the summary names the pattern in force and the next change', () => {
  const summary = assignmentSummary(
    [
      { id: 'a1', workScheduleId: 'ws-1', effectiveFrom: '2026-01-01', effectiveTo: '2026-06-30', workSchedule: { code: 'OLD', name: 'Old' } },
      { id: 'a2', workScheduleId: 'ws-2', effectiveFrom: '2026-07-01', effectiveTo: null, workSchedule: { code: 'NOW', name: 'Now' } },
      { id: 'a3', workScheduleId: 'ws-3', effectiveFrom: '2027-01-01', effectiveTo: null, workSchedule: { code: 'NEXT', name: 'Next' } },
    ],
    { today: '2026-12-21' },
  )

  assert.equal(summary.current.scheduleLabel, 'NOW — Now')
  assert.equal(summary.upcoming.scheduleLabel, 'NEXT — Next')
  assert.equal(summary.nextChange, '2027-01-01')
  assert.equal(summary.endedCount, 1)
  assert.equal(summary.hasGap, false)

  const gap = assignmentSummary([], { today: '2026-12-21' })
  assert.equal(gap.hasGap, true)
  assert.equal(gap.nextChange, null)
})

test('the assignment payload sends an empty end date as null, and refuses a reversed window', () => {
  assert.deepEqual(
    assignmentPayload({ employeeId: 'e1', workScheduleId: 'w1', effectiveFrom: '2026-12-21', effectiveTo: '' }),
    { employeeId: 'e1', workScheduleId: 'w1', effectiveFrom: '2026-12-21', effectiveTo: null },
  )

  assert.match(
    localAssignmentErrors({ employeeId: 'e1', workScheduleId: 'w1', effectiveFrom: '2026-12-21', effectiveTo: '2026-12-01' })
      .effectiveTo,
    /must not be before/,
  )

  assert.equal(localAssignmentErrors(emptyAssignmentValues({ employeeId: '', workScheduleId: '' })).employeeId, 'is required')
})

test('closing an assignment takes one date and refuses one before the start', () => {
  assert.deepEqual(closePayload({ effectiveTo: '2026-12-31' }), { effectiveTo: '2026-12-31' })
  assert.deepEqual(closePayload({}), { effectiveTo: '' })

  const assignment = { effectiveFrom: '2026-07-01' }
  assert.deepEqual(closeAssignmentErrors({ effectiveTo: '2026-12-31' }, assignment), {})
  assert.match(closeAssignmentErrors({ effectiveTo: '2026-06-30' }, assignment).effectiveTo, /must not be before/)
  assert.ok(closeAssignmentErrors({ effectiveTo: '' }, assignment).effectiveTo)
})

test('only an active pattern can be assigned', () => {
  const options = scheduleOptions([
    { id: 'ws-1', code: 'A', name: 'Active', isActive: true },
    { id: 'ws-2', code: 'B', name: 'Closed', isActive: false },
    { id: 'ws-3', code: 'C', name: 'No flag' },
  ])

  assert.deepEqual(options.map((option) => option.value), ['ws-1', 'ws-3'])
  assert.equal(options[0].label, 'A — Active')
})

// ------------------------------------------------------------------ filter contracts

test('the filters the client sends are the filters the server reads', () => {
  assert.deepEqual([...CLIENT_SHIFT_FILTERS].sort(), Object.keys(SERVER_SHIFT_FILTERS).sort())
  assert.deepEqual([...CLIENT_SCHEDULE_FILTERS].sort(), Object.keys(SERVER_SCHEDULE_FILTERS).sort())
  assert.deepEqual([...CLIENT_HOLIDAY_FILTERS].sort(), ['branchId', 'holidayType', 'isActive'])
  assert.deepEqual(Object.keys(SERVER_HOLIDAY_RULES).sort(), ['branchId', 'holidayDate', 'holidayType', 'isActive', 'isRecurringAnnually', 'name'])
})

test('the sort columns the client offers are the columns the server accepts', () => {
  assert.deepEqual([...SCHEDULE_SORT_FIELDS], ['code', 'name', 'createdAt'])
  assert.deepEqual([...HOLIDAY_SORT_FIELDS], ['holidayDate', 'name'])
})

test('a status filter is a string in the URL and a boolean in the payload', () => {
  assert.deepEqual(booleanOptions('Active'), [
    { value: 'true', label: 'Active' },
    { value: 'false', label: 'Inactive' },
  ])
})

// ------------------------------------------------------------------ permission contracts

/** The permission a router guards one verb and path with, read from the route table itself. */
async function guardOf(file, method, path) {
  const source = await readFile(new URL(`../../server/src/routes/${file}`, import.meta.url), 'utf8')
  const pattern = new RegExp(
    `router\\.${method}\\(\\s*'${path.replace(/[/:[\]]/g, (character) => `\\${character}`)}'\\s*,\\s*requirePermission\\('([^']+)'`,
  )
  const match = source.match(pattern)

  return match === null ? null : match[1]
}

test('each screen is offered on the permission its endpoint demands, holiday reuse included', async () => {
  // The server reuses `shift.*` for holidays rather than widening the catalogue, so a holiday screen
  // must be offered on `shift.create` too — a button that promises what the endpoint refuses is worse
  // than a missing button.
  assert.equal(await guardOf('shift.routes.js', 'get', '/'), 'shift.read')
  assert.equal(await guardOf('shift.routes.js', 'post', '/'), 'shift.create')
  assert.equal(await guardOf('shift.routes.js', 'patch', '/:id'), 'shift.update')

  assert.equal(await guardOf('holiday.routes.js', 'get', '/'), 'shift.read')
  assert.equal(await guardOf('holiday.routes.js', 'post', '/'), 'shift.create')
  assert.equal(await guardOf('holiday.routes.js', 'patch', '/:id'), 'shift.update')

  assert.equal(await guardOf('workSchedule.routes.js', 'get', '/'), 'shift.read')
  assert.equal(await guardOf('workSchedule.routes.js', 'get', '/:id'), 'shift.read')
  assert.equal(await guardOf('workSchedule.routes.js', 'post', '/'), 'work_schedule.create')
  assert.equal(await guardOf('workSchedule.routes.js', 'patch', '/:id'), 'work_schedule.update')

  assert.equal(await guardOf('scheduleAssignment.routes.js', 'get', '/'), 'shift.read')
  assert.equal(await guardOf('scheduleAssignment.routes.js', 'post', '/'), 'schedule.assign')
  assert.equal(await guardOf('scheduleAssignment.routes.js', 'patch', '/:id'), 'schedule.assign')
})

test('the client names those permissions with constants, not with strings', async () => {
  const source = await readFile(new URL('../src/modules/schedule/ShiftsPage.jsx', import.meta.url), 'utf8')
  const holidays = await readFile(new URL('../src/modules/schedule/HolidaysPage.jsx', import.meta.url), 'utf8')
  const schedules = await readFile(new URL('../src/modules/schedule/WorkSchedulesPage.jsx', import.meta.url), 'utf8')
  const assignments = await readFile(new URL('../src/modules/schedule/ScheduleAssignmentsPage.jsx', import.meta.url), 'utf8')

  assert.match(source, /PERMISSIONS\.SCHEDULE\.SHIFT_CREATE/)
  assert.match(source, /PERMISSIONS\.SCHEDULE\.SHIFT_UPDATE/)
  assert.match(holidays, /PERMISSIONS\.SCHEDULE\.SHIFT_CREATE/)
  assert.match(holidays, /PERMISSIONS\.SCHEDULE\.SHIFT_UPDATE/)
  assert.match(schedules, /PERMISSIONS\.SCHEDULE\.WORK_SCHEDULE_CREATE/)
  assert.match(schedules, /PERMISSIONS\.SCHEDULE\.WORK_SCHEDULE_UPDATE/)
  assert.match(assignments, /PERMISSIONS\.SCHEDULE\.ASSIGN/)

  for (const text of [source, holidays, schedules, assignments]) {
    assert.equal(/'shift\.(read|create|update)'|'schedule\.assign'/.test(text), false, 'a permission was typed as a string')
  }
})
