import assert from 'node:assert/strict'
import test from 'node:test'
import { readConfig } from '../src/config/env.js'
import {
  CORRECTABLE_STATUS_VALUES,
  parseDateRange,
  validateAttendanceListQuery,
  validateCorrectionRequest,
  validateDirectCorrection,
  validateFinalizationPayload,
  validateSummaryQuery,
} from '../src/validation/attendance.validation.js'
import {
  validateHolidayPayload,
  validateScheduleDays,
  validateShiftPayload,
} from '../src/validation/schedule.validation.js'

/**
 * A7.7 — the validation layer on its own, without HTTP or a database.
 *
 * The route handlers rely on these functions for every 400 they produce, so the edge cases are worth
 * testing directly: a naive timestamp, a date that does not exist, a range that is backwards or too
 * long, an unknown field, and the "no change requested" rule that keeps an empty correction out of
 * the database.
 */

const dateOnly = (value) => new Date(`${value}T00:00:00.000Z`)

// --- timestamps and dates ----------------------------------------------------------------

test('a datetime must carry its timezone', () => {
  const utc = new Date('2026-12-21T09:00:00.000Z')

  const reason = 'punched in late after a client call'

  assert.equal(
    validateDirectCorrection({ firstClockInAt: '2026-12-21T09:00:00Z', reason }).firstClockInAt.toISOString(),
    utc.toISOString(),
  )

  assert.equal(
    validateDirectCorrection({ firstClockInAt: '2026-12-21T14:30:00+05:30', reason }).firstClockInAt.toISOString(),
    utc.toISOString(),
  )

  for (const naive of ['2026-12-21T09:00:00', '2026-12-21 09:00', '21-12-2026']) {
    assert.throws(
      () => validateDirectCorrection({ firstClockInAt: naive, reason }),
      (error) => error.statusCode === 400,
      naive,
    )
  }
})

test('a date that does not exist is a validation error, not a silent rollover', () => {
  assert.throws(() => parseDateRange({ from: '2026-02-30' }), (error) => error.statusCode === 400)
  assert.throws(() => parseDateRange({ from: '2026-13-01' }), (error) => error.statusCode === 400)

  const leap = parseDateRange({ from: '2028-02-29', to: '2028-03-01' })
  assert.equal(leap.fromDate.getTime(), dateOnly('2028-02-29').getTime())
})

// --- ranges ------------------------------------------------------------------------------

test('a range ignores the other fields of a shared query string', () => {
  const range = parseDateRange({ from: '2026-12-01', to: '2026-12-07', page: '2', status: 'PRESENT' })

  assert.equal(range.from, '2026-12-01')
  assert.equal(range.to, '2026-12-07')
  assert.equal(
    (range.toDate.getTime() - range.fromDate.getTime()) / 86_400_000,
    6,
    'an inclusive seven-day range spans six midnights',
  )
})

test('a backwards or over-long range is refused', () => {
  assert.throws(
    () => parseDateRange({ from: '2026-12-08', to: '2026-12-01' }),
    (error) => error.statusCode === 400,
  )

  assert.throws(
    () => parseDateRange({ from: '2025-06-01', to: '2026-12-31' }),
    (error) => error.statusCode === 400,
  )

  assert.throws(() => parseDateRange({ to: '2026-12-01' }, { required: true }), (error) => error.statusCode === 400)
})

test('a finalization body rejects fields it does not understand', () => {
  // A POST body is under the caller's control and a typo like `dryRun` must not look like success.
  assert.throws(
    () => validateFinalizationPayload({ from: '2026-12-01', to: '2026-12-07', dryRun: true }),
    (error) => error.statusCode === 400,
  )

  assert.equal(validateFinalizationPayload({ from: '2026-12-01', to: '2026-12-07' }).from, '2026-12-01')
})

test('a summary query narrows to the fields it reads and refuses a bad grouping', () => {
  const summary = validateSummaryQuery({ from: '2026-12-01', to: '2026-12-07', employeeId: 'ignored' })
  assert.equal(summary.groupBy, 'status')
  assert.equal(summary.branchId, null)

  assert.throws(
    () => validateSummaryQuery({ from: '2026-12-01', to: '2026-12-07', groupBy: 'shift' }),
    (error) => error.statusCode === 400,
  )

  assert.throws(
    () => validateSummaryQuery({ from: '2026-12-01', to: '2026-12-07', branchId: 'not-a-uuid' }),
    (error) => error.statusCode === 400,
  )
})

// --- list queries ------------------------------------------------------------------------

test('pagination is bounded and the sort field is an allow-list', () => {
  const defaults = validateAttendanceListQuery({})
  assert.equal(defaults.page, 1)
  assert.equal(defaults.pageSize, 20)
  assert.deepEqual(defaults.orderBy, { workDate: 'desc' })

  assert.throws(
    () => validateAttendanceListQuery({ pageSize: '1000' }),
    (error) => error.statusCode === 400,
  )
  assert.throws(
    () => validateAttendanceListQuery({ order: 'sideways' }),
    (error) => error.statusCode === 400,
  )
  assert.throws(
    () => validateAttendanceListQuery({ status: 'WORKING' }),
    (error) => error.statusCode === 400,
  )

  const ascending = validateAttendanceListQuery({ sort: 'createdAt', order: 'asc', status: 'ABSENT' })
  assert.deepEqual(ascending.orderBy, { createdAt: 'asc' })
  assert.equal(ascending.filters.status, 'ABSENT')
})

