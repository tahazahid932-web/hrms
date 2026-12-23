import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DAY_PORTION,
  SKIP_REASON,
  buildLeaveDays,
  createCalendar,
  hasWorkingDay,
  portionDays,
  roundDays,
  totalDays,
} from '../src/leave/leaveDays.js'
import { findOverlaps, hasOverlap, overlapOf, rangesOverlap } from '../src/leave/overlap.js'

/**
 * LM-1 groundwork: leave day arithmetic and overlap predicates.
 *
 * These tests are policy-free by construction — they assert the arithmetic every policy depends on
 * (which dates count, how halves add up, when two ranges touch), not any company rule about
 * entitlement, accrual or approval. Company rules arrive with the LM-2 to LM-9 tests once the
 * decision package is approved.
 */

const calendar = createCalendar({ weeklyOffDays: [6, 7], holidays: ['2026-12-25', '2026-01-01'] })

// --- calendar classification -------------------------------------------------------------

test('a working day is neither a weekly off nor a holiday', () => {
  assert.equal(calendar.isWorkingDay('2026-12-21'), true, 'a Monday')
  assert.equal(calendar.isWorkingDay('2026-12-25'), false, 'a branch-wide public holiday')
  assert.equal(calendar.isWorkingDay('2026-12-26'), false, 'a Saturday')
  assert.equal(calendar.isWeeklyOff('2026-12-27'), true, 'a Sunday')
  assert.equal(calendar.isHoliday('2026-12-25'), true)

  const fri = calendar.isWorkingDay('2026-12-25')
  assert.equal(fri, false)
})

test('a six-day week is expressed as five off days and one working day', () => {
  const sixDay = createCalendar({ weeklyOffDays: [7] })

  assert.equal(sixDay.isWorkingDay('2026-12-26'), true, 'Saturday is worked')
  assert.equal(sixDay.isWorkingDay('2026-12-27'), false, 'Sunday is not')
})

test('a holiday row with a Date is accepted alongside a plain string', () => {
  const mixed = createCalendar({
    weeklyOffDays: [],
    holidays: ['2026-12-25', { holidayDate: new Date('2026-12-31T00:00:00.000Z') }],
  })

  assert.equal(mixed.isHoliday('2026-12-25'), true)
  assert.equal(mixed.isHoliday('2026-12-31'), true)
  assert.equal(mixed.isHoliday('2026-12-30'), false)
})

// --- day building -------------------------------------------------------------------------

test('holidays and weekly offs are skipped, not counted', () => {
  const result = buildLeaveDays({
    from: '2026-12-21',
    to: '2026-12-27',
    calendar,
  })

  assert.deepEqual(
    result.days.map((day) => day.leaveDate),
    ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'],
  )
  assert.deepEqual(result.skipped, [
    { leaveDate: '2026-12-25', reason: SKIP_REASON.HOLIDAY },
    { leaveDate: '2026-12-26', reason: SKIP_REASON.WEEKLY_OFF },
    { leaveDate: '2026-12-27', reason: SKIP_REASON.WEEKLY_OFF },
  ])
  assert.equal(result.totalDays, 4)
})

test('a half day counts as half, and the total is exact', () => {
  const result = buildLeaveDays({
    from: '2026-12-21',
    to: '2026-12-24',
    portions: { '2026-12-22': DAY_PORTION.HALF_AM, '2026-12-24': DAY_PORTION.HALF_PM },
    calendar,
  })

  assert.equal(result.totalDays, 3)
  assert.deepEqual(
    result.days.map((day) => [day.leaveDate, day.dayPortion, day.days]),
    [
      ['2026-12-21', 'FULL', 1],
      ['2026-12-22', 'HALF_AM', 0.5],
      ['2026-12-23', 'FULL', 1],
      ['2026-12-24', 'HALF_PM', 0.5],
    ],
  )
})

test('a single working day is one day, a single non-working day is none', () => {
  assert.equal(buildLeaveDays({ from: '2026-12-21', to: '2026-12-21', calendar }).totalDays, 1)

  const weekend = buildLeaveDays({ from: '2026-12-26', to: '2026-12-27', calendar })
  assert.equal(weekend.totalDays, 0)
  assert.equal(weekend.days.length, 0)
  assert.equal(hasWorkingDay({ from: '2026-12-24', to: '2026-12-27', calendar }), true)
})

test('a portion on a non-working date is refused, not silently dropped', () => {
  assert.throws(
    () =>
      buildLeaveDays({
        from: '2026-12-21',
        to: '2026-12-26',
        portions: { '2026-12-25': DAY_PORTION.HALF_AM },
        calendar,
      }),
    (error) => error.statusCode === 400 && String(error.details?.[0]?.message).includes('working day'),
  )
})

test('a portion outside the range is refused', () => {
  assert.throws(
    () =>
      buildLeaveDays({
        from: '2026-12-21',
        to: '2026-12-22',
        portions: { '2026-12-23': DAY_PORTION.HALF_AM },
        calendar,
      }),
    (error) => error.statusCode === 400 && String(error.details?.[0]?.message).includes('outside'),
  )
})

