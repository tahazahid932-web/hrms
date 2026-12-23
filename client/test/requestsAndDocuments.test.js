import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchDocuments, fetchRequest, fetchRequests } from '../src/api/ess.js'
import { withdrawRequest } from '../src/api/leave.js'
import { ESS_ROUTES, requestDetailPath } from '../src/ess/paths.js'
import {
  REQUEST_STATUS_OPTIONS,
  REQUEST_TYPE,
  describeDocuments,
  describeLeaveDays,
  describePagination,
  describeRequest,
  describeRequestDetail,
  describeRequests,
  formatLeaveLength,
  formatLeaveRange,
  requestStatusLabel,
} from '../src/ess/requestsViewModel.js'

/**
 * The My Requests and My Documents screens, tested as data.
 *
 * As with the rest of the client, there is no DOM here: these are the API calls a screen makes and
 * the models it renders. The payloads below are shaped like the server's answers to
 * `GET /ess/requests` and `GET /ess/documents`.
 */

const LEAVE = Object.freeze({
  type: 'leave',
  status: 'PENDING_APPROVAL',
  requestId: '01a0a1e0-0000-7000-8000-000000000001',
  reference: 'LV-2026-000101',
  submittedAt: '2026-12-18T09:00:00.000Z',
  decidedAt: null,
  canWithdraw: true,
  leaveType: { code: 'ANNUAL', name: 'Annual leave' },
  startDate: '2026-12-28',
  endDate: '2026-12-30',
  totalDays: 3,
  entitlementUnit: 'DAYS',
  approval: {
    status: 'PENDING',
    currentStep: { sequence: 1, name: 'Department head review' },
    stepsDone: 0,
    stepsTotal: 2,
  },
})

const CORRECTION = Object.freeze({
  type: 'correction',
  status: 'PENDING',
  requestId: '01a0a1e0-0000-7000-8000-000000000002',
  reference: 'AC-2026-000044',
  submittedAt: '2026-12-17T10:00:00.000Z',
  decidedAt: null,
  canWithdraw: true,
  workDate: '2026-12-16',
  requestedStatus: 'PRESENT',
  requestedClockIn: '2026-12-16T09:05:00.000Z',
  requestedClockOut: null,
  approval: null,
})

const PAGE = Object.freeze({
  page: 1,
  pageSize: 20,
  total: 2,
  totalPages: 1,
  hasNextPage: false,
  hasPreviousPage: false,
})

/** A `fetch` that records the call and answers with one JSON envelope. */
function stubFetch(payload = { success: true, data: {} }) {
  const calls = []

  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options })
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(payload),
    }
  }

  return calls
}

test('GET /ess/requests carries the filters and unwraps the envelope', async () => {
  const calls = stubFetch({ success: true, data: { requests: [], pagination: PAGE } })

  const data = await fetchRequests({ type: 'leave', status: 'APPROVED', page: 2 })

  assert.equal(calls.length, 1)
  assert.equal(
    calls[0].url,
    '/api/v1/ess/requests?type=leave&status=APPROVED&page=2',
  )
  assert.equal(calls[0].options.credentials, 'include')
  assert.deepEqual(data.pagination, PAGE)
})

test('an empty filter is not sent, so the server applies its own default', async () => {
  const calls = stubFetch({ success: true, data: { requests: [], pagination: PAGE } })

  await fetchRequests({ type: '', status: '', from: '', to: '' })

  assert.equal(calls[0].url, '/api/v1/ess/requests')
})

test('a request detail is addressed by the key the list returned', async () => {
  const calls = stubFetch({ success: true, data: LEAVE })

  await fetchRequest({ type: 'leave', id: LEAVE.requestId })

  assert.equal(calls[0].url, `/api/v1/ess/requests/leave/${LEAVE.requestId}`)
})

test('GET /ess/documents takes no employee identifier', async () => {
  const calls = stubFetch({ success: true, data: { documents: [], pagination: PAGE } })

  await fetchDocuments({ status: 'VERIFIED' })

  assert.equal(calls[0].url, '/api/v1/ess/documents?status=VERIFIED')
})

test('a leave withdrawal calls the leave module route, not an ESS one', async () => {
  const calls = stubFetch({ success: true, data: { applicationNumber: 'LV-2026-000101' } })

  await withdrawRequest(LEAVE.requestId)

  assert.equal(calls[0].url, `/api/v1/leave/me/requests/${LEAVE.requestId}/withdraw`)
  assert.equal(calls[0].options.method, 'POST')
  assert.equal(JSON.parse(calls[0].options.body).reason, null)
})

