import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import {
  cancelCorrection,
  checkIn,
  checkOut,
  fetchCorrections,
  fetchOverview,
  fetchSchedule,
  requestCorrection,
} from '../src/api/attendance.js'
import { ApiError } from '../src/api/client.js'
import {
  ATTENDANCE_STATUS_LABELS,
  CORRECTABLE_STATUSES,
  CORRECTION_STATUS_LABELS,
  TODAY_STATE,
  buildCorrectionPayload,
  describeCorrections,
  describeHistory,
  describeSchedule,
  describeToday,
  formatDuration,
  formatShiftWindow,
  formatTimeOfDay,
  scheduledWorkMinutes,
  shiftIsoDate,
  todayIsoDate,
  weekdayOf,
} from '../src/ess/attendanceViewModel.js'
import { ESS_ROUTES, isAdminPath, isEssPath } from '../src/ess/paths.js'
import { describeFailure } from '../src/ess/viewModel.js'
import { createInFlightGate } from '../src/hooks/useEssAction.js'

/**
 * The employee attendance screens, tested as data.
 *
 * The client installs no DOM test environment, so what is tested is everything a screen renders
 * from: the API calls, the view models that turn a response into rows, the form validation, and
 * the one-at-a-time gate behind the punch buttons. The screens themselves only place those rows.
 *
 * These are not security tests. The API refuses another employee's record and a terminated
 * employee's write; these describe what the browser shows when it does.
 */

const SHIFT = Object.freeze({
  id: 'e887e1f9-06be-4df9-89aa-8ff7b4e45a76',
  code: 'DAY',
  name: 'Day shift',
  startTime: '09:00',
  endTime: '17:30',
  crossesMidnight: false,
  breakMinutes: 60,
  graceMinutes: 10,
})

const PLAN = Object.freeze({
  workDate: '2026-12-21',
  scheduled: true,
  isHoliday: false,
  isWeeklyOff: false,
  reason: null,
  shift: SHIFT,
  scheduledStart: '2026-12-21T09:00:00.000Z',
  scheduledEnd: '2026-12-21T17:30:00.000Z',
  windowMinutes: 510,
})

const RECORD = Object.freeze({
  id: '9a1f5b6e-0000-4000-8000-00000000c001',
  employeeId: '00000000-0000-4000-8000-00000000a001',
  workDate: '2026-12-21T00:00:00.000Z',
  shiftId: SHIFT.id,
  scheduledStart: '2026-12-21T09:00:00.000Z',
  scheduledEnd: '2026-12-21T17:30:00.000Z',
  firstClockInAt: '2026-12-21T09:04:00.000Z',
  lastClockOutAt: '2026-12-21T17:31:00.000Z',
  workedMinutes: 447,
  breakMinutes: 60,
  lateMinutes: 4,
  earlyDepartureMinutes: 0,
  status: 'PRESENT',
  source: 'WEB',
  isCorrected: false,
  remarks: null,
  createdAt: '2026-12-21T09:04:00.000Z',
  updatedAt: '2026-12-21T17:31:00.000Z',
  shift: { name: 'Day shift' },
})

const OVERVIEW = Object.freeze({
  success: true,
  data: [RECORD],
  from: '2026-11-21',
  to: '2026-12-21',
  today: { workDate: '2026-12-21', plan: PLAN, record: RECORD },
})

const SCHEDULE = Object.freeze({
  success: true,
  from: '2026-12-21',
  to: '2027-01-04',
  today: '2026-12-21',
  assignment: {
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
    workSchedule: { code: 'STANDARD', name: 'Standard week' },
    days: [
      { dayOfWeek: 1, isWorkingDay: true, shift: SHIFT },
      { dayOfWeek: 6, isWorkingDay: false, shift: null },
    ],
  },
  days: [
    {
      workDate: '2026-12-21',
      scheduled: true,
      isHoliday: false,
      isWeeklyOff: false,
      reason: null,
      shift: SHIFT,
      scheduledStart: '2026-12-21T09:00:00.000Z',
      scheduledEnd: '2026-12-21T17:30:00.000Z',
      windowMinutes: 510,
    },
    {
      workDate: '2026-12-25',
      scheduled: false,
      isHoliday: true,
      isWeeklyOff: false,
      reason: null,
      shift: null,
      scheduledStart: null,
      scheduledEnd: null,
      windowMinutes: null,
    },
  ],
  holidays: [
    {
      name: 'Year end',
      holidayDate: '2026-12-25',
      holidayType: 'PUBLIC',
      isRecurringAnnually: false,
    },
  ],
})

