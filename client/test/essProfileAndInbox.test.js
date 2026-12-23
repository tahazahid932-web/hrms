import assert from 'node:assert/strict'
import test from 'node:test'
import {
  describeNotification,
  describeNotifications,
  describeUnread,
  safeTarget,
  unreadBadge,
} from '../src/ess/notificationViewModel.js'
import {
  describeProfileChangeFields,
  describeProfileChangeRequest,
  describeProfileChangeRequests,
  displayValue,
} from '../src/ess/profileChangeViewModel.js'
import { ESS_ROUTES } from '../src/ess/paths.js'

/**
 * The change-request and notification screens (ESS-06, ESS-08), tested as data.
 *
 * As with the rest of the client there is no DOM: these are the models a screen renders, fed with
 * payloads shaped like the server's answers. The interesting cases are the refusals — a field the
 * server will not accept, a link that leaves the product, a null value — because those are where a
 * thin screen earns its keep.
 */

const OPTIONS = Object.freeze({
  fields: [
    {
      fieldKey: 'PERSONAL_PHONE',
      label: 'Personal phone number',
      currentValue: '+1 555 0100',
      group: 'contact',
      canRequest: true,
      pendingRequestId: null,
    },
    {
      fieldKey: 'PERSONAL_EMAIL',
      label: 'Personal email address',
      currentValue: null,
      group: 'contact',
      // Already waiting on HR: the screen must not offer a second form.
      canRequest: false,
      pendingRequestId: '01a0a1e0-0000-7000-8000-000000000010',
    },
    {
      fieldKey: 'ADDRESS_CITY',
      label: 'City',
      currentValue: 'Springfield',
      group: 'address',
      canRequest: true,
      pendingRequestId: null,
    },
    {
      fieldKey: 'EMERGENCY_CONTACT_PHONE',
      label: 'Emergency contact phone number',
      currentValue: null,
      group: 'emergency',
      canRequest: true,
      pendingRequestId: null,
    },
  ],
})

test('the field catalogue is grouped in a fixed order and keeps the server’s eligibility', () => {
  const catalogue = describeProfileChangeFields(OPTIONS)

  assert.deepEqual(catalogue.groups.map((group) => group.id), ['contact', 'address', 'emergency'])
  assert.deepEqual(catalogue.groups[0].fields.map((field) => field.fieldKey), [
    'PERSONAL_PHONE',
    'PERSONAL_EMAIL',
  ])

  const email = catalogue.groups[0].fields.find((field) => field.fieldKey === 'PERSONAL_EMAIL')
  assert.equal(email.canRequest, false)
  assert.equal(email.isPending, true)
  assert.equal(email.currentValueLabel, 'Not on record')

  // A group the server sent nothing for is dropped rather than drawn empty.
  const contact = describeProfileChangeFields({ fields: [OPTIONS.fields[0]] })
  assert.deepEqual(contact.groups.map((group) => group.id), ['contact'])
})

test('an empty catalogue is reported as empty, not as a broken screen', () => {
  assert.deepEqual(describeProfileChangeFields(null), { groups: [], any: 0 })
  assert.deepEqual(describeProfileChangeFields({ fields: [] }), { groups: [], any: 0 })
})

test('a missing value reads as "Not on record" and a present one is shown unchanged', () => {
  assert.equal(displayValue(null), 'Not on record')
  assert.equal(displayValue('   '), 'Not on record')
  assert.equal(displayValue('Springfield'), 'Springfield')
})

test('a change request shows both values, its status and the reviewer’s note', () => {
  const row = describeProfileChangeRequest({
    id: '01a0a1e0-0000-7000-8000-000000000011',
    fieldKey: 'PERSONAL_PHONE',
    fieldLabel: 'Personal phone number',
    currentValue: '+1 555 0100',
    proposedValue: '+1 555 0111',
    reason: 'New handset',
    status: 'APPROVED',
    submittedAt: '2026-12-20T09:00:00.000Z',
    decidedAt: '2026-12-21T08:00:00.000Z',
    decisionComment: 'Confirmed by telephone',
    appliedAt: '2026-12-21T08:00:00.000Z',
  })

  assert.equal(row.key, '01a0a1e0-0000-7000-8000-000000000011')
  assert.equal(row.statusLabel, 'Approved')
  assert.equal(row.currentValue, '+1 555 0100')
  assert.equal(row.proposedValue, '+1 555 0111')
  assert.equal(row.decisionComment, 'Confirmed by telephone')
  assert.equal(row.isPending, false)
  assert.equal(row.submittedOn === null, false)
})

