import { itemOf, membersOf, request } from './client.js'
import { buildListQuery, pickFilters, requireValue } from '../lib/query.js'

/**
 * Leave administration: configuration, the approval queue, requests, balances, accrual runs and
 * reports.
 *
 * The withdrawal an employee makes for their own request lives in `api/leave.js`; nothing here is
 * ownership-based, so every function names the record it acts on.
 *
 * Four contracts a screen must not smooth over:
 *
 * - **The approval queue is cursor-based.** `nextCursor` is opaque — it is passed back untouched,
 *   never parsed, never built. It reports three different counts: `total` (rows on this page after
 *   filtering), `pendingTotal` (the whole queue in the caller's scope) and `candidates`. They must
 *   not be conflated, and `anomalies.missingSubmittedAt` means the order of some rows cannot be
 *   trusted: that is a notice, not a sort key.
 * - **A list request is not an approval decision.** Decisions are their own routes with their own
 *   permission, so a body cannot turn a read into a write.
 * - **Balances carry a cache verdict.** Every row has `availableDays`, `cachedAvailableDays`,
 *   `cachePresent` and `cacheConsistent`. When `cacheConsistent` is false the two numbers disagree
 *   and a screen shows the discrepancy; it never silently picks one.
 * - **Amounts are days, never money.** Payroll inputs are a leave report (`QUANTITY_ONLY`); there is
 *   no payroll run behind them.
 */

/** The columns `GET /leave/requests` may sort by. */
export const LEAVE_SORT_FIELDS = Object.freeze(['startDate', 'submittedAt', 'status', 'createdAt'])

const LEAVE_REQUEST_FILTERS = ['status', 'leaveTypeId', 'employeeId', 'departmentId', 'branchId']

// ------------------------------------------------------------------ configuration

/**
 * `GET /leave/types?activeOnly=true` — the leave types. Not paginated.
 *
 * `activeOnly` is read as the literal string `'true'` by the server, so the flag is sent as a
 * boolean and serialised as `true`; `false` is omitted rather than sent, because the server treats
 * anything other than `'true'` as "all".
 */
export async function fetchLeaveTypes({ activeOnly, signal } = {}) {
  const query = buildListQuery({ filters: { activeOnly: activeOnly === true ? true : undefined } })
  const body = await request(`/leave/types${query}`, { signal })

  return Array.isArray(body?.data) ? body.data : []
}

/** `POST /leave/types` — `leave_type.update`. */
export async function createLeaveType(body) {
  return itemOf(await request('/leave/types', { method: 'POST', body }))
}

/** `PATCH /leave/types/:id` — a subset of the create fields. */
export async function updateLeaveType(id, body) {
  return itemOf(await request(`/leave/types/${encodeURIComponent(id)}`, { method: 'PATCH', body }))
}

/** `GET /leave/policies?leaveTypeId` — the policy rows. Not paginated. */
export async function fetchLeavePolicies({ leaveTypeId, signal } = {}) {
  const query = buildListQuery({ filters: { leaveTypeId } })
  const body = await request(`/leave/policies${query}`, { signal })

  return Array.isArray(body?.data) ? body.data : []
}

/**
 * `POST /leave/policies` — the 30-field policy body, validated on the server.
 *
 * A body carrying `legalVerificationStatus: 'VERIFIED'` is refused there with a `400` naming the
 * field: verification is a separate, evidence-backed call, so a client cannot assert it.
 */
export async function createLeavePolicy(body) {
  return itemOf(await request('/leave/policies', { method: 'POST', body }))
}

/**
 * `POST /leave/policies/:id/verify` — `{ reference, note?, statutoryMinimumDays? }`.
 *
 * Needs both `leave_type.update` and `leave_balance.update`; the service re-checks the pair.
 */
export async function verifyLeavePolicy(id, { reference, note, statutoryMinimumDays } = {}) {
  return itemOf(
    await request(`/leave/policies/${encodeURIComponent(id)}/verify`, {
      method: 'POST',
      body: { reference: requireValue(reference, 'reference'), note: note ?? null, statutoryMinimumDays: statutoryMinimumDays ?? null },
    }),
  )
}