const CORRECTION = Object.freeze({
  id: '6d0b3f2a-0000-4000-8000-00000000d001',
  attendanceRecordId: RECORD.id,
  requestedClockIn: null,
  requestedClockOut: '2026-12-21T18:00:00.000Z',
  requestedStatus: 'PRESENT',
  reason: 'I forgot to check out before leaving the office.',
  status: 'PENDING',
  reviewedAt: null,
  reviewComment: null,
  appliedAt: null,
  createdAt: '2026-12-22T08:00:00.000Z',
  record: { id: RECORD.id, workDate: '2026-12-21T00:00:00.000Z', status: 'MISSING_PUNCH' },
})

/** Replace `fetch` for one test; the client reads `ok`, `status` and `text()`. */
async function withFetch(handler, run) {
  const original = globalThis.fetch
  const calls = []

  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options })
    const result = await handler(url, options)

    if (result instanceof Error) throw result

    return {
      ok: result.status >= 200 && result.status < 300,
      status: result.status,
      text: async () => (result.body === undefined ? '' : JSON.stringify(result.body)),
    }
  }

  try {
    await run(calls)
  } finally {
    globalThis.fetch = original
  }
}

// ------------------------------------------------------------------ API calls

test('GET /attendance/me sends no identifier and no range until one is chosen', async () => {
  await withFetch(
    () => ({ status: 200, body: OVERVIEW }),
    async (calls) => {
      const overview = await fetchOverview()

      assert.equal(calls[0].url, '/api/v1/attendance/me', 'no query names an employee')
      assert.equal(calls[0].options.credentials, 'include')
      assert.equal(overview.data.length, 1)
      assert.equal(overview.today.plan.shift.code, 'DAY')
    },
  )
})

test('the history range becomes a from/to query and nothing else', async () => {
  await withFetch(
    () => ({ status: 200, body: OVERVIEW }),
    async (calls) => {
      await fetchOverview({ from: '2026-12-01', to: '2026-12-21' })

      assert.equal(calls[0].url, '/api/v1/attendance/me?from=2026-12-01&to=2026-12-21')
      assert.equal(calls[0].url.includes('employee'), false)
    },
  )
})

test('check-in and check-out are POSTs with no body and no employee identifier', async () => {
  await withFetch(
    () => ({ status: 201, body: { success: true, data: { record: RECORD, plan: PLAN } } }),
    async (calls) => {
      const result = await checkIn()

      assert.equal(calls[0].url, '/api/v1/attendance/me/check-in')
      assert.equal(calls[0].options.method, 'POST')
      assert.equal(calls[0].options.body, undefined, 'the server stamps the time and picks the employee')
      assert.equal(result.record.status, 'PRESENT')
    },
  )

  await withFetch(
    () => ({ status: 200, body: { success: true, data: { record: RECORD, plan: PLAN } } }),
    async (calls) => {
      await checkOut()

      assert.equal(calls[0].url, '/api/v1/attendance/me/check-out')
      assert.equal(calls[0].options.method, 'POST')
      assert.equal(calls[0].options.body, undefined)
    },
  )
})

test('a refused check-in keeps the server message and status', async () => {
  await withFetch(
    () => ({
      status: 409,
      body: { success: false, message: 'A check-in is already open for this employee' },
    }),
    async () => {
      await assert.rejects(checkIn(), (error) => {
        assert.equal(error instanceof ApiError, true)
        assert.equal(error.status, 409)
        assert.equal(error.message, 'A check-in is already open for this employee')
        return true
      })
    },
  )
})

test('a check-in without a session is reported as an ended session', async () => {
  await withFetch(
    () => ({ status: 401, body: { success: false, message: 'Authentication required' } }),
    async () => {
      const error = await checkIn().catch((caught) => caught)

      assert.equal(error.isUnauthenticated, true)
      assert.equal(describeFailure(error).kind, 'session-expired')
      assert.equal(describeFailure(error).signInRequired, true)
    },
  )
})

test('the schedule read takes a range and nothing else', async () => {
  await withFetch(
    () => ({ status: 200, body: SCHEDULE }),
    async (calls) => {
      const schedule = await fetchSchedule({ from: '2026-12-21', to: '2027-01-04' })

      assert.equal(calls[0].url, '/api/v1/attendance/me/schedule?from=2026-12-21&to=2027-01-04')
      assert.equal(schedule.assignment.workSchedule.code, 'STANDARD')
    },
  )
})

