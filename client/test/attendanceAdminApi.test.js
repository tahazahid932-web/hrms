import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryError } from '../src/lib/query.js'
import {
  ATTENDANCE_SORT_FIELDS,
  CORRECTION_SORT_FIELDS,
  approveCorrection,
  correctRecord,
  fetchCorrectionQueue,
  fetchEmployeeAttendance,
  fetchRecord,
  fetchRecords,
  fetchSummary,
  finalizeAttendance,
  rejectCorrection,
} from '../src/api/attendanceAdmin.js'
import { bodyOf, jsonResponse, pathOf, withStubbedFetch } from './support/fetchStub.js'

/**
 * Attendance administration, against the routes an administrator uses.
 *
 * The differences from the self-service module are the point: these calls name an employee, the
 * summary requires a date range the record list does not, and `ABSENT` exists only because a
 * finalisation run wrote it.
 */

const emptyPage = { success: true, data: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } }

test('the record list sends its filters, its range and an allowed sort', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, emptyPage),
    async (calls) => {
      await fetchRecords({
        filters: { employeeId: 'e-1', branchId: 'b-1', departmentId: 'd-1', status: 'PRESENT' },
        from: '2026-01-01',
        to: '2026-01-31',
        sort: 'workDate',
        order: 'desc',
        page: 2,
        pageSize: 50,
      })

      const search = new URLSearchParams(pathOf(calls[0]).split('?')[1])

      assert.equal(pathOf(calls[0]).split('?')[0], '/attendance')
      assert.equal(search.get('employeeId'), 'e-1')
      assert.equal(search.get('branchId'), 'b-1')
      assert.equal(search.get('departmentId'), 'd-1')
      assert.equal(search.get('status'), 'PRESENT')
      assert.equal(search.get('from'), '2026-01-01')
      assert.equal(search.get('to'), '2026-01-31')
      assert.equal(search.get('sort'), 'workDate')
      assert.equal(search.get('order'), 'desc')
      assert.equal(search.get('page'), '2')
      assert.equal(search.get('pageSize'), '50')
    },
  )
})

test('the record list may be asked for a range with one end open', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, emptyPage),
    async (calls) => {
      await fetchRecords({ from: '2026-01-01' })
      assert.equal(pathOf(calls[0]), '/attendance?from=2026-01-01')
    },
  )
})

test('the sort allowlists are the server’s columns', () => {
  assert.deepEqual([...ATTENDANCE_SORT_FIELDS], ['workDate', 'status', 'createdAt'])
  assert.deepEqual([...CORRECTION_SORT_FIELDS], ['createdAt', 'status'])
})

test('one record and one employee’s history read what the server sends', async () => {
  await withStubbedFetch(
    (url) =>
      url.includes('/employees/')
        ? jsonResponse(200, {
            success: true,
            data: [{ id: 'a-1', workDate: '2026-01-02', status: 'PRESENT', firstClockInAt: '2026-01-02T06:05:00.000Z', lastClockOutAt: null }],
            summary: { records: 1, present: 1, absent: 0, workedMinutes: 480 },
            from: '2026-01-01',
            to: '2026-01-31',
          })
        : jsonResponse(200, { success: true, data: { id: 'a-1', workDate: '2026-01-02', status: 'MISSING_PUNCH' } }),
    async (calls) => {
      const record = await fetchRecord('a-1')
      const history = await fetchEmployeeAttendance('e-1', { from: '2026-01-01', to: '2026-01-31' })

      assert.equal(pathOf(calls[0]), '/attendance/a-1')
      assert.equal(record.status, 'MISSING_PUNCH')

      assert.equal(pathOf(calls[1]), '/attendance/employees/e-1?from=2026-01-01&to=2026-01-31')
      assert.equal(history.data[0].lastClockOutAt, null, 'no punch stays null, never midnight')
      assert.equal(history.summary.workedMinutes, 480)
      assert.equal(history.from, '2026-01-01')
    },
  )
})

test('an employee history without an employee id fails in the client', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, {}),
    async (calls) => {
      await assert.rejects(() => fetchEmployeeAttendance(undefined), QueryError)
      assert.equal(calls.length, 0)
    },
  )
})

