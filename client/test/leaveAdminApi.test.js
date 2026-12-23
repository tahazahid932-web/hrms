import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryError } from '../src/lib/query.js'
import {
  LEAVE_SORT_FIELDS,
  adjustLeaveBalance,
  approveCancellationRequest,
  approveLeaveRequest,
  assessLeavePolicy,
  cancelLeaveRequest,
  carryForwardLeave,
  createLeaveOverride,
  createLeaveType,
  expireLeaveCarryForward,
  fetchApprovalQueue,
  fetchAttendanceProjection,
  fetchCancellationRequests,
  fetchEmployeeBalances,
  fetchLeaveCalendar,
  fetchLeaveLiability,
  fetchLeavePolicies,
  fetchLeaveRequest,
  fetchLeaveRequests,
  fetchLeaveTypes,
  fetchPayrollInputs,
  openLeaveBalance,
  reconcileLeaveAccrual,
  rebuildLeaveAccrual,
  rejectCancellationRequest,
  rejectLeaveRequest,
  requestLeaveChanges,
  runLeaveAccrual,
  seedLeaveConfiguration,
  syncAttendanceProjection,
  verifyLeavePolicy,
} from '../src/api/leaveAdmin.js'
import { bodyOf, jsonResponse, pathOf, withStubbedFetch } from './support/fetchStub.js'

/**
 * Leave administration.
 *
 * Three contracts get the most attention here because they are the easiest to get quietly wrong:
 * the approval queue's cursor is opaque, an adjustment's `operationKey` is an idempotency key rather
 * than a nonce, and a balance's cache verdict must be reported rather than resolved by the client.
 */

const emptyPage = {
  success: true,
  applications: [],
  total: 0,
  pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
}

test('the queue is cursor-based: the cursor is sent back untouched', async () => {
  await withStubbedFetch(
    () =>
      jsonResponse(200, {
        success: true,
        applications: [{ id: 'app-1' }],
        total: 1,
        truncated: false,
        hasMore: true,
        limit: 25,
        candidates: 12,
        pendingTotal: 31,
        nextCursor: 'eyJhIjoiYXBwLTEifQ',
        anomalies: { missingSubmittedAt: 0 },
      }),
    async (calls) => {
      const queue = await fetchApprovalQueue({ limit: 25, cursor: 'eyJhIjoiYXBwLTEifQ' })

      assert.equal(pathOf(calls[0]), '/leave/queue?limit=25&cursor=eyJhIjoiYXBwLTEifQ')
      assert.deepEqual(queue.applications, [{ id: 'app-1' }])
      assert.equal(queue.nextCursor, 'eyJhIjoiYXBwLTEifQ')
      assert.equal(queue.pendingTotal, 31, 'the whole queue, not this page')
      assert.equal(queue.candidates, 12)
      assert.equal(queue.hasMore, true)
      assert.equal(Object.hasOwn(queue, 'success'), false)
    },
  )
})

test('the queue is asked for without a cursor the first time', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, applications: [], nextCursor: null, anomalies: { missingSubmittedAt: 2 } }),
    async (calls) => {
      const queue = await fetchApprovalQueue()

      assert.equal(pathOf(calls[0]), '/leave/queue')
      assert.equal(queue.anomalies.missingSubmittedAt, 2, 'an anomaly is reported, not hidden')
    },
  )
})

test('the request list pages and sorts by the columns the server allows', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, emptyPage),
    async (calls) => {
      await fetchLeaveRequests({
        filters: { status: 'PENDING', leaveTypeId: 'lt-1', employeeId: 'e-1', departmentId: 'd-1', branchId: 'b-1' },
        from: '2026-01-01',
        to: '2026-12-31',
        sort: 'startDate',
        order: 'desc',
        page: 2,
        pageSize: 100,
      })

      const search = new URLSearchParams(pathOf(calls[0]).split('?')[1])

      assert.equal(pathOf(calls[0]).split('?')[0], '/leave/requests')
      assert.equal(search.get('status'), 'PENDING')
      assert.equal(search.get('leaveTypeId'), 'lt-1')
      assert.equal(search.get('employeeId'), 'e-1')
      assert.equal(search.get('departmentId'), 'd-1')
      assert.equal(search.get('branchId'), 'b-1')
      assert.equal(search.get('from'), '2026-01-01')
      assert.equal(search.get('to'), '2026-12-31')
      assert.equal(search.get('sort'), 'startDate')
      assert.equal(search.get('pageSize'), '100')
      assert.deepEqual([...LEAVE_SORT_FIELDS], ['startDate', 'submittedAt', 'status', 'createdAt'])
    },
  )
})