test('corrections are listed and sent under the caller own path', async () => {
  await withFetch(
    () => ({ status: 200, body: { success: true, data: [CORRECTION] } }),
    async (calls) => {
      const corrections = await fetchCorrections({ status: 'PENDING' })

      assert.equal(calls[0].url, '/api/v1/attendance/me/corrections?status=PENDING')
      assert.equal(corrections.length, 1)
    },
  )

  await withFetch(
    () => ({ status: 201, body: { success: true, data: { correction: CORRECTION } } }),
    async (calls) => {
      const payload = {
        workDate: '2026-12-21',
        requestedStatus: 'PRESENT',
        reason: 'I forgot to check out before leaving.',
      }
      await requestCorrection(payload)

      assert.equal(calls[0].options.method, 'POST')
      assert.equal(calls[0].url, '/api/v1/attendance/me/corrections')
      assert.deepEqual(JSON.parse(calls[0].options.body), payload)
    },
  )

  await withFetch(
    () => ({ status: 200, body: { success: true, data: { correction: CORRECTION } } }),
    async (calls) => {
      await cancelCorrection(CORRECTION.id)

      assert.equal(calls[0].options.method, 'POST')
      assert.equal(calls[0].url, `/api/v1/attendance/me/corrections/${CORRECTION.id}/cancel`)
    },
  )
})

// ------------------------------------------------------------------ today

test('a day with no record but a scheduled shift is not started, not absent', () => {
  const today = describeToday({ today: { workDate: '2026-12-21', plan: PLAN, record: null } })

  assert.equal(today.state, TODAY_STATE.NOT_STARTED)
  assert.equal(today.status, null, 'no status is invented for a day with no record')
  assert.equal(today.statusLabel, null)
  assert.equal(today.canCheckIn, true)
  assert.equal(today.canCheckOut, false)
  assert.equal(today.shiftName, 'Day shift')
  assert.equal(today.shiftWindow, '09:00 – 17:30')
  assert.equal(today.expected, '7h 30m', 'the window less the unpaid break')
})

test('an open session is checked in, and only check-out is offered', () => {
  const today = describeToday({
    today: {
      workDate: '2026-12-21',
      plan: PLAN,
      record: { ...RECORD, lastClockOutAt: null, status: 'MISSING_PUNCH', workedMinutes: 0 },
    },
  })

  assert.equal(today.state, TODAY_STATE.CHECKED_IN)
  assert.equal(today.canCheckIn, false, 'a second check-in is not offered')
  assert.equal(today.canCheckOut, true)
  assert.equal(today.statusLabel, 'Checked in')
  assert.notEqual(today.checkIn, null)
  assert.equal(today.checkOut, null)
  assert.equal(today.worked, null, 'the server sends 0 for an open session; that is not a duration')
})

test('a completed pair is checked out and shows the status the server derived', () => {
  const today = describeToday({ today: { workDate: '2026-12-21', plan: PLAN, record: RECORD } })

  assert.equal(today.state, TODAY_STATE.CHECKED_OUT)
  assert.equal(today.statusLabel, 'Present')
  assert.equal(today.canCheckIn, false)
  assert.equal(today.canCheckOut, false)
  assert.equal(today.worked, '7h 27m')
})

test('a record with one unusable punch is incomplete, and a finalised absence stays absent', () => {
  const incomplete = describeToday({
    today: {
      workDate: '2026-12-21',
      plan: PLAN,
      record: { ...RECORD, firstClockInAt: null, lastClockOutAt: '2026-12-21T17:31:00.000Z' },
    },
  })
  assert.equal(incomplete.state, TODAY_STATE.INCOMPLETE)

  const absent = describeToday({
    today: {
      workDate: '2026-12-21',
      plan: PLAN,
      record: { ...RECORD, firstClockInAt: null, lastClockOutAt: null, status: 'ABSENT', workedMinutes: 0 },
    },
  })
  assert.equal(absent.state, TODAY_STATE.ABSENT)
  assert.equal(absent.statusLabel, 'Absent')
  assert.equal(absent.message.includes('finalised as an absence'), true)
})