/**
 * `POST /leave/policies/:id/statutory-assessment` — `{ status, note }`.
 *
 * `status` is `UNDER_REVIEW` or `NOT_APPLICABLE` only: `VERIFIED` is the outcome of the verification
 * call above, and the note is 10–300 characters.
 */
export async function assessLeavePolicy(id, { status, note } = {}) {
  return itemOf(
    await request(`/leave/policies/${encodeURIComponent(id)}/statutory-assessment`, {
      method: 'POST',
      body: { status: requireValue(status, 'status'), note: requireValue(note, 'note') },
    }),
  )
}

/**
 * `POST /leave/overrides` — `leave_balance.update`.
 *
 * A per-employee **policy** override: `{ employeeId, leavePolicyId, effectiveFrom, effectiveTo?,
 * overrideReason? }`. It is not a day adjustment — that is `adjustLeaveBalance`, against a leave
 * type for a year.
 */
export async function createLeaveOverride(body) {
  return itemOf(await request('/leave/overrides', { method: 'POST', body }))
}

/** `POST /leave/config/seed` — idempotent baseline configuration. */
export async function seedLeaveConfiguration() {
  return itemOf(await request('/leave/config/seed', { method: 'POST', body: {} }))
}

// ---------------------------------------------------------- queue and requests

/**
 * `GET /leave/queue?limit&cursor` — one page of the approval queue, cursor-based.
 *
 * @param {{ limit?: number, cursor?: string }} [options] `limit` at most 500; the service may clamp
 *   it and reports the effective value back
 * @returns {Promise<{ applications: object[], total: number, truncated: boolean, hasMore: boolean,
 *   limit: number, candidates: number, pendingTotal: number, nextCursor: string|null,
 *   anomalies: object }>}
 */
export async function fetchApprovalQueue({ limit, cursor } = {}) {
  const query = buildListQuery({ filters: { limit, cursor } })
  return membersOf(await request(`/leave/queue${query}`))
}

/** `GET /leave/requests?status&leaveTypeId&employeeId&departmentId&branchId&from&to&sort&order&page&pageSize` */
export async function fetchLeaveRequests({ filters, from, to, sort, order, page, pageSize, signal } = {}) {
  const query = buildListQuery({
    filters: { ...pickFilters(filters, LEAVE_REQUEST_FILTERS), from, to },
    page,
    pageSize,
    sort,
    order,
    sortable: LEAVE_SORT_FIELDS,
  })

  const body = await request(`/leave/requests${query}`, { signal })

  // This endpoint names its rows `applications`, beside `total` and `pagination`, not `data`. A reader
  // that looked for `data` would find nothing and report an empty scope.
  return {
    data: Array.isArray(body?.applications) ? body.applications : [],
    pagination: body?.pagination ?? null,
  }
}

/** `GET /leave/requests/:id` — the application with its `days` and `history`. */
export async function fetchLeaveRequest(id) {
  return itemOf(await request(`/leave/requests/${encodeURIComponent(id)}`))
}

/** `POST /leave/requests/:id/approve` — `{ comment? }`, at most 500 characters. */
export async function approveLeaveRequest(id, { comment } = {}) {
  return itemOf(
    await request(`/leave/requests/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: { comment: comment ?? null },
    }),
  )
}

/** `POST /leave/requests/:id/reject` — `{ comment? }`. */
export async function rejectLeaveRequest(id, { comment } = {}) {
  return itemOf(
    await request(`/leave/requests/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: { comment: comment ?? null },
    }),
  )
}

/** `POST /leave/requests/:id/request-changes` — `{ comment? }`; the request goes back to the employee. */
export async function requestLeaveChanges(id, { comment } = {}) {
  return itemOf(
    await request(`/leave/requests/${encodeURIComponent(id)}/request-changes`, {
      method: 'POST',
      body: { comment: comment ?? null },
    }),
  )
}

