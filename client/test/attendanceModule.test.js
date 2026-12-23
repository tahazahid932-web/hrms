import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import {
  ATTENDANCE_ROUTES,
  correctionsPath,
  employeeAttendancePath,
  isAttendancePath,
  recordPath,
  recordsPath,
} from '../src/modules/attendance/paths.js'
import {
  ATTENDANCE_SORT_FIELDS,
  CORRECTION_SORT_FIELDS,
} from '../src/api/attendanceAdmin.js'
import {
  ATTENDANCE_LIST_FILTERS as SERVER_LIST_FILTERS,
  ATTENDANCE_STATUS_VALUES as SERVER_STATUS_VALUES,
  ATTENDANCE_SORT_FIELDS as SERVER_SORT_FIELDS,
  CORRECTABLE_STATUS_VALUES as SERVER_CORRECTABLE,
  CORRECTION_LIST_FILTERS as SERVER_CORRECTION_FILTERS,
  MAX_FINALIZATION_DAYS as SERVER_MAX_FINALIZATION_DAYS,
  MAX_REPORT_RANGE_DAYS as SERVER_MAX_REPORT_RANGE_DAYS,
  validateDirectCorrection,
  validateFinalizationPayload,
  validateReviewPayload,
} from '../../server/src/validation/attendance.validation.js'
import {
  ATTENDANCE_STATUS_VALUES,
  CORRECTION_FILTER_KEYS,
  CORRECTION_STATUS_VALUES,
  MAX_FINALIZATION_DAYS,
  MAX_REPORT_RANGE_DAYS,
  RECORD_FILTER_KEYS,
  attentionRows,
  correctableStatusOptions,
  dayCount,
  defaultReportWindow,
  describeCorrectionRow,
  describeEmployeeHistory,
  describeRecordFacts,
  describeRecordRow,
  describeSummary,
  directCorrectionPayload,
  directEditAvailability,
  employeeOf,
  finalizationPayload,
  reportRange,
  reviewPayload,
  sourceLabel,
  statusBreakdown,
  statusLabel,
  statusOptions,
  statusTone,
} from '../src/modules/attendance/viewModel.js'

/**
 * Attendance administration, tested as a plan of values.
 *
 * The module's whole claim is that the screens add nothing to what the server said, so the tests here
 * are about *refusals to invent*: a day with no punch is not midnight, an unknown status is not
 * rounded into a known one, a report with no rows is zeros rather than an empty page, and a form does
 * not send a field it was not asked to change.
 *
 * Where a rule belongs to the server, the assertion imports the server's own validator instead of
 * restating it, so a client payload that the API would refuse fails here first.
 */

// ------------------------------------------------------- agreement with the API

test('the status vocabulary is the server’s seven statuses, and nothing else', () => {
  assert.deepEqual([...ATTENDANCE_STATUS_VALUES], [...SERVER_STATUS_VALUES])
  assert.deepEqual(
    correctableStatusOptions().map((option) => option.value),
    [...SERVER_CORRECTABLE],
    'the editable subset drifted from the server',
  )
})

test('the three sortable columns are the ones both endpoints accept', () => {
  assert.deepEqual([...ATTENDANCE_SORT_FIELDS], [...SERVER_SORT_FIELDS])
  assert.deepEqual([...CORRECTION_SORT_FIELDS], ['createdAt', 'status'])
})

test('the client filters are the server filters, key for key', () => {
  // `from` and `to` are the range rather than a filter, so they are compared against the range the
  // server parses, not against the filter object.
  const recordFilters = RECORD_FILTER_KEYS.filter((key) => key !== 'from' && key !== 'to')

  assert.deepEqual([...recordFilters], Object.keys(SERVER_LIST_FILTERS))
  assert.deepEqual([...CORRECTION_FILTER_KEYS], Object.keys(SERVER_CORRECTION_FILTERS))
  assert.deepEqual([...CORRECTION_STATUS_VALUES], [...SERVER_CORRECTION_FILTERS.status.values])
})