test('a backwards range is a validation error, and a malformed date never reaches the builder', () => {
  assert.throws(
    () => buildLeaveDays({ from: '2026-12-24', to: '2026-12-21', calendar }),
    (error) => error.statusCode === 400,
  )
  // A date that never existed, which a naive Date constructor would roll to 2 March.
  assert.throws(
    () => buildLeaveDays({ from: '2026-02-30', to: '2026-03-02', calendar }),
    (error) => error.statusCode === 400,
  )
  assert.throws(() => buildLeaveDays({ from: '21-12-2026', to: '2026-12-22', calendar }), {
    statusCode: 400,
  })
})

test('a month boundary and a year boundary are inclusive on both ends', () => {
  const monthEnd = buildLeaveDays({
    from: '2026-01-29',
    to: '2026-02-02',
    calendar: createCalendar({ weeklyOffDays: [6, 7] }),
  })
  assert.deepEqual(
    monthEnd.days.map((day) => day.leaveDate),
    ['2026-01-29', '2026-01-30', '2026-02-02'],
  )

  const yearEnd = buildLeaveDays({
    from: '2026-12-31',
    to: '2027-01-02',
    calendar: createCalendar({ weeklyOffDays: [6, 7], holidays: ['2027-01-01'] }),
  })
  assert.deepEqual(yearEnd.days.map((day) => day.leaveDate), ['2026-12-31'])
})

test('a leap day is a real date and a non-leap 29 February is not', () => {
  const leap = buildLeaveDays({
    from: '2028-02-28',
    to: '2028-03-01',
    calendar: createCalendar({ weeklyOffDays: [6, 7] }),
  })
  assert.deepEqual(leap.days.map((day) => day.leaveDate), ['2028-02-28', '2028-02-29', '2028-03-01'])

  assert.throws(() => buildLeaveDays({ from: '2027-02-29', to: '2027-03-01', calendar }), {
    statusCode: 400,
  })
})

// --- arithmetic helpers -------------------------------------------------------------------

test('portions map to the documented decimal values only', () => {
  assert.equal(portionDays(DAY_PORTION.FULL), 1)
  assert.equal(portionDays(DAY_PORTION.HALF_AM), 0.5)
  assert.equal(portionDays(DAY_PORTION.HALF_PM), 0.5)
  assert.throws(() => portionDays('QUARTER'), TypeError)
})

test('totals round to two decimals so a long half-day series stays exact', () => {
  const days = Array.from({ length: 9 }, () => ({ days: 0.5 }))
  assert.equal(totalDays(days), 4.5)

  const drift = [{ days: 0.1 }, { days: 0.2 }]
  assert.equal(totalDays(drift), 0.3)
  assert.equal(roundDays(1.005), 1.01)
})

// --- overlap ------------------------------------------------------------------------------

test('ranges that share a single day overlap', () => {
  assert.equal(rangesOverlap({ from: '2026-12-21', to: '2026-12-23' }, { from: '2026-12-23', to: '2026-12-25' }), true)
  assert.deepEqual(
    overlapOf({ from: '2026-12-21', to: '2026-12-23' }, { from: '2026-12-23', to: '2026-12-25' }),
    { from: '2026-12-23', to: '2026-12-23' },
  )
})

test('adjacent ranges do not overlap', () => {
  assert.equal(rangesOverlap({ from: '2026-12-21', to: '2026-12-23' }, { from: '2026-12-24', to: '2026-12-26' }), false)
  assert.equal(overlapOf({ from: '2026-12-21', to: '2026-12-23' }, { from: '2026-12-24', to: '2026-12-26' }), null)
})

test('a contained range overlaps and reports the narrower span', () => {
  assert.deepEqual(
    overlapOf({ from: '2026-12-01', to: '2026-12-31' }, { from: '2026-12-10', to: '2026-12-12' }),
    { from: '2026-12-10', to: '2026-12-12' },
  )
})

test('findOverlaps reports every conflict with its span and passes the row through', () => {
  const candidate = { from: '2026-12-21', to: '2026-12-25' }
  const existing = [
    { id: 'a', from: '2026-12-01', to: '2026-12-02' },
    { id: 'b', from: '2026-12-24', to: '2026-12-28' },
    { id: 'c', from: '2026-12-25', to: '2026-12-25' },
    { id: 'd', from: '2026-12-26', to: '2026-12-30' },
  ]

  const conflicts = findOverlaps(candidate, existing)

  assert.deepEqual(conflicts.map((entry) => entry.range.id), ['b', 'c'])
  assert.deepEqual(conflicts.map((entry) => entry.overlap), [
    { from: '2026-12-24', to: '2026-12-25' },
    { from: '2026-12-25', to: '2026-12-25' },
  ])
  assert.equal(hasOverlap(candidate, existing), true)
  assert.equal(hasOverlap(candidate, []), false)
})