test('the request list reads the rows the endpoint names, not a `data` member it never sends', async () => {
  await withStubbedFetch(
    () =>
      jsonResponse(200, {
        success: true,
        applications: [{ id: 'app-1' }, { id: 'app-2' }],
        total: 2,
        pagination: { page: 1, pageSize: 20, total: 2, totalPages: 1, hasNextPage: false, hasPreviousPage: false },
      }),
    async () => {
      const page = await fetchLeaveRequests({ pageSize: 20 })

      assert.equal(page.data.length, 2, 'both applications survive')
      assert.deepEqual(
        page.data.map((row) => row.id),
        ['app-1', 'app-2'],
      )
      assert.equal(page.pagination.total, 2)
    },
  )
})

test('the request list reports an empty page rather than inventing rows', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, applications: [], total: 0, pagination: { page: 1, pageSize: 20, total: 0 } }),
    async () => {
      const page = await fetchLeaveRequests()

      assert.deepEqual(page.data, [])
    },
  )
})

test('a decision is its own route, with the comment it was given', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { id: 'app-1', status: 'APPROVED' } }),
    async (calls) => {
      await approveLeaveRequest('app-1', { comment: 'Approved' })
      await rejectLeaveRequest('app-2')
      await requestLeaveChanges('app-3', { comment: 'Attach a certificate' })
      await cancelLeaveRequest('app-4')

      assert.deepEqual(
        calls.map((call) => `${call.options.method} ${pathOf(call)}`),
        [
          'POST /leave/requests/app-1/approve',
          'POST /leave/requests/app-2/reject',
          'POST /leave/requests/app-3/request-changes',
          'POST /leave/requests/app-4/cancel',
        ],
      )
      assert.deepEqual(bodyOf(calls[0]), { comment: 'Approved' })
      assert.deepEqual(bodyOf(calls[1]), { comment: null })
    },
  )
})

test('a decision on an already-decided request is a conflict, not a retry', async () => {
  await withStubbedFetch(
    () => jsonResponse(409, { success: false, message: 'This request has already been decided' }),
    async () => {
      const error = await approveLeaveRequest('app-1').catch((caught) => caught)

      assert.equal(error.isConflict, true)
      assert.match(error.message, /already been decided/)
    },
  )
})

test('the detail, the projection and a re-sync are read and written separately', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { id: 'app-1' } }),
    async (calls) => {
      await fetchLeaveRequest('app-1')
      await fetchAttendanceProjection('app-1')
      await syncAttendanceProjection('app-1')

      assert.deepEqual(
        calls.map((call) => `${call.options.method} ${pathOf(call)}`),
        [
          'GET /leave/requests/app-1',
          'GET /leave/requests/app-1/attendance-projection',
          'POST /leave/requests/app-1/attendance-sync',
        ],
      )
    },
  )
})

test('an adjustment carries a signed number of days and the caller’s idempotency key', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { ledgerEntryId: 'le-1' } }),
    async (calls) => {
      const body = {
        employeeId: 'e-1',
        leaveTypeId: 'lt-1',
        periodYear: 2026,
        days: -2.5,
        reason: 'Duplicate credit',
        operationKey: 'adjust-e-1-lt-1-2026-0001',
      }

      const result = await adjustLeaveBalance(body)

      assert.equal(pathOf(calls[0]), '/leave/balances/adjust')
      assert.deepEqual(bodyOf(calls[0]), body)
      assert.equal(bodyOf(calls[0]).days, -2.5, 'a negative number removes days and keeps its sign')
      assert.equal(result.ledgerEntryId, 'le-1')
    },
  )
})

test('an adjustment the server refuses by rule keeps its message', async () => {
  await withStubbedFetch(
    () => jsonResponse(422, { success: false, message: 'the balance would fall below zero' }),
    async () => {
      const error = await adjustLeaveBalance({
        employeeId: 'e-1',
        leaveTypeId: 'lt-1',
        periodYear: 2026,
        days: -40,
        reason: 'Correction',
        operationKey: 'adjust-0001',
      }).catch((caught) => caught)

      assert.equal(error.isUnprocessable, true)
      assert.match(error.message, /below zero/)
    },
  )
})