test('the merged list keeps each request’s own status vocabulary', () => {
  const list = describeRequests({ requests: [LEAVE, CORRECTION], pagination: PAGE })

  assert.equal(list.rows.length, 2)
  assert.equal(list.rows[0].typeLabel, 'Leave')
  assert.equal(list.rows[0].statusLabel, 'Pending approval')
  assert.equal(list.rows[1].typeLabel, 'Attendance correction')
  assert.equal(list.rows[1].statusLabel, 'Pending')
  assert.equal(list.isEmpty, false)
})

test('a leave row reads as a date range and a length, a correction row as a working day', () => {
  const leave = describeRequest(LEAVE)
  const correction = describeRequest(CORRECTION)

  assert.equal(leave.title, 'Annual leave')
  assert.deepEqual(leave.lines, ['28 Dec 2026 – 30 Dec 2026 · 3 days', 'Annual leave'])
  assert.equal(leave.reference, 'LV-2026-000101')
  assert.equal(leave.approval.stepName, 'Department head review')
  assert.equal(leave.approval.progress, '0 of 2 steps decided')

  assert.equal(correction.dateLabel, '16 Dec 2026')
  assert.equal(correction.weekdayLabel, 'Wed')
  assert.deepEqual(correction.lines, ['Present · in 09:05'])
  assert.equal(correction.approval, null)
})

test('nothing is invented: a request without a reference or dates renders no line', () => {
  const row = describeRequest({ type: 'correction', status: 'APPROVED', requestId: 'x' })

  assert.equal(row.reference, null)
  assert.equal(row.dateLabel, null)
  assert.deepEqual(row.lines, [])
  assert.equal(row.submittedOn, null)
  assert.equal(row.statusLabel, 'Approved')
})

test('an unknown status code is shown as it arrived rather than folded into a known one', () => {
  assert.equal(requestStatusLabel(REQUEST_TYPE.LEAVE, 'ON_HOLD_BY_HR'), 'ON_HOLD_BY_HR')
  assert.equal(requestStatusLabel(REQUEST_TYPE.CORRECTION, 'WITHDRAWN'), 'WITHDRAWN')
})

test('the status filter offers both vocabularies, because the list carries both', () => {
  const values = REQUEST_STATUS_OPTIONS.map((option) => option.value)

  assert.equal(values.includes('PENDING'), true)
  assert.equal(values.includes('PENDING_APPROVAL'), true)
  assert.equal(values.includes('WITHDRAWN'), true)
  assert.equal(values.includes('CANCELLED'), true)
  assert.equal(new Set(values).size, values.length)

  assert.equal(
    REQUEST_STATUS_OPTIONS.find((option) => option.value === 'PENDING').label,
    'Pending',
  )
  assert.equal(
    REQUEST_STATUS_OPTIONS.find((option) => option.value === 'PENDING_APPROVAL').label,
    'Pending approval',
  )
})

test('a leave length and range are formatted from the values the server sent', () => {
  assert.equal(formatLeaveLength(1, 'DAYS'), '1 day')
  assert.equal(formatLeaveLength(2.5, 'DAYS'), '2.5 days')
  assert.equal(formatLeaveLength(4, 'HOURS'), '4 hours')
  assert.equal(formatLeaveLength(null, 'DAYS'), null)
  assert.equal(formatLeaveRange('2026-12-28', '2026-12-28'), '28 Dec 2026')
  assert.equal(formatLeaveRange(null, null), null)
})

test('the detail lists the facts the request carries and its approval steps', () => {
  const detail = describeRequestDetail({
    ...LEAVE,
    reason: 'Family visit',
    decisionComment: null,
    days: [
      { date: '2026-12-28', portion: 'FULL_DAY', days: 1, isWorkingDay: true },
      { date: '2026-12-26', portion: 'FULL_DAY', days: 1, isWorkingDay: false },
    ],
    history: [
      { fromStatus: 'DRAFT', toStatus: 'PENDING_APPROVAL', note: null, occurredAt: '2026-12-18T09:00:00.000Z' },
    ],
    approval: {
      status: 'PENDING',
      currentStep: { sequence: 1, name: 'Department head review' },
      stepsDone: 0,
      stepsTotal: 2,
      steps: [
        { sequence: 1, name: 'Department head review', state: 'current', approvals: 0, required: 1 },
        { sequence: 2, name: 'HR confirmation', state: 'not-reached', approvals: 0, required: 2 },
      ],
    },
  })

  const labels = detail.rows.map((row) => row.label)
  assert.deepEqual(labels, ['Reference', 'Leave type', 'Dates', 'Length', 'Reason', 'Submitted'])
  assert.deepEqual(
    detail.rows.find((row) => row.label === 'Dates').value,
    '28 Dec 2026 – 30 Dec 2026',
  )

  assert.equal(detail.approvalSteps.length, 2)
  assert.equal(detail.approvalSteps[0].label, 'Waiting here')
  assert.equal(detail.approvalSteps[1].label, 'Not reached')
  assert.equal(detail.approvalSteps[1].signatures, '0 of 2 signatures')

  assert.equal(detail.history.length, 1)
  assert.equal(detail.history[0].label, 'Pending approval')

  assert.equal(detail.days.length, 2)
  assert.equal(detail.days[1].isWorkingDay, false)
})

