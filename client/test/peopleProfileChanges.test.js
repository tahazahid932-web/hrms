import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PROFILE_CHANGE_FIELDS,
  PROFILE_CHANGE_FIELD_KEYS as SERVER_FIELD_KEYS,
} from '../../server/src/validation/profileChange.validation.js'
import {
  PROFILE_CHANGE_FIELD_KEYS,
  PROFILE_CHANGE_FIELD_LABELS,
  PROFILE_CHANGE_STATUS_LABELS,
} from '../src/modules/people/constants.js'
import {
  PROFILE_CHANGE_FIELD_OPTIONS,
  PROFILE_CHANGE_STATUS_OPTIONS,
  describeProfileChangeRow,
  describeProfileChangeRows,
  displayValue,
  fieldLabelOf,
  statusLabelOf,
  statusToneOf,
} from '../src/modules/people/viewModel.js'
import {
  approveProfileChangeRequest,
  fetchProfileChangeRequests,
  rejectProfileChangeRequest,
} from '../src/api/people.js'
import { bodyOf, jsonResponse, pathOf, withStubbedFetch } from './support/fetchStub.js'

/**
 * The profile change review queue.
 *
 * Three things are worth a test and nothing else is: the client's copy of the field allowlist must
 * be the server's list, the payload a decision sends must be one the server's validator accepts, and
 * a row must say "not on record" rather than render a blank.
 */

// ------------------------------------------------------------------- catalogue

test('the client field allowlist is the server allowlist, in the same order', () => {
  assert.deepEqual([...PROFILE_CHANGE_FIELD_KEYS], [...SERVER_FIELD_KEYS])
})

test('every field label is the one the server prints', () => {
  for (const key of SERVER_FIELD_KEYS) {
    assert.equal(PROFILE_CHANGE_FIELD_LABELS[key], PROFILE_CHANGE_FIELDS[key].label, `${key} label`)
  }

  assert.equal(Object.keys(PROFILE_CHANGE_FIELD_LABELS).length, SERVER_FIELD_KEYS.length)
})

test('the field filter offers every allowed key and no blank entry of its own', () => {
  // `FilterBar` renders the "every detail" entry from the filter's `placeholder`. A blank option in
  // this list would give the select two of them.
  assert.deepEqual(
    PROFILE_CHANGE_FIELD_OPTIONS.map((option) => option.value),
    [...SERVER_FIELD_KEYS],
  )
  assert.equal(
    PROFILE_CHANGE_FIELD_OPTIONS.some((option) => option.value === ''),
    false,
  )
})

test('the status filter offers only the three states the endpoint accepts', () => {
  // `parseProfileChangeListQuery` takes `PENDING`, `APPROVED` and `REJECTED`; `CANCELLED` exists in
  // the employee's own list but never reaches this queue, so offering it would be a filter that
  // always answers with an empty table.
  assert.deepEqual(
    PROFILE_CHANGE_STATUS_OPTIONS.map((option) => option.value),
    ['PENDING', 'APPROVED', 'REJECTED'],
  )
  assert.equal(
    PROFILE_CHANGE_STATUS_OPTIONS.some((option) => option.value === ''),
    false,
  )
})

// ------------------------------------------------------------------------- api

const PAGE = {
  success: true,
  data: {
    requests: [
      {
        id: 'req-1',
        fieldKey: 'PERSONAL_PHONE',
        fieldLabel: 'Personal phone number',
        currentValue: '+44 20 7000 0000',
        proposedValue: '+44 7700 900123',
        reason: 'New mobile',
        status: 'PENDING',
        submittedAt: '2026-12-01T09:00:00.000Z',
        decidedAt: null,
        decisionComment: null,
        appliedAt: null,
        employee: { employeeNumber: 'EMP-0007', name: 'Ada Lovelace' },
      },
    ],
    pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: false },
  },
}

test('the queue is read from /profile-change-requests with its two filters', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, PAGE),
    async (calls) => {
      const page = await fetchProfileChangeRequests({
        status: 'PENDING',
        fieldKey: 'PERSONAL_PHONE',
        page: 2,
        pageSize: 50,
      })

      assert.equal(
        pathOf(calls[0]),
        '/profile-change-requests?status=PENDING&fieldKey=PERSONAL_PHONE&page=2&pageSize=50',
      )
      assert.equal(calls[0].options.method, 'GET', 'a read stays a read')
      assert.deepEqual(page.requests, PAGE.data.requests, 'the array key is `requests`, not `data`')
      assert.equal(page.pagination.total, 1)
      assert.equal(Object.hasOwn(page, 'success'), false, 'the envelope is unwrapped')
    },
  )
})

test('an unset filter is omitted rather than sent empty, and no sort is ever sent', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, PAGE),
    async (calls) => {
      await fetchProfileChangeRequests({ status: '', fieldKey: null, page: 1 })

      assert.equal(pathOf(calls[0]), '/profile-change-requests?page=1')
    },
  )
})

