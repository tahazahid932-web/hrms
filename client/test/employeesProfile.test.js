import assert from 'node:assert/strict'
import test from 'node:test'
import {
  describeAssignment,
  describeContact,
  describeEmployment,
  describePersonal,
  displayName,
  employmentStatusBadge,
  managerLabel,
} from '../src/modules/employees/viewModel.js'

/**
 * Reading a profile.
 *
 * The rule these tests hold the module to is the one the API makes easy to break: a branch,
 * department, position or manager the caller may not read arrives as `{ id }` and nothing else. The
 * screen must not print an identifier and must not print a dash where a name would be — it says
 * nothing, because a column of raw UUIDs is a bug report, not information.
 */

const PROFILE = {
  id: 'e-1',
  employeeNumber: 'SW-0001',
  personal: {
    firstName: 'Ada',
    middleName: 'King',
    lastName: 'Lovelace',
    preferredName: 'Ada',
    dateOfBirth: '1815-12-10T00:00:00.000Z',
    gender: 'FEMALE',
    maritalStatus: 'MARRIED',
    nationality: 'British',
  },
  contact: {
    workEmail: 'ada@systems-workforce.test',
    workPhone: '+44 20 7946 0001',
    personalEmail: 'ada@example.test',
    personalPhone: null,
  },
  organisationalAssignment: {
    branch: { id: 'b-1', code: 'HQ', name: 'Head office' },
    department: { id: 'd-1', code: 'ENG', name: 'Engineering' },
    position: { id: 'p-1', code: 'POS-1', title: 'Engineer' },
    manager: { id: 'e-9', employeeNumber: 'SW-0009', firstName: 'Grace', lastName: 'Hopper' },
  },
  employment: {
    employmentType: { id: 't-1', code: 'PERM', name: 'Permanent' },
    employmentStatus: { id: 's-1', code: 'ACTIVE', name: 'Active', statusCategory: 'ACTIVE' },
    employeeCategory: 'OFFICE',
    hireDate: '2024-01-02T00:00:00.000Z',
    confirmationDate: '2024-07-02T00:00:00.000Z',
    terminationDate: null,
    terminationReason: null,
    isActive: true,
  },
}

const row = (rows, label) => rows.find((entry) => entry.label === label)

// ------------------------------------------------------------------ assignment

test('an assignment reads branch, department and position by name', () => {
  const rows = describeAssignment(PROFILE.organisationalAssignment)

  assert.equal(row(rows, 'Branch').value, 'Head office')
  assert.equal(row(rows, 'Department').value, 'Engineering')
  assert.equal(row(rows, 'Position').value, 'Engineer')
})

test('a position without a title override falls back to its code, as the API does', () => {
  const rows = describeAssignment({
    ...PROFILE.organisationalAssignment,
    position: { id: 'p-2', code: 'POS-2', titleOverride: null },
  })

  assert.equal(row(rows, 'Position').value, 'POS-2')
})

test('a reference the account may not read is left out instead of printed as an id', () => {
  const rows = describeAssignment({
    branch: { id: 'b-1' },
    department: { id: 'd-1' },
    position: { id: 'p-1' },
    manager: { id: 'e-9' },
  })

  assert.deepEqual(rows, [])
  assert.equal(managerLabel({ id: 'e-9' }), null)
})

test('a manager is named by their name, and an unreadable one by nothing at all', () => {
  assert.equal(managerLabel(PROFILE.organisationalAssignment.manager), 'Grace Hopper')
  assert.equal(managerLabel({ employeeNumber: 'SW-0009' }), 'SW-0009')
  assert.equal(managerLabel({ id: 'e-9' }), null)
  assert.equal(managerLabel(null), null)
})

// ------------------------------------------------------------------ employment

test('employment reads the terms, with the business dates the record holds', () => {
  const rows = describeEmployment(PROFILE.employment)

  assert.equal(row(rows, 'Employment status').value, 'Active')
  assert.equal(row(rows, 'Employment type').value, 'Permanent')
  assert.equal(row(rows, 'Category').value, 'Office')
  assert.equal(row(rows, 'Hire date').value, '2 Jan 2024')
  assert.equal(row(rows, 'Confirmation date').value, '2 Jul 2024')
  assert.equal(row(rows, 'Termination date'), undefined)
})

test('a status with no category still reads as its name, without a fabricated category', () => {
  const rows = describeEmployment({
    ...PROFILE.employment,
    employmentStatus: { id: 's-x', code: 'CUSTOM', name: 'Custom status' },
  })

  assert.equal(row(rows, 'Employment status').value, 'Custom status')
})

test('a terminated record carries the date and the reason that ended it', () => {
  const rows = describeEmployment({
    ...PROFILE.employment,
    employmentStatus: { id: 's-t', code: 'TERMINATED', name: 'Terminated', statusCategory: 'TERMINAL' },
    terminationDate: '2026-11-30T00:00:00.000Z',
    terminationReason: 'Resignation',
    isActive: true,
  })

  assert.equal(row(rows, 'Termination date').value, '30 Nov 2026')
  assert.equal(row(rows, 'Termination reason').value, 'Resignation')
  // The category is printed because the status name alone does not say the employment ended.
  assert.equal(row(rows, 'Employment status').value, 'Terminated (Ended)')
})

test('an empty employment block produces no rows, not a row of dashes', () => {
  assert.deepEqual(describeEmployment(null), [])
  assert.deepEqual(describeEmployment({}), [])
})

// ------------------------------------------------------------------ personal and contact

test('personal details read by label, with the codes translated', () => {
  const rows = describePersonal(PROFILE.personal)

  assert.equal(row(rows, 'First name').value, 'Ada')
  assert.equal(row(rows, 'Middle name').value, 'King')
  assert.equal(row(rows, 'Last name').value, 'Lovelace')
  assert.equal(row(rows, 'Known as').value, 'Ada')
  assert.equal(row(rows, 'Date of birth').value, '10 Dec 1815')
  assert.equal(row(rows, 'Gender').value, 'Female')
  assert.equal(row(rows, 'Marital status').value, 'Married')
  assert.equal(row(rows, 'Nationality').value, 'British')
})

test('an unrecorded optional detail is absent rather than blank', () => {
  const rows = describePersonal({ firstName: 'Grace', lastName: 'Hopper', middleName: 'Brewster', preferredName: null })

  assert.deepEqual(rows.map((entry) => entry.label), ['First name', 'Middle name', 'Last name', 'Known as'].slice(0, 3))
})

test('contact reads the work values first and keeps the personal ones apart', () => {
  const rows = describeContact(PROFILE.contact)

  assert.deepEqual(rows.map((entry) => entry.label), ['Work email', 'Work phone', 'Personal email'])
  assert.equal(row(rows, 'Work email').value, 'ada@systems-workforce.test')
})

test('a contact block with nothing in it produces no rows', () => {
  assert.deepEqual(describeContact({}), [])
  assert.deepEqual(describeContact(null), [])
})

// ------------------------------------------------------------------ header

test('the heading prefers the name, then the number, and never an id', () => {
  assert.equal(displayName(PROFILE.personal, 'SW-0001'), 'Ada Lovelace (SW-0001)')
  assert.equal(displayName({ firstName: 'Ada' }, 'SW-0001'), 'Ada (SW-0001)')
  assert.equal(displayName({}, 'SW-0001'), 'SW-0001')
  assert.equal(displayName(null, null), 'Unnamed employee')
})

test('the header badge is the employment badge, so the two cannot disagree', () => {
  assert.deepEqual(employmentStatusBadge(PROFILE), { label: 'Active', tone: 'success' })
})