test('a correction detail reports what was asked for, and claims no workflow', () => {
  const detail = describeRequestDetail({
    ...CORRECTION,
    reason: 'Forgot to check out',
    reviewComment: 'Applied to the record.',
    appliedAt: '2026-12-18T08:30:00.000Z',
  })

  const labels = detail.rows.map((row) => row.label)
  assert.deepEqual(labels, [
    'Working day',
    'Weekday',
    'Requested status',
    'Requested check-in',
    'Reason',
    'Submitted',
    'Decision comment',
    'Applied to the record',
  ])
  assert.deepEqual(detail.approvalSteps, [])
  assert.deepEqual(detail.days, [])
  assert.deepEqual(detail.history, [])
})

test('a leave day list reports the portions the server recorded', () => {
  const days = describeLeaveDays([
    { date: '2026-12-28', portion: 'HALF_DAY', days: 0.5, isWorkingDay: true },
    { date: null, portion: 'FULL_DAY', days: 1, isWorkingDay: true },
  ])

  assert.equal(days.length, 1)
  assert.equal(days[0].portion, 'Half day')
  assert.equal(days[0].amount, '0.5 days')
})

test('the document centre lists documents with their file name and state', () => {
  const list = describeDocuments({
    documents: [
      {
        status: 'VERIFIED',
        reference: 'P1234567',
        issueDate: '2021-04-02',
        expiryDate: '2031-04-01',
        verifiedAt: '2026-11-03T10:15:00.000Z',
        rejectionReason: null,
        documentType: { code: 'PASSPORT', name: 'Passport', isMandatory: true },
        file: { name: 'passport-scan.pdf', mimeType: 'application/pdf', sizeBytes: 240118 },
      },
      {
        status: 'REJECTED',
        reference: null,
        issueDate: null,
        expiryDate: null,
        verifiedAt: null,
        rejectionReason: 'The scan is unreadable',
        documentType: null,
        file: null,
      },
    ],
    pagination: PAGE,
  })

  assert.equal(list.rows[0].title, 'Passport')
  assert.equal(list.rows[0].statusLabel, 'Verified')
  assert.equal(list.rows[0].fileLabel, 'passport-scan.pdf · 234 KB')
  assert.equal(list.rows[0].isMandatory, true)

  assert.equal(list.rows[1].title, 'Document type not recorded')
  assert.equal(list.rows[1].fileLabel, null)
  assert.equal(list.rows[1].rejectionReason, 'The scan is unreadable')
})

test('an empty page is reported as empty, not as a placeholder row', () => {
  assert.equal(describeDocuments({ documents: [], pagination: PAGE }).isEmpty, true)
  assert.equal(describeRequests({ requests: [], pagination: PAGE }).isEmpty, true)
  assert.equal(describeRequests(null).isEmpty, true)
})

test('pagination is described from the server’s own counts', () => {
  const first = describePagination({ page: 1, pageSize: 20, total: 45, totalPages: 3, hasNextPage: true, hasPreviousPage: false })

  assert.equal(first.label, 'Page 1 of 3')
  assert.equal(first.hasNextPage, true)
  assert.equal(first.hasPreviousPage, false)

  assert.equal(describePagination({ page: 1, pageSize: 20, total: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false }).label, 'Page 1 of 1')
  assert.equal(describePagination(null).label, null)
})

test('the detail path is built from the key the row carries, and never from an employee id', () => {
  const path = requestDetailPath(LEAVE)

  assert.equal(path, `${ESS_ROUTES.REQUESTS}/leave/${LEAVE.requestId}`)
  assert.equal(requestDetailPath({ type: 'leave' }), null)
  assert.equal(requestDetailPath(null), null)
  assert.equal(ESS_ROUTES.REQUESTS, '/employee/requests')
  assert.equal(ESS_ROUTES.DOCUMENTS, '/employee/documents')
})