/** `POST /leave/requests/:id/cancel` — administrative cancellation, `leave.update`. */
export async function cancelLeaveRequest(id, { comment } = {}) {
  return itemOf(
    await request(`/leave/requests/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: { comment: comment ?? null },
    }),
  )
}

/** `GET /leave/requests/:id/attendance-projection` — what approving would write into attendance. */
export async function fetchAttendanceProjection(id) {
  return itemOf(await request(`/leave/requests/${encodeURIComponent(id)}/attendance-projection`))
}

/** `POST /leave/requests/:id/attendance-sync` — `leave_accrual.execute`. */
export async function syncAttendanceProjection(id) {
  return itemOf(
    await request(`/leave/requests/${encodeURIComponent(id)}/attendance-sync`, { method: 'POST', body: {} }),
  )
}

/**
 * `GET /leave/cancellation-requests?status&page&pageSize` — the HR review queue.
 *
 * The employees ask for this through `/ess/leave/cancellations`; this is the other side of that
 * workflow. It proves `leave.update`, which is the grant the direct administrative cancellation needs,
 * so a reviewer can always carry out the decision they are making.
 *
 * @returns {Promise<{ requests: object[], pagination: object }>} the array key is `requests`
 */
export async function fetchCancellationRequests({ status, page, pageSize, signal } = {}) {
  const query = buildListQuery({ filters: { status }, page, pageSize })
  return itemOf(await request(`/leave/cancellation-requests${query}`, { signal }))
}

/**
 * `POST /leave/cancellation-requests/:id/approve` — cancels the approved leave behind the request.
 *
 * A `409` means it moved on: another reviewer decided it, or the employee withdrew. The screen says
 * so and reloads rather than reporting a success it did not have.
 */
export async function approveCancellationRequest(id, { comment } = {}) {
  return itemOf(
    await request(`/leave/cancellation-requests/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: comment === undefined || comment === null ? {} : { comment },
    }),
  )
}

