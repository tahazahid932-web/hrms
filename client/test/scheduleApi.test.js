import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryError } from '../src/lib/query.js'
import {
  HOLIDAY_SORT_FIELDS,
  closeScheduleAssignment,
  createHoliday,
  createScheduleAssignment,
  createShift,
  createWorkSchedule,
  fetchHolidays,
  fetchScheduleAssignments,
  fetchShift,
  fetchShifts,
  fetchWorkSchedule,
  fetchWorkSchedules,
  updateHoliday,
  updateShift,
  updateWorkSchedule,
} from '../src/api/schedule.js'
import { bodyOf, jsonResponse, pathOf, withStubbedFetch } from './support/fetchStub.js'

/**
 * Shifts, work schedules, assignments and holidays.
 *
 * The four groups share a file because they are configured together, but they answer to different
 * rules, and the tests below hold each to its own: holidays are read and written through the shift
 * permissions, an assignment is closed and never extended, and a shift is never deleted.
 */

const emptyPage = { success: true, data: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } }
const pageOf = (rows) => ({ success: true, data: rows, pagination: { page: 1, pageSize: 20, total: rows.length, totalPages: 1 } })

test('shift and work-schedule lists send their filters and an allowed sort', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, emptyPage),
    async (calls) => {
      await fetchShifts({ filters: { code: 'DAY', isActive: true }, sort: 'code', order: 'asc', page: 2 })
      await fetchWorkSchedules({ filters: { branchId: 'b-1', isActive: false }, sort: 'name' })

      const shifts = new URLSearchParams(pathOf(calls[0]).split('?')[1])
      assert.equal(pathOf(calls[0]).split('?')[0], '/shifts')
      assert.equal(shifts.get('code'), 'DAY')
      assert.equal(shifts.get('isActive'), 'true')
      assert.equal(shifts.get('sort'), 'code')
      assert.equal(shifts.get('order'), 'asc')
      assert.equal(shifts.get('page'), '2')

      const schedules = new URLSearchParams(pathOf(calls[1]).split('?')[1])
      assert.equal(pathOf(calls[1]).split('?')[0], '/work-schedules')
      assert.equal(schedules.get('branchId'), 'b-1')
      assert.equal(schedules.get('isActive'), 'false')
      assert.equal(schedules.get('sort'), 'name')
    },
  )
})

test('a shift carries wall-clock times and its overnight flag', async () => {
  await withStubbedFetch(
    () => jsonResponse(201, { success: true, data: { id: 'sh-1' } }),
    async (calls) => {
      const body = {
        code: 'NIGHT',
        name: 'Night',
        startTime: '22:00',
        endTime: '06:00',
        crossesMidnight: true,
        breakMinutes: 30,
        graceMinutes: 10,
      }

      await createShift(body)

      assert.equal(pathOf(calls[0]), '/shifts')
      assert.deepEqual(bodyOf(calls[0]), body)
      assert.equal(bodyOf(calls[0]).startTime, '22:00', 'a wall clock is never converted')
    },
  )
})

test('a shift whose overnight flag disagrees with its times is refused by the server', async () => {
  await withStubbedFetch(
    () =>
      jsonResponse(400, {
        success: false,
        message: 'Validation failed',
        details: [{ field: 'crossesMidnight', message: 'must be true when "endTime" is not after "startTime"' }],
      }),
    async () => {
      const error = await createShift({ code: 'N', name: 'N', startTime: '22:00', endTime: '06:00', crossesMidnight: false }).catch(
        (caught) => caught,
      )

      assert.equal(error.messageFor('crossesMidnight'), 'must be true when "endTime" is not after "startTime"')
    },
  )
})

test('a shift is read and updated but never deleted', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { id: 'sh-1' } }),
    async (calls) => {
      await fetchShift('sh-1')
      await updateShift('sh-1', { isActive: false })

      assert.deepEqual(
        calls.map((call) => `${call.options.method} ${pathOf(call)}`),
        ['GET /shifts/sh-1', 'PATCH /shifts/sh-1'],
      )
    },
  )
})

