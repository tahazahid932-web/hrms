import assert from 'node:assert/strict'
import test from 'node:test'
import { describeFailure } from '../src/lib/errors.js'
import {
  SOURCE,
  SUMMARY_OMISSION,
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

test('an included section becomes a row with its value, its permission and its source', () => {
  const model = describeSummary(SUMMARY)

  assert.deepEqual(model.rows, [
    {
      key: 'workforce',
      label: 'Employees you can reach',
      value: 3,
      permission: 'employee.read',
      href: null,
      source: SOURCE.SUMMARY,
    },
  ])
  assert.equal(model.generatedAt, SUMMARY.generatedAt)
  assert.equal(model.source, SOURCE.SUMMARY)
})

test('an omitted section becomes an explanation, never a zero', () => {
  const model = describeSummary(SUMMARY)

  assert.deepEqual(model.omitted, [
    {
      key: 'leave',
      label: 'Leave requests awaiting a decision',
      reason: 'PERMISSION_NOT_HELD',
      explanation: SUMMARY_OMISSION.PERMISSION_NOT_HELD,
    },
  ])
  assert.equal(
    model.rows.some((row) => row.value === 0),
    false,
    'nothing turns a refusal into a zero',
  )
})

test('a real zero is kept as a zero, because the server said so', () => {
  const model = describeSummary({
    generatedAt: null,
    sections: [{ key: 'workforce', permission: 'employee.read', included: true, data: { employees: 0 } }],
  })

  assert.deepEqual(model.rows.map((row) => row.value), [0])
  assert.deepEqual(model.omitted, [])
})

test('each omission reason has its own sentence', () => {
  const model = describeSummary({
    sections: [
      { key: 'workforce', permission: 'employee.read', included: false, reason: 'FORBIDDEN' },
      { key: 'leave', permission: 'leave.approve', included: false, reason: 'UNAVAILABLE' },
    ],
  })

  assert.deepEqual(
    model.omitted.map((section) => section.explanation),
    [SUMMARY_OMISSION.FORBIDDEN, SUMMARY_OMISSION.UNAVAILABLE],
  )
  assert.equal(new Set(Object.values(SUMMARY_OMISSION)).size, 3, 'three reasons, three sentences')
})

test('a section this client does not know is dropped, and one with no number is dropped too', () => {
  const model = describeSummary({
    sections: [
      { key: 'attendance', permission: 'attendance.read', included: true, data: { present: 12 } },
      { key: 'workforce', permission: 'employee.read', included: true, data: {} },
      { key: 'leave', permission: 'leave.approve', included: true, data: { pendingApprovals: 'many' } },
    ],
  })

  assert.deepEqual(model.rows, [], 'an unknown key and a non-number are not rendered')
  assert.deepEqual(model.omitted, [], 'and they are not reported as refusals either')
})

test('a link appears only when the screen behind it exists', () => {
  const withReady = describeSummary(SUMMARY, {
    groups: [{ items: [{ id: 'employees', path: '/employees', permission: 'employee.read' }] }],
  })
  const withoutReady = describeSummary(SUMMARY, {
    groups: [{ items: [{ id: 'employees', path: null, permission: 'employee.read' }] }],
  })

  assert.equal(withReady.rows[0].href, '/employees')
  assert.equal(withoutReady.rows[0].href, null, 'a planned screen is not a link')
})

test('a missing or malformed response is an empty description, not a crash', () => {
  for (const input of [null, undefined, {}, { sections: null }, { sections: 'nope' }]) {
    const model = describeSummary(input)
    assert.deepEqual(model.rows, [])
    assert.deepEqual(model.omitted, [])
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