test('the range limits are the server limits', () => {
  assert.equal(MAX_REPORT_RANGE_DAYS, SERVER_MAX_REPORT_RANGE_DAYS)
  assert.equal(MAX_FINALIZATION_DAYS, SERVER_MAX_FINALIZATION_DAYS)
})

// ------------------------------------------------------- labels and tones

test('a status is labelled, and an unknown status is printed as it arrived', () => {
  assert.equal(statusLabel('PRESENT'), 'Present')
  assert.equal(statusLabel('MISSING_PUNCH'), 'Missing punch')
  assert.equal(statusLabel('SUSPENDED_BY_ALIEN'), 'SUSPENDED_BY_ALIEN')
  assert.equal(statusLabel(null), null)
  assert.equal(statusLabel(''), null)
})

test('a day off is not a success and an absence is not a warning', () => {
  assert.equal(statusTone('PRESENT'), 'success')
  assert.equal(statusTone('ABSENT'), 'danger')
  assert.equal(statusTone('MISSING_PUNCH'), 'warning')
  assert.equal(statusTone('WEEKLY_OFF'), 'neutral')
  assert.equal(statusTone('SOMETHING_NEW'), 'neutral')
})

test('a source is named, and an unknown source is printed as it arrived', () => {
  assert.equal(sourceLabel('WEB'), 'Web punch')
  assert.equal(sourceLabel('SYSTEM'), 'Absence finalization')
  assert.equal(sourceLabel('IMPORT'), 'IMPORT')
  assert.equal(sourceLabel(undefined), null)
})

test('status options cover the whole enum, in the server order', () => {
  assert.deepEqual(
    statusOptions().map((option) => option.label),
    ['Present', 'Late', 'Absent', 'Half day', 'Weekly off', 'Holiday', 'Missing punch'],
  )
})

// ------------------------------------------------------- one record

test('a record with no punch says so instead of printing midnight', () => {
  const row = describeRecordRow({
    id: 'record-1',
    workDate: '2026-12-18',
    status: 'ABSENT',
    firstClockInAt: null,
    lastClockOutAt: null,
    scheduledStart: '2026-12-18T09:00:00.000Z',
    scheduledEnd: '2026-12-18T17:30:00.000Z',
    workedMinutes: null,
    breakMinutes: 60,
    lateMinutes: 0,
    earlyDepartureMinutes: 0,
    source: 'SYSTEM',
  })

  assert.equal(row.hasPunch, false)
  assert.equal(row.checkIn, null)
  assert.equal(row.checkOut, null)
  assert.equal(row.scheduled, '09:00 – 17:30')
  assert.equal(row.worked, null)
  assert.equal(row.isCorrected, false)
})

test('an instant is rendered in the viewer zone, and the row keeps the business date untouched', () => {
  const row = describeRecordRow({
    id: 'record-2',
    workDate: '2026-12-18',
    status: 'LATE',
    firstClockInAt: '2026-12-18T09:04:00.000Z',
    lastClockOutAt: '2026-12-18T17:31:00.000Z',
    lateMinutes: 4,
    workedMinutes: 507,
  })

  assert.equal(row.hasPunch, true)
  assert.equal(row.workDate, '2026-12-18')
  // The punch is formatted through the platform's own time zone, so the assertion is about the
  // shape, and about the two rules that matter: it is a time of day, and it is derived from an
  // instant rather than from the date string.
  assert.match(row.checkIn, /^\d{2}:\d{2}$/)
  assert.equal(row.worked, '8h 27m')
  assert.equal(row.late, '4m')
})

test('an unrecognised status is labelled as it arrived rather than folded into a known one', () => {
  const row = describeRecordRow({ id: 'record-3', workDate: '2026-12-18', status: 'STRIKE' })

  assert.equal(row.statusLabel, 'STRIKE')
  assert.equal(row.statusTone, 'neutral')
})

