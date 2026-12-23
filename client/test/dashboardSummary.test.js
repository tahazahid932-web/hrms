import assert from 'node:assert/strict'
import test from 'node:test'
import { allItems } from '../src/access/navigation.js'
import { describeFailure } from '../src/lib/errors.js'
import {
  SOURCE,
  SUMMARY_OMISSION,
  SUMMARY_SECTIONS,
  describeSummary,
  roleLabel,
  describeScopes,
} from '../src/modules/dashboard/viewModel.js'

/**
 * The dashboard summary, described rather than drawn.
 *
 * The rule under test is the one that keeps a dashboard honest: an included section is a number the
 * server counted, an omitted section is a sentence saying why, and the two are never merged. Two
 * "sections" that look alike on screen — `0` and "not allowed" — must never be produced from the
 * same input.
 */

const SUMMARY = Object.freeze({
  generatedAt: '2026-12-21T09:00:00.000Z',
  sections: [
    { key: 'workforce', permission: 'employee.read', included: true, data: { employees: 3 } },
    { key: 'leave', permission: 'leave.approve', included: false, reason: 'PERMISSION_NOT_HELD' },
  ],
})

test('an included section becomes a block with its rows, its permission and its source', () => {
  const model = describeSummary(SUMMARY)

  assert.deepEqual(model.blocks, [
    {
      key: 'workforce',
      label: 'Workforce',
      permission: 'employee.read',
      href: null,
      note: null,
      rows: [{ key: 'employees', label: 'Employees you can reach', value: 3 }],
      source: SOURCE.SUMMARY,
    },
  ])
  assert.equal(model.generatedAt, SUMMARY.generatedAt)
  assert.equal(model.source, SOURCE.SUMMARY)
})

test('an omitted section becomes an explanation, never a zero', () => {
  const model = describeSummary(SUMMARY)

  assert.deepEqual(model.omissions, [
    {
      reason: 'PERMISSION_NOT_HELD',
      explanation: SUMMARY_OMISSION.PERMISSION_NOT_HELD,
      sections: [{ key: 'leave', label: 'Leave approvals' }],
    },
  ])
  assert.equal(
    JSON.stringify(model.blocks).includes('"value":0'),
    false,
    'nothing turns a refusal into a zero',
  )
})

test('a real zero is kept as a zero, because the server said so', () => {
  const model = describeSummary({
    generatedAt: null,
    sections: [{ key: 'workforce', permission: 'employee.read', included: true, data: { employees: 0 } }],
  })

  assert.deepEqual(model.blocks.flatMap((block) => block.rows.map((row) => row.value)), [0])
  assert.deepEqual(model.omissions, [])
})

test('omissions are grouped by reason, so one cause names every section it hides', () => {
  const model = describeSummary({
    sections: [
      { key: 'workforce', permission: 'employee.read', included: false, reason: 'FORBIDDEN' },
      { key: 'leave', permission: 'leave.approve', included: false, reason: 'UNAVAILABLE' },
      { key: 'profileChanges', permission: 'employee.update', included: false, reason: 'UNAVAILABLE' },
      { key: 'attendanceCorrections', permission: 'attendance.approve', included: false, reason: 'UNAVAILABLE' },
    ],
  })

  assert.deepEqual(model.omissions.map((group) => group.reason), ['FORBIDDEN', 'UNAVAILABLE'])
  assert.deepEqual(model.omissions.map((group) => group.explanation), [
    SUMMARY_OMISSION.FORBIDDEN,
    SUMMARY_OMISSION.UNAVAILABLE,
  ])
  assert.deepEqual(model.omissions[1].sections.map((section) => section.key), [
    'leave',
    'profileChanges',
    'attendanceCorrections',
  ])
  assert.equal(new Set(Object.values(SUMMARY_OMISSION)).size, 3, 'three reasons, three sentences')
})

test("today's attendance expands into the day it counted and the statuses that occurred", () => {
  const model = describeSummary({
    sections: [
      {
        key: 'attendanceToday',
        permission: 'attendance.read',
        included: true,
        data: { date: '2026-12-23', records: 3, byStatus: { LATE: 1, ABSENT: 1, PRESENT: 1 } },
      },
    ],
  })

  const [block] = model.blocks

  assert.equal(block.note, 'Counted for 23 Dec 2026')
  assert.deepEqual(block.rows, [
    { key: 'records', label: 'Records recorded', value: 3 },
    { key: 'PRESENT', label: 'Present', value: 1 },
    { key: 'LATE', label: 'Late', value: 1 },
    { key: 'ABSENT', label: 'Absent', value: 1 },
  ], 'the attendance screens order the statuses, so this panel does too')
})

test('a status the client has no label for is printed as its code, not hidden', () => {
  const model = describeSummary({
    sections: [
      {
        key: 'attendanceToday',
        permission: 'attendance.read',
        included: true,
        data: { date: '2026-12-23', records: 1, byStatus: { ON_LEAVE: 1 } },
      },
    ],
  })

  assert.deepEqual(model.blocks[0].rows[1], { key: 'ON_LEAVE', label: 'ON_LEAVE', value: 1 })
})

test('the balance overview is two totals and the period they belong to', () => {
  const model = describeSummary({
    sections: [
      {
        key: 'leaveBalances',
        permission: 'leave_balance.read',
        included: true,
        data: { periodYear: 2026, balances: 2, availableDays: 20 },
      },
    ],
  })

  assert.equal(model.blocks[0].note, 'Period 2026 · quantity, not money')
  assert.deepEqual(model.blocks[0].rows, [
    { key: 'balances', label: 'Balances in scope', value: 2 },
    { key: 'availableDays', label: 'Days available', value: 20 },
  ])
})