test('holiday, weekly off, unscheduled and no-plan days are told apart', () => {
  const holiday = describeToday({
    today: { workDate: '2026-12-25', plan: { ...PLAN, scheduled: false, isHoliday: true }, record: null },
  })
  assert.equal(holiday.state, TODAY_STATE.HOLIDAY)

  const weeklyOff = describeToday({
    today: { workDate: '2026-12-27', plan: { ...PLAN, scheduled: false, isWeeklyOff: true }, record: null },
  })
  assert.equal(weeklyOff.state, TODAY_STATE.WEEKLY_OFF)

  const unscheduled = describeToday({
    today: {
      workDate: '2026-12-28',
      plan: { ...PLAN, scheduled: false, reason: 'NO_ASSIGNMENT', shift: null },
      record: null,
    },
  })
  assert.equal(unscheduled.state, TODAY_STATE.UNSCHEDULED)
  assert.equal(unscheduled.canCheckIn, true, 'the screen does not refuse what the server may allow')

  const noPlan = describeToday({ today: { workDate: '2026-12-28', plan: null, record: null } })
  assert.equal(noPlan.state, TODAY_STATE.NO_PLAN)

  const nothing = describeToday(null)
  assert.equal(nothing.state, TODAY_STATE.NO_PLAN)
  assert.equal(nothing.date, null)
})

// ------------------------------------------------------------------ history

test('history rows carry the values the API returned, and no invented ones', () => {
  const rows = describeHistory([RECORD])

  assert.equal(rows.length, 1)
  assert.equal(rows[0].statusLabel, 'Present')
  assert.equal(rows[0].duration, '7h 27m')
  assert.equal(rows[0].shiftName, 'Day shift')
  assert.equal(rows[0].isCorrected, false)
})

test('an incomplete record shows no duration, because zero is not a measurement', () => {
  const rows = describeHistory([
    { ...RECORD, lastClockOutAt: null, status: 'MISSING_PUNCH', workedMinutes: 0 },
  ])

  assert.equal(rows[0].duration, null)
  assert.equal(rows[0].statusLabel, 'Missing punch')
})

test('an empty history is an empty list, not a placeholder row', () => {
  assert.deepEqual(describeHistory([]), [])
  assert.deepEqual(describeHistory(null), [])
})

test('every approved status has a label and no label is invented for another code', () => {
  assert.deepEqual(Object.keys(ATTENDANCE_STATUS_LABELS).sort(), [
    'ABSENT',
    'HALF_DAY',
    'HOLIDAY',
    'LATE',
    'MISSING_PUNCH',
    'PRESENT',
    'WEEKLY_OFF',
  ])

  const rows = describeHistory([{ ...RECORD, status: 'SOMETHING_ELSE' }])
  assert.equal(rows[0].statusLabel, 'SOMETHING_ELSE', 'an unknown code is shown as it arrived')
})

// ------------------------------------------------------------------ schedule

test('the schedule renders the assignment, its pattern, the resolved days and the holidays', () => {
  const schedule = describeSchedule(SCHEDULE)

  assert.equal(schedule.hasAssignment, true)
  assert.equal(schedule.scheduleName, 'Standard week')
  assert.equal(schedule.isOpenEnded, true)
  assert.equal(schedule.pattern.length, 2)
  assert.equal(schedule.pattern[0].shiftWindow, '09:00 – 17:30')
  assert.equal(schedule.pattern[1].isWorkingDay, false)
  assert.equal(schedule.days.length, 2)
  assert.equal(schedule.days[1].isHoliday, true)
  assert.equal(schedule.holidays[0].name, 'Year end')
})

test('an unassigned employee is told so, and the window is still described', () => {
  const schedule = describeSchedule({ ...SCHEDULE, assignment: null, days: [], holidays: [] })

  assert.equal(schedule.hasAssignment, false)
  assert.equal(schedule.scheduleName, null)
  assert.deepEqual(schedule.pattern, [])
  assert.deepEqual(schedule.holidays, [])
})

test('an empty schedule payload produces no rows at all', () => {
  const schedule = describeSchedule(null)

  assert.equal(schedule.hasAssignment, false)
  assert.deepEqual(schedule.days, [])
  assert.deepEqual(schedule.holidays, [])
})

// ------------------------------------------------------------------ corrections

test('a pending request can be withdrawn; a decided one cannot', () => {
  const [pending] = describeCorrections([CORRECTION])
  assert.equal(pending.canCancel, true)
  assert.equal(pending.statusLabel, 'Pending')
  assert.equal(pending.requested.includes('Status: Present'), true)
  assert.equal(pending.recordStatusLabel, 'Missing punch')

  for (const status of ['APPROVED', 'REJECTED', 'CANCELLED']) {
    const [row] = describeCorrections([{ ...CORRECTION, status }])
    assert.equal(row.canCancel, false, `${status} is final`)
    assert.equal(row.statusLabel, CORRECTION_STATUS_LABELS[status])
  }
})