test('a row with no employee says nothing about one', () => {
  const row = describeRecordRow({ id: 'record-4', workDate: '2026-12-18', status: 'PRESENT', employee: null })

  assert.equal(row.employeeName, null)
  assert.equal(row.employeeNumber, null)
})

test('an employee is named from the record, with the number beside it', () => {
  const employee = employeeOf({
    employee: { id: 'emp-1', employeeNumber: 'SW-0007', firstName: 'Amara', lastName: 'Okafor' },
  })

  assert.deepEqual(employee, {
    id: 'emp-1',
    name: 'Amara Okafor',
    employeeNumber: 'SW-0007',
    branchId: null,
    departmentId: null,
  })
})

// ------------------------------------------------------- record facts

test('the facts of a record name what is missing instead of leaving a blank', () => {
  const facts = describeRecordFacts({
    id: 'record-5',
    workDate: '2026-12-18',
    status: 'MISSING_PUNCH',
    firstClockInAt: '2026-12-18T09:00:00.000Z',
    lastClockOutAt: null,
    workedMinutes: null,
    source: 'WEB',
    createdAt: '2026-12-18T09:00:01.000Z',
  })

  const byLabel = new Map(facts.map((fact) => [fact.label, fact.value]))

  assert.equal(byLabel.get('Last check-out'), 'No punch recorded')
  assert.equal(byLabel.get('Worked'), 'Not calculated')
  assert.equal(byLabel.get('Early departure'), 'Left on time')
  assert.equal(byLabel.get('Branch'), undefined, 'a branch the caller could not read is omitted, not guessed')
  assert.match(byLabel.get('Recorded'), /\d/)
})

test('a rest day is still correctable, with a warning that it stops being a rest day', () => {
  const holiday = directEditAvailability('HOLIDAY')
  assert.equal(holiday.allowed, true, 'somebody who worked their day off is exactly what a correction is for')
  assert.match(holiday.note, /holiday/i)
  assert.equal(directEditAvailability('WEEKLY_OFF').allowed, true)
  assert.equal(directEditAvailability('PRESENT').allowed, true)
  assert.equal(directEditAvailability('PRESENT').note, null)
  assert.equal(directEditAvailability(null).allowed, false)
})

test('a date column that arrives as an instant is printed as the day it names', () => {
  const row = describeRecordRow({
    id: 'r1',
    employeeId: 'e1',
    workDate: '2026-12-18T00:00:00.000Z',
    status: 'PRESENT',
    source: 'WEB',
    firstClockInAt: '2026-12-18T08:58:00.000Z',
    lastClockOutAt: '2026-12-18T17:05:00.000Z',
    workedMinutes: 487,
  })

  assert.equal(row.workDate, '2026-12-18')
  assert.equal(row.date, '18 Dec 2026')
  assert.equal(row.weekday, 'Fri')

  const correction = describeCorrectionRow({
    id: 'c1',
    status: 'PENDING',
    reason: 'A reason long enough.',
    createdAt: '2026-12-18T09:00:00.000Z',
    record: { id: 'r1', workDate: '2026-12-18T00:00:00.000Z', status: 'PRESENT' },
  })

  assert.equal(correction.date, '18 Dec 2026')
})

test('a scheduled window is printed as a time of day, never as the raw instant', () => {
  const row = describeRecordRow({
    id: 'r1',
    employeeId: 'e1',
    workDate: '2026-12-18',
    status: 'PRESENT',
    source: 'WEB',
    scheduledStart: '2026-12-18T09:00:00.000Z',
    scheduledEnd: '2026-12-18T17:00:00.000Z',
    firstClockInAt: '2026-12-18T08:58:00.000Z',
    lastClockOutAt: '2026-12-18T17:05:00.000Z',
    workedMinutes: 487,
  })

  assert.match(row.scheduled, /^\d{2}:\d{2} – \d{2}:\d{2}$/)
})

// ------------------------------------------------------- breakdown and report