test('an approval sends only the comment, and only when there is one', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { id: 'req-1', status: 'APPROVED' } }),
    async (calls) => {
      await approveProfileChangeRequest('req-1')
      await approveProfileChangeRequest('req-1', { comment: 'Checked with the employee' })

      assert.equal(pathOf(calls[0]), '/profile-change-requests/req-1/approve')
      assert.equal(calls[0].options.method, 'POST')
      assert.deepEqual(bodyOf(calls[0]), {}, 'an empty comment is omitted, not sent as ""')
      assert.deepEqual(bodyOf(calls[1]), { comment: 'Checked with the employee' })
    },
  )
})

test('a rejection is its own route, so a read cannot become a write', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { id: 'req-1', status: 'REJECTED' } }),
    async (calls) => {
      await rejectProfileChangeRequest('req-1', { comment: 'Phone number unchanged' })

      assert.equal(pathOf(calls[0]), '/profile-change-requests/req-1/reject')
      assert.equal(calls[0].options.method, 'POST')
      assert.deepEqual(bodyOf(calls[0]), { comment: 'Phone number unchanged' })
    },
  )
})

test('an identifier is escaped into the path rather than concatenated raw', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: {} }),
    async (calls) => {
      await approveProfileChangeRequest('a/b')

      assert.equal(pathOf(calls[0]), '/profile-change-requests/a%2Fb/approve')
    },
  )
})

// --------------------------------------------------------------------- view model

test('a value that is absent reads as "not on record", and a cleared one as "empty"', () => {
  assert.equal(displayValue(null), 'Not on record')
  assert.equal(displayValue(undefined), 'Not on record')
  assert.equal(displayValue('   '), 'Empty', 'clearing an optional line is a real request')
  assert.equal(displayValue('+44 7700 900123'), '+44 7700 900123')
})

test('a row carries the server’s words and no employee identifier', () => {
  const row = describeProfileChangeRow(PAGE.data.requests[0])

  assert.equal(row.key, 'req-1')
  assert.equal(row.employeeName, 'Ada Lovelace')
  assert.equal(row.employeeNumber, 'EMP-0007')
  assert.equal(row.fieldKey, 'PERSONAL_PHONE')
  assert.equal(row.fieldLabel, 'Personal phone number')
  assert.equal(row.currentValue, '+44 20 7000 0000')
  assert.equal(row.proposedValue, '+44 7700 900123')
  assert.equal(row.statusLabel, 'Pending')
  assert.equal(row.isOpen, true)
  assert.equal(row.decided, null, 'no decision moment is invented')
  assert.equal(Object.hasOwn(row, 'employeeId'), false, 'the endpoint sends no employee id')
})

test('a decided row is closed and carries its decision', () => {
  const row = describeProfileChangeRow({
    ...PAGE.data.requests[0],
    status: 'REJECTED',
    decidedAt: '2026-12-02T11:30:00.000Z',
    decisionComment: 'Please call HR first',
  })

  assert.equal(row.statusLabel, 'Rejected')
  assert.equal(row.isOpen, false)
  assert.equal(row.decisionComment, 'Please call HR first')
  assert.notEqual(row.decided, null)
})

test('a field the client has not been taught is printed with the server’s label', () => {
  const row = describeProfileChangeRow({
    ...PAGE.data.requests[0],
    fieldKey: 'PERSONAL_FAX',
    fieldLabel: 'Personal fax number',
  })

  assert.equal(row.fieldLabel, 'Personal fax number')
  assert.equal(fieldLabelOf('PERSONAL_FAX'), null)
})

test('an unknown status is not given a label it cannot have', () => {
  const row = describeProfileChangeRow({ ...PAGE.data.requests[0], status: 'WITHDRAWN' })

  assert.equal(statusLabelOf('WITHDRAWN'), null)
  assert.equal(row.statusLabel, '—')
  assert.equal(row.isOpen, false, 'only PENDING is decidable')
  assert.equal(statusToneOf('WITHDRAWN'), 'neutral')
})

test('every known status has a label and a tone', () => {
  for (const status of Object.keys(PROFILE_CHANGE_STATUS_LABELS)) {
    assert.equal(typeof statusLabelOf(status), 'string')
    assert.equal(typeof statusToneOf(status), 'string')
  }
})

test('a payload that is not a list becomes an empty page, not a crash', () => {
  assert.deepEqual(describeProfileChangeRows(undefined), [])
  assert.deepEqual(describeProfileChangeRows(null), [])
  assert.deepEqual(describeProfileChangeRows([]), [])
})

test('an empty row still renders something a reader can act on', () => {
  const row = describeProfileChangeRow({})

  assert.equal(row.key, '')
  assert.equal(row.employeeName, null)
  assert.equal(row.fieldLabel, 'Unknown field')
  assert.equal(row.currentValue, 'Not on record')
  assert.equal(row.statusLabel, '—')
  assert.equal(row.reason, '—')
})