test('a correction never renders an approver identity', () => {
  const [row] = describeCorrections([
    {
      ...CORRECTION,
      status: 'APPROVED',
      reviewedAt: '2026-12-23T09:00:00.000Z',
      reviewedByUserId: '00000000-0000-4000-8000-00000000ee01',
      reviewComment: 'Approved after checking the door log.',
    },
  ])

  assert.equal(JSON.stringify(row).includes('ee01'), false)
  assert.equal(row.reviewComment, 'Approved after checking the door log.')
  assert.equal(row.decidedOn, '23 Dec 2026')
})

test('an empty correction history is an empty list', () => {
  assert.deepEqual(describeCorrections([]), [])
  assert.deepEqual(describeCorrections(undefined), [])
})

// ------------------------------------------------------------------ the form

test('a complete correction form becomes the payload the API documents', () => {
  const { payload, errors } = buildCorrectionPayload({
    workDate: '2026-12-21',
    requestedStatus: 'PRESENT',
    checkIn: '09:00',
    checkOut: '17:30',
    reason: 'I forgot to check out before leaving the office.',
  })

  assert.deepEqual(errors, {})
  assert.equal(payload.workDate, '2026-12-21')
  assert.equal(payload.requestedStatus, 'PRESENT')
  assert.equal(payload.reason, 'I forgot to check out before leaving the office.')
  assert.equal(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(payload.requestedClockIn), true)
  assert.equal(payload.requestedClockIn.endsWith('Z'), true, 'the server requires a timezone')
})

test('the form refuses what the server would refuse, before sending it', () => {
  const noReason = buildCorrectionPayload({ workDate: '2026-12-21', requestedStatus: 'PRESENT' })
  assert.equal(noReason.payload, null)
  assert.match(noReason.errors.reason, /at least 10 characters/)

  const shortReason = buildCorrectionPayload({
    workDate: '2026-12-21',
    requestedStatus: 'PRESENT',
    reason: 'too short',
  })
  assert.equal(shortReason.payload, null)

  const nothingAsked = buildCorrectionPayload({
    workDate: '2026-12-21',
    reason: 'A reason that is long enough to pass.',
  })
  assert.equal(nothingAsked.payload, null)
  assert.match(nothingAsked.errors.requestedStatus, /at least one change/)

  const noDate = buildCorrectionPayload({ reason: 'A reason that is long enough to pass.' })
  assert.equal(noDate.payload, null)
  assert.match(noDate.errors.workDate, /Choose the date/)

  const badStatus = buildCorrectionPayload({
    workDate: '2026-12-21',
    requestedStatus: 'ABSENT',
    reason: 'A reason that is long enough to pass.',
  })
  assert.equal(badStatus.payload, null, 'absence is a fact, not something to request')
})

test('only the four correctable statuses are offered', () => {
  assert.deepEqual([...CORRECTABLE_STATUSES], ['PRESENT', 'LATE', 'HALF_DAY', 'MISSING_PUNCH'])
})

// ------------------------------------------------------------------ formatting

test('durations, shift windows and weekdays are formatted from the value', () => {
  assert.equal(formatDuration(0), '0m')
  assert.equal(formatDuration(45), '45m')
  assert.equal(formatDuration(60), '1h')
  assert.equal(formatDuration(450), '7h 30m')
  assert.equal(formatDuration(null), null)

  assert.equal(formatShiftWindow(SHIFT), '09:00 – 17:30')
  assert.equal(formatShiftWindow(null), null)
  assert.equal(formatShiftWindow({ startTime: '22:00' }), null)

  assert.equal(scheduledWorkMinutes(SHIFT), 450)
  assert.equal(scheduledWorkMinutes({ startTime: '22:00', endTime: '06:00', breakMinutes: 45 }), 435)
  assert.equal(scheduledWorkMinutes(null), null)

  assert.equal(weekdayOf('2026-12-21'), 'Mon')
  assert.equal(weekdayOf(null), null)
  assert.equal(shiftIsoDate('2026-12-21', -30), '2026-11-21')
})