test('an empty scope is zeros, not an empty page', () => {
  const summary = describeSummary({
    from: '2026-12-14',
    to: '2026-12-20',
    groupBy: 'status',
    totals: { records: 0, workedMinutes: 0 },
    byStatus: {},
    groups: [],
    daily: [],
  })

  assert.equal(summary.isEmpty, true)
  assert.equal(summary.totals.records, 0)
  assert.equal(summary.totals.worked, '0m')
  assert.deepEqual(summary.breakdown, [])
  assert.deepEqual(summary.attention, [])
  assert.deepEqual(summary.daily, [])
})

test('a breakdown counts what the report counted, largest first, with a share', () => {
  const breakdown = statusBreakdown({ PRESENT: 6, LATE: 3, ABSENT: 1, WEEKLY_OFF: 0 })

  assert.deepEqual(breakdown.map((entry) => entry.status), ['PRESENT', 'LATE', 'ABSENT'])
  assert.deepEqual(breakdown.map((entry) => entry.count), [6, 3, 1])
  assert.deepEqual(breakdown.map((entry) => entry.share), [60, 30, 10])
})

test('only the statuses somebody has to act on are called attention', () => {
  const rows = attentionRows({ PRESENT: 9, LATE: 2, ABSENT: 1, MISSING_PUNCH: 4, WEEKLY_OFF: 3 })

  assert.deepEqual(rows.map((row) => row.status).sort(), ['ABSENT', 'LATE', 'MISSING_PUNCH'])
  assert.equal(rows.some((row) => row.status === 'PRESENT'), false)
  assert.equal(rows.some((row) => row.status === 'WEEKLY_OFF'), false)
})

test('the daily series is reversed into the order a trend is read in, and bars are relative to the busiest day', () => {
  const summary = describeSummary({
    from: '2026-12-14',
    to: '2026-12-16',
    groupBy: 'status',
    totals: { records: 5, workedMinutes: 1200 },
    byStatus: { PRESENT: 5 },
    groups: [],
    // The server sorts this newest first on purpose; the screen reads it oldest first.
    daily: [
      { date: '2026-12-16', byStatus: { PRESENT: 1 } },
      { date: '2026-12-14', byStatus: { PRESENT: 1, LATE: 1 } },
    ],
  })

  assert.deepEqual(summary.daily.map((day) => day.date), ['2026-12-14', '2026-12-16'])
  assert.deepEqual(summary.daily.map((day) => day.total), [2, 1])
  assert.deepEqual(summary.daily.map((day) => day.width), [100, 50])
})

test('a group key is named from the organisation lists, and an unreadable one says so', () => {
  const summary = describeSummary(
    {
      from: '2026-12-14',
      to: '2026-12-20',
      groupBy: 'branch',
      totals: { records: 4, workedMinutes: 100 },
      byStatus: { PRESENT: 4 },
      daily: [],
      groups: [
        { key: 'branch-1', records: 3, workedMinutes: 90, byStatus: { PRESENT: 3 } },
        { key: 'UNASSIGNED', records: 1, workedMinutes: 10, byStatus: { PRESENT: 1 } },
      ],
    },
    { labels: { branch: new Map([['branch-1', 'Kaduna']]) } },
  )

  assert.deepEqual(summary.groups.map((group) => group.label), ['Kaduna', 'Unassigned'])
  assert.equal(summary.groups[0].worked, '1h 30m')

  const unreadable = describeSummary({
    from: '2026-12-14',
    to: '2026-12-20',
    groupBy: 'department',
    totals: { records: 1, workedMinutes: 1 },
    byStatus: {},
    daily: [],
    groups: [{ key: 'department-9', records: 1, workedMinutes: 1, byStatus: {} }],
  })

  assert.equal(unreadable.groups[0].label, 'Not in the lists your account can read')
})