test('a section this client does not know is dropped, and one with no number is dropped too', () => {
  const model = describeSummary({
    sections: [
      { key: 'attendance', permission: 'attendance.read', included: true, data: { present: 12 } },
      { key: 'workforce', permission: 'employee.read', included: true, data: {} },
      { key: 'leave', permission: 'leave.approve', included: true, data: { pendingApprovals: 'many' } },
    ],
  })

  assert.deepEqual(model.blocks, [], 'an unknown key and a non-number are not rendered')
  assert.deepEqual(model.omissions, [], 'and they are not reported as refusals either')
  assert.deepEqual(model.counts, { available: 0, reported: 2 }, 'only the known keys are counted')
})

test('the counts say how much of the dashboard this account got', () => {
  const model = describeSummary({
    sections: [
      { key: 'workforce', permission: 'employee.read', included: true, data: { employees: 2 } },
      { key: 'attendanceToday', permission: 'attendance.read', included: true, data: { date: '2026-12-23', records: 0 } },
      { key: 'leave', permission: 'leave.approve', included: false, reason: 'PERMISSION_NOT_HELD' },
      { key: 'leaveCancellations', permission: 'leave.update', included: false, reason: 'PERMISSION_NOT_HELD' },
      { key: 'attendanceCorrections', permission: 'attendance.approve', included: false, reason: 'PERMISSION_NOT_HELD' },
      { key: 'profileChanges', permission: 'employee.update', included: false, reason: 'PERMISSION_NOT_HELD' },
      { key: 'leaveBalances', permission: 'leave_balance.read', included: false, reason: 'PERMISSION_NOT_HELD' },
    ],
  })

  assert.deepEqual(model.counts, { available: 2, reported: 7 }, 'two of seven, and the reason why')
  assert.equal(model.omissions.length, 1, 'five refusals share one explanation')
  assert.equal(model.omissions[0].sections.length, 5)
})

test('a link appears only when the screen behind it exists', () => {
  const withReady = describeSummary(SUMMARY, {
    groups: [{ items: [{ id: 'employees', path: '/employees', permission: 'employee.read' }] }],
  })
  const withoutReady = describeSummary(SUMMARY, {
    groups: [{ items: [{ id: 'employees', path: null, permission: 'employee.read' }] }],
  })

  assert.equal(withReady.blocks[0].href, '/employees')
  assert.equal(withoutReady.blocks[0].href, null, 'a planned screen is not a link')
})

test('every section names a screen this build actually has, and its own data unlocks one row', () => {
  const known = new Map(allItems().map((item) => [item.id, item]))
  const data = {
    employees: 1,
    date: '2026-12-23',
    records: 0,
    pendingApprovals: 1,
    pendingCancellations: 1,
    pendingCorrections: 1,
    pendingProfileChanges: 1,
    periodYear: 2026,
    balances: 1,
    availableDays: 1,
  }

  for (const [key, section] of Object.entries(SUMMARY_SECTIONS)) {
    assert.equal(known.has(section.navItemId), true, `${key} points at a real navigation item`)

    const model = describeSummary(
      { sections: [{ key, permission: 'any.permission', included: true, data }] },
      { groups: [{ items: allItems() }] },
    )

    assert.equal(model.blocks.length, 1, `${key} renders exactly one block`)
    assert.ok(model.blocks[0].rows.length >= 1, `${key} renders at least one row`)
    assert.equal(model.blocks[0].href, known.get(section.navItemId).path)
  }
})

test('a missing or malformed response is an empty description, not a crash', () => {
  for (const input of [null, undefined, {}, { sections: null }, { sections: 'nope' }]) {
    const model = describeSummary(input)
    assert.deepEqual(model.blocks, [])
    assert.deepEqual(model.omissions, [])
    assert.deepEqual(model.counts, { available: 0, reported: 0 })
    assert.equal(model.generatedAt, null)
  }
})

// ---------------------------------------------------------------- session facts

test('a role code becomes a label, and an unknown code is shown as itself', () => {
  assert.equal(roleLabel('HR_MANAGER'), 'HR manager')
  assert.equal(roleLabel('SOMETHING_NEW'), 'SOMETHING_NEW')
  assert.equal(roleLabel(''), 'Unknown role')
  assert.equal(roleLabel(null), 'Unknown role')
})

test('scope is described by type, without inventing a branch name', () => {
  assert.equal(describeScopes([{ type: 'GLOBAL' }]), 'everywhere')
  assert.equal(describeScopes([{ type: 'BRANCH', branchId: 'b1' }]), 'branch')
  assert.equal(
    describeScopes([
      { type: 'DEPARTMENT', departmentId: 'd1' },
      { type: 'LOCATION', locationId: 'l1' },
    ]),
    'department, location',
  )
  assert.equal(describeScopes([]), 'No scope recorded')
  assert.equal(describeScopes([{ type: 'SOMETHING' }]), 'unknown scope')
})

test('the failure vocabulary the panel uses is the shared one', () => {
  // The panel renders `describeFailure` output directly; this pins the two fields it relies on.
  const failure = describeFailure({ status: 0 })
  assert.equal(typeof failure.title, 'string')
  assert.equal(typeof failure.message, 'string')
})