test('a punch instant is rendered in the viewer timezone, and a bad value produces nothing', () => {
  const instant = '2026-12-21T09:04:00.000Z'
  const expected = formatTimeOfDay(new Date(instant))

  assert.match(expected, /^\d{2}:\d{2}$/)
  assert.equal(formatTimeOfDay(instant), expected)
  assert.equal(formatTimeOfDay(null), null)
  assert.equal(formatTimeOfDay('not a date'), null)
})

test('the default date is today, in the form the API accepts', () => {
  const today = todayIsoDate(new Date('2026-12-21T12:00:00.000Z'))
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(today, '2026-12-21')
})

// ------------------------------------------------------------------ the screens

test('the attendance screens live inside employee self-service', () => {
  for (const path of [ESS_ROUTES.ATTENDANCE, ESS_ROUTES.SCHEDULE, ESS_ROUTES.CORRECTIONS]) {
    assert.equal(isEssPath(path), true)
    assert.equal(isAdminPath(path), false)
  }

  assert.equal(ESS_ROUTES.ATTENDANCE, '/employee/attendance')
})

test('the attendance screens link only inside employee self-service and hardcode no data', async () => {
  for (const file of [
    '../src/modules/dashboard/EmployeeDashboard.jsx',
    '../src/modules/ess/EmployeeAttendancePage.jsx',
    '../src/modules/ess/EmployeeSchedulePage.jsx',
    '../src/modules/ess/EmployeeCorrectionsPage.jsx',
    '../src/modules/ess/AttendanceUi.jsx',
  ]) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8')

    assert.equal(source.includes('/admin'), false, `${file} links nowhere near administration`)
    assert.equal(source.includes('/employees'), false, `${file} never opens the employee directory`)
    assert.equal(/@example\.com/.test(source), false, `${file} contains no hardcoded employee data`)
    assert.equal(
      source.includes('/api/v1/attendance'),
      false,
      `${file} goes through the API module, not a literal path`,
    )
  }
})

test('every attendance screen goes read-only when the employment has ended', async () => {
  // There is no DOM environment, so the composition is checked where it is written: each screen
  // must consult the employment state, and the state must come from the context read.
  for (const [file, pattern] of [
    ['../src/modules/dashboard/EmployeeDashboard.jsx', /readOnly=\{context\.terminated\}/],
    ['../src/modules/ess/EmployeeAttendancePage.jsx', /readOnly=\{employment\.terminated\}/],
    ['../src/modules/ess/EmployeeCorrectionsPage.jsx', /employment\.terminated \?/],
  ]) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8')
    assert.match(source, pattern, `${file} consults the employment state`)
  }

  const hook = await readFile(
    new URL('../src/hooks/useSelfEmployment.js', import.meta.url),
    'utf8',
  )
  assert.match(hook, /fetchContext/, 'the flag comes from the context read, not from a guess')
})

// ------------------------------------------------------------------ the components themselves

test('every React hook a screen calls is imported from react', async () => {
  // The client build does not resolve free identifiers and the linter does not check them, so a
  // missing `useState` import builds cleanly and crashes on first render. This is the one check
  // that catches it without a DOM.
  const hooks = ['useState', 'useEffect', 'useCallback', 'useMemo', 'useRef', 'useReducer', 'useContext']

  for (const file of [
    '../src/modules/ess/AttendanceUi.jsx',
    '../src/modules/ess/EmployeeAttendancePage.jsx',
    '../src/modules/ess/EmployeeSchedulePage.jsx',
    '../src/modules/ess/EmployeeCorrectionsPage.jsx',
    '../src/modules/dashboard/EmployeeDashboard.jsx',
    '../src/hooks/useEssAction.js',
    '../src/hooks/useSelfEmployment.js',
  ]) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8')
    const imported = new Set(
      (source.match(/import \{([^}]*)\} from 'react'/)?.[1] ?? '')
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean),
    )

    for (const hook of hooks) {
      if (!new RegExp(`\\b${hook}\\s*\\(`).test(source)) continue
      assert.equal(imported.has(hook), true, `${file} calls ${hook} but does not import it`)
    }
  }
})

// ------------------------------------------------------------------ duplicate submission

test('the in-flight gate admits one request at a time', () => {
  const gate = createInFlightGate()

  assert.equal(gate.busy, false)
  assert.equal(gate.begin(), true)
  assert.equal(gate.busy, true)
  assert.equal(gate.begin(), false, 'a second click in the same tick is refused')
  assert.equal(gate.begin(), false)

  gate.end()
  assert.equal(gate.busy, false)
  assert.equal(gate.begin(), true, 'the next attempt is admitted once the first settles')
})