test('a grouping by status carries no group table, because the breakdown is that table', () => {
  const summary = describeSummary({
    from: '2026-12-14',
    to: '2026-12-20',
    groupBy: 'status',
    totals: { records: 2, workedMinutes: 20 },
    byStatus: { PRESENT: 2 },
    groups: [{ key: 'ignored', records: 2, workedMinutes: 20, byStatus: { PRESENT: 2 } }],
    daily: [],
  })

  assert.deepEqual(summary.groups, [])
})

test('a payload the model cannot read is null rather than a half-drawn report', () => {
  assert.equal(describeSummary(null), null)
  assert.equal(describeSummary('nonsense'), null)
})

// ------------------------------------------------------- one employee's history

test('a history counts its own rows, and names the employee from them', () => {
  const history = describeEmployeeHistory({
    from: '2026-12-01',
    to: '2026-12-07',
    data: [
      {
        id: 'r1',
        workDate: '2026-12-07',
        status: 'PRESENT',
        workedMinutes: 480,
        employee: { id: 'emp-1', employeeNumber: 'SW-0007', firstName: 'Amara', lastName: 'Okafor' },
      },
      {
        id: 'r2',
        workDate: '2026-12-06',
        status: 'ABSENT',
        workedMinutes: 0,
        employee: { id: 'emp-1', employeeNumber: 'SW-0007', firstName: 'Amara', lastName: 'Okafor' },
      },
    ],
  })

  assert.equal(history.employeeName, 'Amara Okafor')
  assert.equal(history.employeeNumber, 'SW-0007')
  assert.equal(history.counts.records, 2)
  assert.equal(history.counts.worked, '8h')
  assert.deepEqual(history.breakdown.map((entry) => entry.status), ['ABSENT', 'PRESENT'])
})

test('a history with no rows names nobody rather than inventing a person', () => {
  const history = describeEmployeeHistory({ from: '2026-12-01', to: '2026-12-07', data: [] })

  assert.equal(history.employeeName, null)
  assert.equal(history.counts.records, 0)
  assert.deepEqual(history.rows, [])
})