test('the summary requires the range the server requires', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { from: '2026-01-01', to: '2026-01-31', groupBy: 'department', totals: {}, byStatus: [], groups: [], daily: [] } }),
    async (calls) => {
      await assert.rejects(() => fetchSummary({ to: '2026-01-31' }), /from is required/)
      await assert.rejects(() => fetchSummary({ from: '2026-01-01' }), /to is required/)
      assert.equal(calls.length, 0)

      const summary = await fetchSummary({ from: '2026-01-01', to: '2026-01-31', groupBy: 'department', branchId: 'b-1' })

      assert.equal(pathOf(calls[0]), '/attendance/summary?from=2026-01-01&to=2026-01-31&groupBy=department&branchId=b-1')
      assert.equal(summary.groupBy, 'department')
      assert.deepEqual(summary.totals, {})
      assert.equal(Object.hasOwn(summary, 'success'), false, 'the envelope is unwrapped, not passed through')
    },
  )
})

test('the corrections queue is page-based and carries its filters', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, emptyPage),
    async (calls) => {
      await fetchCorrectionQueue({ filters: { status: 'PENDING', employeeId: 'e-1' }, sort: 'createdAt', order: 'asc', page: 3 })

      const search = new URLSearchParams(pathOf(calls[0]).split('?')[1])

      assert.equal(pathOf(calls[0]).split('?')[0], '/attendance/corrections')
      assert.equal(search.get('status'), 'PENDING')
      assert.equal(search.get('employeeId'), 'e-1')
      assert.equal(search.get('sort'), 'createdAt')
      assert.equal(search.get('order'), 'asc')
      assert.equal(search.get('page'), '3')
      assert.equal(search.has('cursor'), false, 'this queue pages by number, not by cursor')
    },
  )
})

test('a review comment is sent as null when the reviewer wrote none', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { id: 'c-1', status: 'APPROVED' } }),
    async (calls) => {
      await approveCorrection('c-1')
      await rejectCorrection('c-2', { reviewComment: '  wrong date  ' })

      assert.deepEqual(bodyOf(calls[0]), { reviewComment: null })
      assert.equal(pathOf(calls[0]), '/attendance/corrections/c-1/approve')
      assert.equal(calls[0].options.method, 'POST')
      assert.equal(pathOf(calls[1]), '/attendance/corrections/c-2/reject')
    },
  )
})

test('a decision already taken is a conflict the screen reports, not retries', async () => {
  await withStubbedFetch(
    () => jsonResponse(409, { success: false, message: 'This correction has already been reviewed' }),
    async () => {
      const error = await approveCorrection('c-1').catch((caught) => caught)

      assert.equal(error.isConflict, true)
      assert.equal(error.message, 'This correction has already been reviewed')
    },
  )
})

test('finalisation sends a range and refuses a request without one', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { from: '2026-01-01', to: '2026-01-07', finalized: 3 } }),
    async (calls) => {
      await assert.rejects(() => finalizeAttendance({ from: '2026-01-01' }), /to is required/)
      assert.equal(calls.length, 0)

      const result = await finalizeAttendance({ from: '2026-01-01', to: '2026-01-07' })

      assert.equal(pathOf(calls[0]), '/attendance/finalization')
      assert.deepEqual(bodyOf(calls[0]), { from: '2026-01-01', to: '2026-01-07' })
      assert.equal(result.finalized, 3)
    },
  )
})

test('a range longer than the server allows comes back as a business-rule refusal', async () => {
  await withStubbedFetch(
    () => jsonResponse(422, { success: false, message: 'the range must not exceed 7 days' }),
    async () => {
      const error = await finalizeAttendance({ from: '2026-01-01', to: '2026-02-01' }).catch((caught) => caught)

      assert.equal(error.isUnprocessable, true)
      assert.match(error.message, /7 days/)
    },
  )
})

test('a direct correction sends the reason with the change', async () => {
  await withStubbedFetch(
    () => jsonResponse(201, { success: true, data: { id: 'c-3' } }),
    async (calls) => {
      await correctRecord('a-1', { firstClockInAt: '2026-01-02T06:00:00.000Z', reason: 'Punch was missed' })

      assert.equal(pathOf(calls[0]), '/attendance/a-1/corrections')
      assert.deepEqual(bodyOf(calls[0]), { firstClockInAt: '2026-01-02T06:00:00.000Z', reason: 'Punch was missed' })
    },
  )
})