test('an opening balance and the statement are read from the balance routes', async () => {
  await withStubbedFetch(
    (url) =>
      url.includes('/opening')
        ? jsonResponse(201, { success: true, data: { id: 'b-1' } })
        : jsonResponse(200, {
            success: true,
            data: {
              employeeId: 'e-1',
              periodYear: 2026,
              generatedAt: '2026-01-31T00:00:00.000Z',
              scope: 'AUTHORIZED',
              balances: [
                { leaveTypeId: 'lt-1', availableDays: 12, cachedAvailableDays: 9, cachePresent: true, cacheConsistent: false },
              ],
            },
          }),
    async (calls) => {
      const statement = await fetchEmployeeBalances('e-1', { periodYear: 2026, page: 1 })
      await openLeaveBalance({ employeeId: 'e-1', leaveTypeId: 'lt-1', periodYear: 2026, days: 12, note: 'Carried in' })

      assert.equal(pathOf(calls[0]), '/leave/balances/e-1?periodYear=2026&page=1')
      assert.equal(statement.scope, 'AUTHORIZED')
      assert.equal(statement.balances[0].cacheConsistent, false, 'a cache verdict is data, not a client decision')
      assert.equal(pathOf(calls[1]), '/leave/balances/opening')
      assert.equal(bodyOf(calls[1]).days, 12)
    },
  )
})

test('a balance statement without an employee id fails in the client', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, {}),
    async (calls) => {
      await assert.rejects(() => fetchEmployeeBalances(), QueryError)
      assert.equal(calls.length, 0)
    },
  )
})

test('an accrual run names the month it runs in, and a dry run is a request of its own', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { dryRun: true, credited: 0 } }),
    async (calls) => {
      await runLeaveAccrual({ periodYear: 2026, periodMonth: 2, dryRun: true })
      await carryForwardLeave({ fromYear: 2025, dryRun: false })
      await expireLeaveCarryForward()
      await rebuildLeaveAccrual({ employeeId: 'e-1', periodYear: 2026 })

      assert.deepEqual(bodyOf(calls[0]), { periodYear: 2026, periodMonth: 2, dryRun: true })
      assert.equal(pathOf(calls[1]), '/leave/accruals/carry-forward')
      assert.deepEqual(bodyOf(calls[1]), { fromYear: 2025, dryRun: false })
      assert.equal(pathOf(calls[2]), '/leave/accruals/expiry')
      assert.deepEqual(bodyOf(calls[2]), {})
      assert.equal(pathOf(calls[3]), '/leave/accruals/rebuild')
    },
  )
})

test('reconciliation compares the ledger with the cache', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { consistent: false, rows: [] } }),
    async (calls) => {
      const result = await reconcileLeaveAccrual({ employeeId: 'e-1', periodYear: 2026 })

      assert.equal(pathOf(calls[0]), '/leave/accruals/reconcile?employeeId=e-1&periodYear=2026')
      assert.equal(result.consistent, false)
    },
  )
})

test('the four reports spread their members and are read as such', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, from: '2026-01-01', to: '2026-01-31', rows: [], totals: {} }),
    async (calls) => {
      const calendar = await fetchLeaveCalendar({ from: '2026-01-01', to: '2026-01-31' })
      const payroll = await fetchPayrollInputs({ from: '2026-01-01', to: '2026-01-31', employeeId: 'e-1' })
      const liability = await fetchLeaveLiability({ periodYear: 2026 })

      assert.equal(pathOf(calls[0]), '/leave/reports/calendar?from=2026-01-01&to=2026-01-31')
      assert.equal(pathOf(calls[1]), '/leave/reports/payroll-inputs?from=2026-01-01&to=2026-01-31&employeeId=e-1')
      assert.equal(pathOf(calls[2]), '/leave/reports/liability?periodYear=2026')
      assert.equal(calendar.from, '2026-01-01')
      assert.equal(Object.hasOwn(calendar, 'success'), false)
      assert.deepEqual(payroll.totals, {})
      assert.equal(liability.to, '2026-01-31')
    },
  )
})

