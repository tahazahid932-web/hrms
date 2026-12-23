import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CANCELLATION_STATUS_OPTIONS,
  describeCancellationRequest,
  describeCancellationRequests,
  describeDateRange,
  describeEligibleLeave,
  describeEligibleLeaves,
} from '../src/ess/cancellationViewModel.js'
import { ESS_ROUTES } from '../src/ess/paths.js'

/**
 * The leave cancellation screen (ESS-09), tested as data.
 *
 * As with the rest of the client there is no DOM: these are the models the page renders, fed with
 * payloads shaped like the server's answers. The cases that matter are the ones where a thin screen
 * has to stay honest — a leave that cannot be requested, a request with no decision yet, a leave
 * whose type was not sent — because a screen that offers a control the API will refuse is worse
 * than one that offers none.
 */

const LEAVE = Object.freeze({
  id: '3f1c6b2e-0000-4000-8000-000000000001',
  applicationNumber: 'LV-2026-000042',
  startDate: '2026-12-22',
  endDate: '2026-12-24',
  totalDays: 3,
  status: 'APPROVED',
  leaveType: { code: 'ANNUAL', name: 'Annual leave' },
})

const ELIGIBLE = Object.freeze({
  leaves: [
    {
      ...LEAVE,
      canRequestCancellation: true,
      reasonUnavailable: null,
      pendingRequestId: null,
    },
    {
      ...LEAVE,
      id: '3f1c6b2e-0000-4000-8000-000000000002',
      startDate: '2026-12-29',
      endDate: '2026-12-29',
      totalDays: 1,
      canRequestCancellation: false,
      reasonUnavailable: null,
      pendingRequestId: '3f1c6b2e-0000-4000-8000-0000000000aa',
    },
  ],
  limits: { reasonMinLength: 10, reasonMaxLength: 500 },
})

test('the date range reads as one range, or as a single day', () => {
  assert.equal(describeDateRange(LEAVE), '22 Dec 2026 – 24 Dec 2026')
  assert.equal(describeDateRange({ ...LEAVE, endDate: '2026-12-22' }), '22 Dec 2026')
  assert.equal(describeDateRange({ startDate: null, endDate: null }), 'Dates not on record')
})

test('an eligible leave is offered, and a leave with a waiting request is not', () => {
  const model = describeEligibleLeaves(ELIGIBLE)

  assert.equal(model.any, 2)
  assert.equal(model.rows[0].canRequest, true)
  assert.equal(model.rows[0].label, 'Annual leave · 22 Dec 2026 – 24 Dec 2026')
  assert.equal(model.rows[0].days, '3 days')

  assert.equal(model.rows[1].canRequest, false)
  assert.equal(model.rows[1].pendingRequestId, '3f1c6b2e-0000-4000-8000-0000000000aa')
  assert.equal(model.rows[1].unavailableReason, 'A request is already waiting.')
  assert.equal(model.rows[1].days, '1 day')
})

test('a leave the server marks unavailable is explained rather than shown as a choice', () => {
  const row = describeEligibleLeave({
    ...LEAVE,
    status: 'APPROVED',
    canRequestCancellation: false,
    reasonUnavailable: 'This leave has already ended',
  })

  assert.equal(row.canRequest, false)
  assert.equal(row.unavailableReason, 'This leave has already ended')
})

test('a missing leave type or day count does not become a blank', () => {
  const row = describeEligibleLeave({ ...LEAVE, leaveType: null, totalDays: null })

  assert.equal(row.leaveType, 'Leave')
  assert.equal(row.days, null)
  assert.match(row.label, /^Leave · /)
})

test('the limits come from the server, with a sane fallback', () => {
  assert.deepEqual(describeEligibleLeaves(ELIGIBLE).limits, { reasonMinLength: 10, reasonMaxLength: 500 })
  assert.deepEqual(describeEligibleLeaves({ leaves: [] }).limits, { reasonMinLength: 10, reasonMaxLength: 500 })
  assert.equal(describeEligibleLeaves(null).any, 0)
})

test('a pending request can be withdrawn, a decided one cannot', () => {
  const pending = describeCancellationRequest({
    id: 'req-1',
    status: 'PENDING',
    reason: 'The trip is off',
    submittedAt: '2026-12-21T09:00:00.000Z',
    decidedAt: null,
    decisionComment: null,
    withdrawnAt: null,
    leave: LEAVE,
  })

  assert.equal(pending.statusLabel, 'Pending')
  assert.equal(pending.canWithdraw, true)
  assert.equal(pending.isOpen, true)
  assert.equal(pending.applicationNumber, 'LV-2026-000042')
  assert.equal(pending.dates, '22 Dec 2026 – 24 Dec 2026')

  const approved = describeCancellationRequest({
    id: 'req-2',
    status: 'APPROVED',
    reason: 'The trip is off',
    submittedAt: '2026-12-21T09:00:00.000Z',
    decidedAt: '2026-12-21T11:00:00.000Z',
    decisionComment: 'Cancelled within the notice period',
    withdrawnAt: null,
    leave: { ...LEAVE, status: 'CANCELLED' },
  })

  assert.equal(approved.statusLabel, 'Approved')
  assert.equal(approved.canWithdraw, false)
  assert.equal(approved.decisionComment, 'Cancelled within the notice period')
  assert.notEqual(approved.decidedOn, null)
})

test('the reviewer’s identity is never part of the model', () => {
  const row = describeCancellationRequest({
    id: 'req-3',
    status: 'REJECTED',
    reason: 'Plans changed',
    submittedAt: '2026-12-21T09:00:00.000Z',
    decidedAt: '2026-12-21T10:00:00.000Z',
    decisionComment: 'Coverage cannot be arranged',
    withdrawnAt: null,
    decidedByUserId: 'should-not-be-rendered',
    leave: LEAVE,
  })

  assert.equal(JSON.stringify(row).includes('should-not-be-rendered'), false)
})

test('a page of requests carries its pagination label, and an empty page carries none', () => {
  const page = describeCancellationRequests({
    requests: [{ id: 'req-4', status: 'WITHDRAWN', reason: 'Changed my mind', leave: LEAVE }],
    pagination: { page: 1, totalPages: 3, hasNextPage: true, hasPreviousPage: false },
  })

  assert.equal(page.isEmpty, false)
  assert.equal(page.pagination.label, 'Page 1 of 3')
  assert.equal(page.pagination.hasNextPage, true)
  assert.equal(page.rows[0].statusLabel, 'Withdrawn')

  const empty = describeCancellationRequests({ requests: [], pagination: { page: 1, totalPages: 0 } })
  assert.equal(empty.isEmpty, true)
  assert.equal(empty.pagination.label, null)
})

test('the status filter offers the server’s four codes and an unfiltered page', () => {
  assert.deepEqual(
    CANCELLATION_STATUS_OPTIONS.map((option) => option.value),
    ['', 'PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'],
  )
})

test('the screen has a route of its own under employee self-service', () => {
  assert.equal(ESS_ROUTES.LEAVE_CANCELLATIONS, '/employee/leave/cancellations')
})
