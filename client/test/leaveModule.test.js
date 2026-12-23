import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CANCELLATION_STATUS_OPTIONS,
  describeApplicationRow,
  describeCancellationRow,
  describeQueueCounts,
  describeReconciliationRow,
} from '../src/modules/leave/viewModel.js'

/**
 * The leave module's row and count models.
 *
 * Tested as data, like the rest of the client: the payloads below are the shapes the endpoints answer
 * with — an application row, the review queue's cancellation with the leave nested under `leave`, the
 * cursor queue's counts and a reconciliation row.
 *
 * Three cases decide whether the screens are honest. A request nobody has decided has no decision
 * moment, and printing "Decided —" under a pending row makes live data look broken. A cancellation
 * whose leave was not sent still has to render, because hiding it would hide a request waiting on a
 * decision. And the cursor queue reports `pendingTotal` as the queue size and `total` as the page
 * size; read the other way round, a backlog looks like one page.
 */

const PENDING_ROW = Object.freeze({
  id: 'cr-1',
  employeeId: 'e-1',
  status: 'PENDING',
  reason: 'The family visit has been moved to March.',
  submittedAt: '2026-12-23T13:32:35.052Z',
  decidedAt: null,
  decisionComment: null,
  withdrawnAt: null,
  leave: {
    id: 'app-1',
    applicationNumber: 'LV-2026-000001',
    startDate: '2027-02-08',
    endDate: '2027-02-10',
    totalDays: 3,
    status: 'APPROVED',
    leaveType: { code: 'ANNUAL', name: 'Annual leave' },
  },
})

test('a pending request is drawn from the leave it names, and claims no decision', () => {
  const row = describeCancellationRow(PENDING_ROW)

  assert.equal(row.key, 'cr-1')
  assert.equal(row.employeeId, 'e-1')
  assert.equal(row.applicationId, 'app-1')
  assert.equal(row.applicationNumber, 'LV-2026-000001')
  assert.equal(row.leaveTypeName, 'Annual leave')
  assert.equal(row.range, '8 Feb 2027 – 10 Feb 2027')
  assert.equal(row.days, '3 days')
  assert.equal(row.statusLabel, 'Pending')
  assert.equal(row.isOpen, true)
  assert.equal(row.decided, null, 'a request nobody has decided has no decision moment')
  assert.equal(row.withdrawn, null)
  assert.match(row.submitted, /23 Dec 2026/)
})

test('a decided request carries its decision and the reviewer note', () => {
  const row = describeCancellationRow({
    ...PENDING_ROW,
    status: 'REJECTED',
    decidedAt: '2026-12-24T08:15:00.000Z',
    decisionComment: 'The trip is back on.',
  })

  assert.equal(row.isOpen, false)
  assert.equal(row.statusLabel, 'Rejected')
  assert.match(row.decided, /24 Dec 2026/)
  assert.equal(row.decisionComment, 'The trip is back on.')
})

test('a request whose leave was not sent still renders, and says so rather than inventing dates', () => {
  const row = describeCancellationRow({ ...PENDING_ROW, leave: null })

  assert.equal(row.applicationId, null)
  assert.equal(row.applicationNumber, '—')
  assert.equal(row.leaveTypeName, 'Leave')
  assert.equal(row.range, 'Dates not on record')
  assert.equal(row.days, '—')
  assert.equal(row.reason, 'The family visit has been moved to March.')
})

test('the filter options are the four states the server accepts, with an unfiltered first choice', () => {
  assert.deepEqual(
    CANCELLATION_STATUS_OPTIONS.map((option) => option.value),
    ['', 'PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'],
  )
})

test('a draft application carries no decision moment either, so no row prints "Decided —"', () => {
  const row = describeApplicationRow({
    id: 'app-2',
    applicationNumber: 'LV-2026-000003',
    status: 'DRAFT',
    submittedAt: '2027-01-04T09:00:00.000Z',
    decidedAt: null,
    totalDays: 2,
    entitlementUnit: 'WORKING_DAY',
    startDate: '2027-03-01',
    endDate: '2027-03-02',
    leaveType: { code: 'CASUAL', name: 'Casual leave' },
  })

  assert.equal(row.decided, null)
  assert.equal(row.statusLabel, 'Draft')
  assert.equal(row.days, '2 working days')
})

test('the cursor queue reports the queue size, not the page size', () => {
  const counts = describeQueueCounts({
    pendingTotal: 42,
    total: 20,
    candidates: 60,
    hasMore: true,
    nextCursor: '2026-12-23T13:32:35.052123Z:01a2a31a-896d-748e-9841-f81e5a112139',
    truncated: false,
    anomalies: { missingSubmittedAt: 0 },
  })

  assert.match(counts.summary, /^42 waiting in your scope/)
  assert.match(counts.summary, /20 on this page after filtering/)
  assert.match(counts.summary, /60 candidate rows examined/)
  assert.equal(counts.hasMore, true)
  assert.equal(counts.nextCursor, '2026-12-23T13:32:35.052123Z:01a2a31a-896d-748e-9841-f81e5a112139')
})

test('an empty cursor queue says so without inventing a cursor', () => {
  const counts = describeQueueCounts({ pendingTotal: 0, total: 0, candidates: 0, nextCursor: null, hasMore: false })

  assert.equal(counts.summary, '0 waiting in your scope')
  assert.equal(counts.nextCursor, null)
  assert.equal(counts.truncated, false)
  assert.equal(describeQueueCounts(null), null)
})

test('a reconciliation row lists every way a balance can disagree, and none when it agrees', () => {
  assert.equal(
    describeReconciliationRow({ cachePresent: true, cacheConsistent: true, availableDays: 22.75 }).verdict,
    'Consistent',
  )

  const missing = describeReconciliationRow({ cachePresent: false })
  assert.match(missing.verdict, /no cached balance row/)

  const drift = describeReconciliationRow({ cachePresent: true, cacheConsistent: false, cachedAvailableDays: 20, availableDays: 22.75 })
  assert.match(drift.verdict, /20 days against 22\.75 days/)
})