test('the history screen asks the API module for the endpoint rather than building a URL of its own', async () => {
  const source = await readFile(
    new URL('../src/modules/attendance/EmployeeAttendancePage.jsx', import.meta.url),
    'utf8',
  )

  // A URL assembled in the page is a route `apiSurface.test.js` never checks against the server, which
  // is how this screen once asked for `/attendance/employees/:id/history` and got a 404.
  assert.match(source, /fetchEmployeeAttendance\(/)
  assert.equal(source.includes('/attendance/employees/${'), false)
  assert.equal(/\brequest\(/.test(source), false)
})

test('the employee history route the screen links to is the one the API publishes', () => {
  assert.equal(employeeAttendancePath('abc'), '/attendance/employees/abc')
})

// ------------------------------------------------------- corrections

test('a correction shows what it asks to change, field by field', () => {
  const row = describeCorrectionRow({
    id: 'correction-1',
    attendanceRecordId: 'record-1',
    employeeId: 'emp-1',
    requestedStatus: 'LATE',
    requestedClockIn: '2026-12-18T09:12:00.000Z',
    requestedClockOut: null,
    reason: 'The badge reader was down at the gate.',
    status: 'PENDING',
    requestedByUserId: 'user-1',
    reviewedByUserId: null,
    createdAt: '2026-12-19T08:00:00.000Z',
    employee: { id: 'emp-1', employeeNumber: 'SW-0007', firstName: 'Amara', lastName: 'Okafor' },
    record: { id: 'record-1', employeeId: 'emp-1', workDate: '2026-12-18', status: 'PRESENT' },
  })

  assert.equal(row.pending, true)
  assert.equal(row.recordStatusLabel, 'Present')
  assert.deepEqual(row.changes.map((change) => change.field), ['Status', 'Check in'])
  assert.equal(row.changes[0].from, 'Present')
  assert.equal(row.changes[0].to, 'Late')
  assert.equal(row.changes[1].from, '—')
  assert.match(row.changes[1].to, /^\d{2}:\d{2}$/)
})

test('a correction never carries a user id onto the screen', () => {
  const row = describeCorrectionRow({
    id: 'correction-2',
    employeeId: 'emp-1',
    status: 'APPROVED',
    requestedStatus: 'HALF_DAY',
    reason: 'Wrong status after the shift swap.',
    requestedByUserId: 'user-1',
    reviewedByUserId: 'user-2',
    record: { id: 'record-1', workDate: '2026-12-18', status: 'PRESENT' },
  })

  const serialised = JSON.stringify(row)
  assert.equal(serialised.includes('user-1'), false)
  assert.equal(serialised.includes('user-2'), false)
  assert.equal(row.pending, false)
  assert.deepEqual(row.changes.map((change) => change.field), ['Status'])
})

test('a decided correction keeps its decision comment, an undecided one has none', () => {
  const decided = describeCorrectionRow({
    id: 'c1',
    status: 'REJECTED',
    reviewComment: 'The punch matches the gate log.',
    reviewedAt: '2026-12-20T10:00:00.000Z',
    record: { id: 'r1', workDate: '2026-12-18', status: 'PRESENT' },
  })

  assert.equal(decided.reviewComment, 'The punch matches the gate log.')
  assert.notEqual(decided.decidedAt, null)

  const blank = describeCorrectionRow({ id: 'c2', status: 'PENDING', reviewComment: '   ', record: null })
  assert.equal(blank.reviewComment, null)
})

// ------------------------------------------------------- forms

test('a decision comment is optional and an empty one is sent as null', () => {
  assert.deepEqual(reviewPayload({ comment: '' }).payload, { reviewComment: null })
  assert.deepEqual(reviewPayload({ comment: '  Checked. ' }).payload, { reviewComment: 'Checked.' })
  assert.equal(reviewPayload({ comment: 'x'.repeat(301) }).payload, null)
  assert.equal(reviewPayload({ comment: 'x'.repeat(301) }).errors.reviewComment !== undefined, true)
})

test('a decision payload is one the server accepts', () => {
  const built = reviewPayload({ comment: 'Checked against the gate log.' })

  assert.doesNotThrow(() => validateReviewPayload(built.payload))
})

test('a direct correction sends only the fields it changes, and never a null', () => {
  const built = directCorrectionPayload({
    status: '',
    checkIn: '2026-12-18T09:12',
    checkOut: '',
    reason: 'The badge reader was down at the gate.',
  })

  assert.equal(built.payload === null, false)
  assert.deepEqual(Object.keys(built.payload).sort(), ['firstClockInAt', 'reason'])
  assert.equal(built.payload.lastClockOutAt, undefined)
  assert.doesNotThrow(() => validateDirectCorrection(built.payload))
})

test('a direct correction with nothing changed is refused before it is sent', () => {
  const built = directCorrectionPayload({ status: '', checkIn: '', checkOut: '', reason: 'Nothing changed here.' })

  assert.equal(built.payload, null)
  assert.equal(typeof built.errors.status, 'string')
})

test('a direct correction of a fact the API will not edit is refused by the client too', () => {
  const built = directCorrectionPayload({
    status: 'ABSENT',
    checkIn: '',
    checkOut: '',
    reason: 'It should have been an absence.',
  })

  assert.equal(built.payload, null)
  assert.match(built.errors.status, /listed statuses/)
})

test('a reason that is too short is refused with the bound the server uses', () => {
  const built = directCorrectionPayload({ status: 'PRESENT', checkIn: '', checkOut: '', reason: 'short' })

  assert.equal(built.payload, null)
  assert.match(built.errors.reason, /10/)
})

test('a check-out before the check-in is refused', () => {
  const built = directCorrectionPayload({
    status: '',
    checkIn: '2026-12-18T17:00',
    checkOut: '2026-12-18T09:00',
    reason: 'Fixing the wrong order at the gate.',
  })

  assert.equal(built.payload, null)
  assert.match(built.errors.lastClockOutAt, /after/)
})

test('an absence run of more than seven days, or into the future, is refused before the request', () => {
  const tooLong = finalizationPayload({ from: '2026-12-01', to: '2026-12-09' }, { today: '2026-12-21' })
  assert.equal(tooLong.payload, null)
  assert.match(tooLong.errors.to, /7/)

  const future = finalizationPayload({ from: '2026-12-20', to: '2026-12-22' }, { today: '2026-12-21' })
  assert.equal(future.payload, null)
  assert.match(future.errors.to, /finished/)

  const fine = finalizationPayload({ from: '2026-12-14', to: '2026-12-20' }, { today: '2026-12-21' })
  assert.deepEqual(fine.payload, { from: '2026-12-14', to: '2026-12-20' })
})

test('an absence run payload is one the server accepts', () => {
  const built = finalizationPayload({ from: '2026-12-14', to: '2026-12-20' }, { today: '2026-12-21' })

  assert.doesNotThrow(() => validateFinalizationPayload(built.payload))
})

test('a report range is checked for order and width, and a single day is allowed', () => {
  assert.deepEqual(reportRange({ from: '2026-12-20', to: '2026-12-20' }).range, {
    from: '2026-12-20',
    to: '2026-12-20',
  })
  assert.equal(reportRange({ from: '2026-12-20', to: '2026-12-01' }).range, null)
  assert.equal(reportRange({ from: '', to: '2026-12-01' }).errors.from !== undefined, true)
  assert.equal(reportRange({ from: '2024-01-01', to: '2026-01-01' }).range, null)
})

test('a day count is inclusive, and unknown when an end is missing', () => {
  assert.equal(dayCount({ from: '2026-12-14', to: '2026-12-20' }), 7)
  assert.equal(dayCount({ from: '2026-12-20', to: '2026-12-20' }), 1)
  assert.equal(dayCount({ from: '2026-12-20' }), null)
  assert.equal(dayCount({ from: '2026-12-20', to: '2026-12-01' }), null)
})

test('the default report window is the seven days ending today', () => {
  const window = defaultReportWindow(new Date('2026-12-21T10:00:00.000Z'))

  assert.deepEqual(window, { from: '2026-12-15', to: '2026-12-21' })
  assert.equal(dayCount(window), MAX_FINALIZATION_DAYS)
})

// ------------------------------------------------------- paths

test('a record link is built from an id, and a row without one has no link', () => {
  assert.equal(recordPath({ id: 'abc' }), '/attendance/abc')
  assert.equal(recordPath({ recordId: 'abc' }), '/attendance/abc')
  assert.equal(recordPath({ id: null }), null)
  assert.equal(recordPath(null), null)
})

test('an employee history link is built from the employee id, and needs one', () => {
  assert.equal(employeeAttendancePath('emp-1'), '/attendance/employees/emp-1')
  assert.equal(employeeAttendancePath(''), null)
  assert.equal(employeeAttendancePath(undefined), null)
})

test('a filter link carries only the filters that are set', () => {
  assert.equal(recordsPath(), ATTENDANCE_ROUTES.RECORDS)
  assert.equal(recordsPath({ status: null, from: null }), ATTENDANCE_ROUTES.RECORDS)
  assert.equal(recordsPath({ status: 'MISSING_PUNCH' }), '/attendance?status=MISSING_PUNCH')
  assert.equal(
    recordsPath({ from: '2026-12-14', to: '2026-12-20', status: 'ABSENT' }),
    '/attendance?from=2026-12-14&to=2026-12-20&status=ABSENT',
  )
  assert.equal(correctionsPath({ status: 'PENDING' }), '/attendance/corrections?status=PENDING')
})

test('an attendance path is recognised, and a lookalike is not', () => {
  assert.equal(isAttendancePath('/attendance'), true)
  assert.equal(isAttendancePath('/attendance/corrections'), true)
  assert.equal(isAttendancePath('/attendances'), false)
  assert.equal(isAttendancePath('/employees/1'), false)
  assert.equal(isAttendancePath(undefined), false)
})