/** `POST /leave/cancellation-requests/:id/reject` — the leave stands; the request is refused. */
export async function rejectCancellationRequest(id, { comment } = {}) {
  return itemOf(
    await request(`/leave/cancellation-requests/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: comment === undefined || comment === null ? {} : { comment },
    }),
  )
}

// ------------------------------------------------------------------- balances

/**
 * `GET /leave/balances/:employeeId?periodYear&page&pageSize` — one employee's balance statement.
 *
 * @returns {Promise<object>} `{ employeeId, periodYear, generatedAt, scope: 'AUTHORIZED', balances }`
 */
export async function fetchEmployeeBalances(employeeId, { periodYear, page, pageSize } = {}) {
  const query = buildListQuery({ filters: { periodYear }, page, pageSize })
  return itemOf(
    await request(`/leave/balances/${encodeURIComponent(requireValue(employeeId, 'employeeId'))}${query}`),
  )
}

/**
 * `POST /leave/balances/adjust` — `{ employeeId, leaveTypeId, periodYear, days, reason, operationKey }`.
 *
 * `days` is signed (positive grants, negative removes, zero refused) and `operationKey` is required:
 * it is the idempotency key the ledger derives from, so a retried request replays instead of
 * granting twice. A screen must keep one key per intended adjustment, not per click.
 */
export async function adjustLeaveBalance(body) {
  return itemOf(await request('/leave/balances/adjust', { method: 'POST', body }))
}

/** `POST /leave/balances/opening` — `{ employeeId, leaveTypeId, periodYear, days, note?, operationKey? }`. */
export async function openLeaveBalance(body) {
  return itemOf(await request('/leave/balances/opening', { method: 'POST', body }))
}

// -------------------------------------------------------------------- accrual

/**
 * `POST /leave/accruals/run` — `{ periodYear, periodMonth?, leaveTypeId?, employeeId?, dryRun? }`.
 *
 * A run always credits the *previous* month: `periodYear`/`periodMonth` name the month the run is
 * executed in, not the month credited, and a month that has not ended is refused.
 */
export async function runLeaveAccrual(body) {
  return itemOf(await request('/leave/accruals/run', { method: 'POST', body }))
}

/** `POST /leave/accruals/carry-forward` — `{ fromYear?, dryRun? }`. */
export async function carryForwardLeave(body = {}) {
  return itemOf(await request('/leave/accruals/carry-forward', { method: 'POST', body }))
}

/** `POST /leave/accruals/expiry` — `{ dryRun? }`; expires lapsed carry-forward. */
export async function expireLeaveCarryForward(body = {}) {
  return itemOf(await request('/leave/accruals/expiry', { method: 'POST', body }))
}

/** `POST /leave/accruals/rebuild` — `{ employeeId?, leaveTypeId?, periodYear?, dryRun? }`. */
export async function rebuildLeaveAccrual(body = {}) {
  return itemOf(await request('/leave/accruals/rebuild', { method: 'POST', body }))
}

/** `GET /leave/accruals/reconcile?employeeId&leaveTypeId&periodYear&page&pageSize` — ledger vs cache. */
export async function reconcileLeaveAccrual({ employeeId, leaveTypeId, periodYear, page, pageSize } = {}) {
  const query = buildListQuery({ filters: { employeeId, leaveTypeId, periodYear }, page, pageSize })
  return itemOf(await request(`/leave/accruals/reconcile${query}`))
}

// -------------------------------------------------------------------- reports

/**
 * `GET /leave/reports/calendar?from&to` — approved leave in the caller's scope.
 *
 * The four reports spread their members beside `success` rather than nesting one object under
 * `data`, so they are read with `membersOf`.
 */
export async function fetchLeaveCalendar({ from, to } = {}) {
  const query = buildListQuery({ filters: { from, to } })
  return membersOf(await request(`/leave/reports/calendar${query}`))
}

/** `GET /leave/reports/summary?from&to` — absence summary for the same window. */
export async function fetchLeaveSummaryReport({ from, to } = {}) {
  const query = buildListQuery({ filters: { from, to } })
  return membersOf(await request(`/leave/reports/summary${query}`))
}

/** `GET /leave/reports/payroll-inputs?from&to&employeeId` — days, never money. */
export async function fetchPayrollInputs({ from, to, employeeId } = {}) {
  const query = buildListQuery({ filters: { from, to, employeeId } })
  return membersOf(await request(`/leave/reports/payroll-inputs${query}`))
}

/** `GET /leave/reports/liability?periodYear` — accrued liability in days. */
export async function fetchLeaveLiability({ periodYear } = {}) {
  const query = buildListQuery({ filters: { periodYear } })
  return membersOf(await request(`/leave/reports/liability${query}`))
}

export const leaveAdminApi = {
  approveCancellationRequest,
  LEAVE_SORT_FIELDS,
  fetchLeaveTypes,
  createLeaveType,
  updateLeaveType,
  fetchLeavePolicies,
  createLeavePolicy,
  verifyLeavePolicy,
  assessLeavePolicy,
  createLeaveOverride,
  seedLeaveConfiguration,
  fetchApprovalQueue,
  fetchCancellationRequests,
  fetchLeaveRequests,
  fetchLeaveRequest,
  approveLeaveRequest,
  rejectCancellationRequest,
  rejectLeaveRequest,
  requestLeaveChanges,
  cancelLeaveRequest,
  fetchAttendanceProjection,
  syncAttendanceProjection,
  fetchEmployeeBalances,
  adjustLeaveBalance,
  openLeaveBalance,
  runLeaveAccrual,
  carryForwardLeave,
  expireLeaveCarryForward,
  rebuildLeaveAccrual,
  reconcileLeaveAccrual,
  fetchLeaveCalendar,
  fetchLeaveSummaryReport,
  fetchPayrollInputs,
  fetchLeaveLiability,
}

export default leaveAdminApi