// --- corrections -------------------------------------------------------------------------

test('a correction that requests nothing is refused', () => {
  assert.throws(
    () =>
      validateCorrectionRequest({
        workDate: '2026-12-21',
        requestedClockIn: null,
        reason: 'the punch was lost when the reader rebooted',
      }),
    (error) => error.statusCode === 400,
  )

  assert.throws(
    () => validateDirectCorrection({ reason: 'no field is named at all' }),
    (error) => error.statusCode === 400,
  )
})

test('an absent status cannot be asserted through a correction', () => {
  // ABSENT is written by finalization only; a correction states punches or a correctable status.
  assert.ok(!CORRECTABLE_STATUS_VALUES.includes('ABSENT'))

  assert.throws(
    () =>
      validateCorrectionRequest({
        workDate: '2026-12-21',
        requestedStatus: 'ABSENT',
        reason: 'the employee never came in at all today',
      }),
    (error) => error.statusCode === 400,
  )

  const valid = validateCorrectionRequest({
    workDate: '2026-12-21',
    requestedClockIn: '2026-12-21T09:00:00Z',
    reason: 'the reader rejected the badge on the first attempt',
  })
  assert.equal(valid.workDate, '2026-12-21')
})

// --- schedule configuration --------------------------------------------------------------

test('a shift window has to be a real window', () => {
  assert.throws(
    () => validateShiftPayload({ code: 'X', name: 'X', startTime: '09:00', endTime: '09:00' }),
    (error) => error.statusCode === 400,
  )

  assert.throws(
    () =>
      validateShiftPayload({
        code: 'X',
        name: 'X',
        startTime: '22:00',
        endTime: '06:00',
        crossesMidnight: false,
      }),
    (error) => error.statusCode === 400,
  )

  const overnight = validateShiftPayload({
    code: 'night',
    name: 'Night',
    startTime: '22:00',
    endTime: '06:00',
    crossesMidnight: true,
  })
  assert.equal(overnight.crossesMidnight, true)
  assert.equal(overnight.startTime.toISOString(), '1970-01-01T22:00:00.000Z')
})

test('a shift time must be a zero-padded 24-hour clock', () => {
  for (const bad of ['9:00', '24:00', '09:60', '09:00:00', 900]) {
    assert.throws(
      () => validateShiftPayload({ code: 'X', name: 'X', startTime: bad, endTime: '17:00' }),
      (error) => error.statusCode === 400,
      String(bad),
    )
  }
})

test('a weekly pattern is at most one row per weekday', () => {
  assert.throws(() => validateScheduleDays([]), (error) => error.statusCode === 400)
  assert.throws(
    () =>
      validateScheduleDays(
        Array.from({ length: 8 }, (_, index) => ({ dayOfWeek: index + 1, isWorkingDay: false })),
      ),
    (error) => error.statusCode === 400,
  )
  assert.throws(
    () => validateScheduleDays([{ dayOfWeek: 0, isWorkingDay: false }]),
    (error) => error.statusCode === 400,
  )
  assert.throws(
    () => validateScheduleDays([{ dayOfWeek: 1, isWorkingDay: false, shiftId: 'x', lunch: true }]),
    (error) => error.statusCode === 400,
  )

  const parsed = validateScheduleDays([
    { dayOfWeek: 7, isWorkingDay: false },
    { dayOfWeek: 1, isWorkingDay: true, shiftId: '00000000-0000-4000-8000-000000000001' },
  ])
  assert.deepEqual(parsed, [
    { dayOfWeek: 7, isWorkingDay: false, shiftId: null },
    { dayOfWeek: 1, isWorkingDay: true, shiftId: '00000000-0000-4000-8000-000000000001' },
  ])
})

test('a holiday needs a known type and a real date', () => {
  assert.throws(
    () => validateHolidayPayload({ name: 'X', holidayDate: '2026-12-25', holidayType: 'HALF_DAY' }),
    (error) => error.statusCode === 400,
  )

  const parsed = validateHolidayPayload({
    name: 'Year end',
    holidayDate: '2026-12-25',
    holidayType: 'PUBLIC',
    isRecurringAnnually: true,
  })
  assert.equal(parsed.isRecurringAnnually, true)
  assert.equal(parsed.holidayDate.getTime(), dateOnly('2026-12-25').getTime())
})

// --- configuration -----------------------------------------------------------------------

test('the correction window is configurable and bounded', () => {
  assert.equal(readConfig({}).attendance.correctionWindowDays, 30)
  assert.equal(readConfig({ ATTENDANCE_CORRECTION_WINDOW_DAYS: '0' }).attendance.correctionWindowDays, 0)
  assert.equal(readConfig({ ATTENDANCE_CORRECTION_WINDOW_DAYS: '90' }).attendance.correctionWindowDays, 90)

  for (const bad of ['-1', '366', '1.5', 'soon']) {
    assert.throws(() => readConfig({ ATTENDANCE_CORRECTION_WINDOW_DAYS: bad }), /ATTENDANCE_CORRECTION_WINDOW_DAYS/)
  }
})