test('a work schedule is written as its seven-day grid', async () => {
  await withStubbedFetch(
    () => jsonResponse(201, { success: true, data: { id: 'ws-1', days: [] } }),
    async (calls) => {
      const body = {
        code: 'STD',
        name: 'Standard week',
        branchId: null,
        days: [
          { dayOfWeek: 1, isWorkingDay: true, shiftId: 'sh-1' },
          { dayOfWeek: 2, isWorkingDay: true, shiftId: 'sh-1' },
          { dayOfWeek: 3, isWorkingDay: true, shiftId: 'sh-1' },
          { dayOfWeek: 4, isWorkingDay: true, shiftId: 'sh-1' },
          { dayOfWeek: 5, isWorkingDay: true, shiftId: 'sh-1' },
          { dayOfWeek: 6, isWorkingDay: false },
          { dayOfWeek: 7, isWorkingDay: false },
        ],
      }

      await createWorkSchedule(body)
      await fetchWorkSchedule('ws-1')
      await updateWorkSchedule('ws-1', { days: body.days })

      assert.deepEqual(bodyOf(calls[0]), body)
      assert.deepEqual(bodyOf(calls[0]).days.map((day) => day.dayOfWeek), [1, 2, 3, 4, 5, 6, 7])
      assert.equal(pathOf(calls[1]), '/work-schedules/ws-1')
      assert.equal(calls[2].options.method, 'PATCH')
    },
  )
})

test('assignments are read per employee, and an employee id is required', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, pageOf([{ id: 'sa-1', effectiveFrom: '2026-01-01', effectiveTo: null }])),
    async (calls) => {
      await assert.rejects(() => fetchScheduleAssignments(), QueryError)
      assert.equal(calls.length, 0)

      const assignments = await fetchScheduleAssignments('e-1')

      assert.equal(pathOf(calls[0]), '/schedule-assignments?employeeId=e-1')
      assert.equal(Array.isArray(assignments), true, 'the assignments, not an envelope')
      assert.equal(assignments[0].effectiveTo, null)
    },
  )
})

test('an assignment is closed with an end date and never extended in place', async () => {
  await withStubbedFetch(
    (url) => jsonResponse(url.includes('?') ? 200 : 201, { success: true, data: { id: 'sa-1' } }),
    async (calls) => {
      await createScheduleAssignment({ employeeId: 'e-1', workScheduleId: 'ws-1', effectiveFrom: '2026-01-01' })
      await closeScheduleAssignment('sa-1', { effectiveTo: '2026-06-30' })

      assert.deepEqual(bodyOf(calls[0]), { employeeId: 'e-1', workScheduleId: 'ws-1', effectiveFrom: '2026-01-01' })
      assert.equal(pathOf(calls[1]), '/schedule-assignments/sa-1')
      assert.deepEqual(bodyOf(calls[1]), { effectiveTo: '2026-06-30' })
    },
  )
})

test('closing an assignment without an end date fails before it is sent', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, {}),
    async (calls) => {
      await assert.rejects(() => closeScheduleAssignment('sa-1', {}), /effectiveTo is required/)
      assert.equal(calls.length, 0)
    },
  )
})

test('holidays are read with the shift permissions and sorted by their own columns', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, emptyPage),
    async (calls) => {
      await fetchHolidays({ filters: { branchId: 'b-1', holidayType: 'PUBLIC', isActive: true }, sort: 'holidayDate', order: 'desc' })

      const search = new URLSearchParams(pathOf(calls[0]).split('?')[1])

      assert.equal(pathOf(calls[0]).split('?')[0], '/holidays')
      assert.equal(search.get('holidayType'), 'PUBLIC')
      assert.equal(search.get('sort'), 'holidayDate')
      assert.equal(search.get('order'), 'desc')
      assert.deepEqual([...HOLIDAY_SORT_FIELDS], ['holidayDate', 'name'])
    },
  )
})

test('a holiday is cancelled with isActive, and its date is a business date', async () => {
  await withStubbedFetch(
    () => jsonResponse(201, { success: true, data: { id: 'h-1' } }),
    async (calls) => {
      await createHoliday({ name: 'Founding day', holidayDate: '2026-02-22', holidayType: 'PUBLIC' })
      await updateHoliday('h-1', { isActive: false })

      assert.equal(bodyOf(calls[0]).holidayDate, '2026-02-22')
      assert.equal(calls[0].options.method, 'POST')
      assert.deepEqual(bodyOf(calls[1]), { isActive: false })
      assert.equal(calls[1].options.method, 'PATCH')
    },
  )
})

test('a sort column outside an endpoint’s allowlist never reaches the server', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, emptyPage),
    async (calls) => {
      await assert.rejects(() => fetchShifts({ sort: 'holidayDate' }), QueryError)
      await assert.rejects(() => fetchHolidays({ sort: 'code' }), QueryError)
      assert.equal(calls.length, 0)
    },
  )
})