test('pagination is only labelled when there are rows, so an empty list says nothing about pages', () => {
  const empty = describeProfileChangeRequests({ requests: [], pagination: { page: 1, totalPages: 1 } })
  assert.equal(empty.isEmpty, true)
  assert.equal(empty.pagination.label, null)
  assert.equal(empty.pagination.hasNextPage, false)

  const page = describeProfileChangeRequests({
    requests: [
      {
        id: '01a0a1e0-0000-7000-8000-000000000012',
        fieldKey: 'ADDRESS_CITY',
        fieldLabel: 'City',
        currentValue: 'Springfield',
        proposedValue: 'Shelbyville',
        reason: 'Moved house',
        status: 'PENDING',
        submittedAt: '2026-12-20T09:00:00.000Z',
      },
    ],
    pagination: { page: 2, totalPages: 3, hasNextPage: true, hasPreviousPage: true },
  })

  assert.equal(page.pagination.label, 'Page 2 of 3')
  assert.equal(page.pagination.hasNextPage, true)
  assert.equal(page.rows[0].isPending, true)
  assert.equal(page.rows[0].decidedOn, null)
})

test('a notification link is only followed inside employee self-service', () => {
  assert.equal(safeTarget('/employee/requests/leave/01a0a1e0-0000-7000-8000-000000000001'), '/employee/requests/leave/01a0a1e0-0000-7000-8000-000000000001')
  assert.equal(safeTarget('/employee/documents'), '/employee/documents')

  // Leaving the product, in any of the usual ways.
  assert.equal(safeTarget('https://example.test/employee/documents'), null)
  assert.equal(safeTarget('//example.test/employee/documents'), null)
  assert.equal(safeTarget('/admin/employees'), null)
  assert.equal(safeTarget('/employee/../admin/employees'), null)
  assert.equal(safeTarget('/employee\\documents'), null)
  assert.equal(safeTarget('/employee/doc\u0000uments'), null)
  assert.equal(safeTarget(null), null)
  assert.equal(safeTarget(42), null)
})

test('a notification is categorised by its code, and the badge is capped', () => {
  const leave = describeNotification({
    id: 'n1',
    title: 'Leave request approved',
    body: 'Request LV-2026-000101 was approved.',
    code: 'LEAVE_APPROVED',
    channel: 'IN_APP',
    isRead: false,
    createdAt: '2026-12-21T08:00:00.000Z',
    target: '/employee/requests/leave/01a0a1e0-0000-7000-8000-000000000001',
  })

  assert.equal(leave.category, 'leave')
  assert.equal(leave.categoryLabel, 'Leave')
  assert.equal(leave.channelLabel, 'In application')
  assert.equal(leave.isRead, false)
  assert.equal(leave.receivedOn === null, false)

  assert.equal(describeNotification({ code: 'CORRECTION_APPROVED' }).category, 'attendance')
  assert.equal(describeNotification({ code: 'DOCUMENT_UPLOADED' }).category, 'documents')
  assert.equal(describeNotification({ code: 'PROFILE_CHANGE_APPROVED' }).category, 'profile')
  assert.equal(describeNotification({ code: 'SOMETHING_ELSE' }).category, 'other')
  assert.equal(describeNotification({}).category, 'other')

  assert.equal(unreadBadge(0), null)
  assert.equal(unreadBadge(-1), null)
  assert.equal(unreadBadge(null), null)
  assert.equal(unreadBadge(3), '3')
  assert.equal(unreadBadge(120), '99+')

  assert.equal(describeUnread(0), 'Nothing unread')
  assert.equal(describeUnread(1), '1 unread notification')
  assert.equal(describeUnread(4), '4 unread notifications')
})

test('an unread notification points at the row it came from and counts on the page', () => {
  const page = describeNotifications({
    notifications: [
      {
        id: 'n1',
        title: 'Attendance correction approved',
        body: 'Your correction was approved.',
        code: 'CORRECTION_APPROVED',
        channel: 'IN_APP',
        isRead: false,
        createdAt: '2026-12-21T08:00:00.000Z',
        target: '/employee/requests/correction',
      },
      {
        id: 'n2',
        title: 'Something with no link',
        body: 'No target was recorded.',
        code: 'OTHER',
        channel: 'IN_APP',
        isRead: true,
        createdAt: '2026-12-20T08:00:00.000Z',
        target: null,
      },
    ],
    pagination: { page: 1, totalPages: 1 },
  })

  assert.equal(page.rows.length, 2)
  assert.equal(page.unreadOnPage, 1)
  assert.equal(page.rows[1].target, null)
  assert.equal(page.isEmpty, false)

  const empty = describeNotifications(null)
  assert.equal(empty.isEmpty, true)
  assert.equal(empty.pagination.label, null)
})

test('the new screens have paths of their own inside self-service', () => {
  assert.equal(ESS_ROUTES.PROFILE_CHANGES, '/employee/profile/change-requests')
  assert.equal(ESS_ROUTES.NOTIFICATIONS, '/employee/notifications')
})