test('the leave types are read with an active-only flag the server understands', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: [{ id: 'lt-1', code: 'ANNUAL' }] }),
    async (calls) => {
      const types = await fetchLeaveTypes({ activeOnly: true })
      await fetchLeaveTypes()

      assert.equal(pathOf(calls[0]), '/leave/types?activeOnly=true')
      assert.equal(pathOf(calls[1]), '/leave/types', 'false is omitted, because the server reads anything but "true" as all')
      assert.equal(types[0].code, 'ANNUAL')
    },
  )
})

test('policies, verification and the statutory assessment are three separate writes', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { id: 'lp-1' } }),
    async (calls) => {
      await fetchLeavePolicies({ leaveTypeId: 'lt-1' })
      await verifyLeavePolicy('lp-1', { reference: 'MOL circular 2026/14', statutoryMinimumDays: 21 })
      await assessLeavePolicy('lp-1', { status: 'NOT_APPLICABLE', note: 'No statutory floor applies to this contract type' })
      await createLeaveType({ code: 'ANNUAL', name: 'Annual leave' })
      await seedLeaveConfiguration()

      assert.equal(pathOf(calls[0]), '/leave/policies?leaveTypeId=lt-1')
      assert.equal(pathOf(calls[1]), '/leave/policies/lp-1/verify')
      assert.deepEqual(bodyOf(calls[1]), { reference: 'MOL circular 2026/14', note: null, statutoryMinimumDays: 21 })
      assert.equal(pathOf(calls[2]), '/leave/policies/lp-1/statutory-assessment')
      assert.deepEqual(bodyOf(calls[2]), {
        status: 'NOT_APPLICABLE',
        note: 'No statutory floor applies to this contract type',
      })
      assert.equal(pathOf(calls[3]), '/leave/types')
      assert.equal(pathOf(calls[4]), '/leave/config/seed')
    },
  )
})

test('verification and assessment refuse to send a request the server would reject', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, {}),
    async (calls) => {
      await assert.rejects(() => verifyLeavePolicy('lp-1', {}), /reference is required/)
      await assert.rejects(() => assessLeavePolicy('lp-1', { status: 'UNDER_REVIEW' }), /note is required/)
      assert.equal(calls.length, 0)
    },
  )
})

test('an override assigns a policy to an employee; it is not a day adjustment', async () => {
  await withStubbedFetch(
    () => jsonResponse(201, { success: true, data: { id: 'ov-1' } }),
    async (calls) => {
      const body = {
        employeeId: 'e-1',
        leavePolicyId: 'lp-1',
        effectiveFrom: '2026-01-01',
        effectiveTo: null,
        overrideReason: 'Negotiated contract',
      }

      await createLeaveOverride(body)

      assert.equal(pathOf(calls[0]), '/leave/overrides')
      assert.deepEqual(bodyOf(calls[0]), body)
      assert.equal(Object.hasOwn(bodyOf(calls[0]), 'days'), false, 'days belong to /leave/balances/adjust')
    },
  )
})

test('the cancellation queue is page-based and its rows live under `requests`', async () => {
  await withStubbedFetch(
    () =>
      jsonResponse(200, {
        success: true,
        data: { requests: [{ id: 'cr-1', status: 'PENDING' }], pagination: { page: 1, pageSize: 20, total: 1 } },
      }),
    async (calls) => {
      const page = await fetchCancellationRequests({ status: 'PENDING', page: 2, pageSize: 10 })

      assert.equal(pathOf(calls[0]), '/leave/cancellation-requests?status=PENDING&page=2&pageSize=10')
      assert.equal(page.requests.length, 1)
      assert.equal(Object.hasOwn(page, 'data'), false, 'the array key is `requests`, not `data`')
    },
  )
})

test('a cancellation decision sends the comment only when there is one', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { id: 'cr-1', status: 'APPROVED' } }),
    async (calls) => {
      await approveCancellationRequest('cr-1', { comment: 'The employee moved the trip' })
      await rejectCancellationRequest('cr-1')

      assert.equal(pathOf(calls[0]), '/leave/cancellation-requests/cr-1/approve')
      assert.deepEqual(bodyOf(calls[0]), { comment: 'The employee moved the trip' })
      assert.equal(pathOf(calls[1]), '/leave/cancellation-requests/cr-1/reject')
      assert.deepEqual(bodyOf(calls[1]), {}, 'an absent comment is omitted rather than sent as null')
    },
  )
})
