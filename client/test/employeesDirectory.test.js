import assert from 'node:assert/strict'
import test from 'node:test'
import { EMPLOYEE_SORT_FIELDS } from '../src/api/employees.js'
import { EMPLOYEE_ROUTES, directoryPath, employeePath, employeesOfDepartmentPath, isEmployeePath } from '../src/modules/employees/paths.js'
import {
  DIRECTORY_FILTER_KEYS,
  STATUS_TRANSITION_MATRIX,
  confirmationTargets,
  employmentStatusBadge,
  keepSelectedOption,
  observedReferences,
  statusChangeTargets,
  statusOptions,
  terminationTargets,
  typeOptions,
} from '../src/modules/employees/viewModel.js'
import { EMPLOYEE_LIST_FILTERS, SERVER_EMPLOYEE_SORT_FIELDS } from './support/serverContracts.js'
import { sortToQuery } from '../src/components/data/tableSort.js'
import { buildListQuery } from '../src/lib/query.js'

/**
 * The directory: its filters, its sort, and the option lists it has to invent.
 *
 * The employee directory is the first list in this build that the server sorts, and the first whose
 * reference values have no dictionary endpoint. Both are the kind of thing that fails quietly — a
 * sort sent under the wrong parameter name returns the default order, and a filter sent under a name
 * the server does not read returns an unfiltered list that looks like data — so both are pinned here
 * against the server's own declarations.
 */

// ------------------------------------------------------------------ contract

test('every filter the directory sends is one the endpoint reads', () => {
  const accepted = new Set(Object.keys(EMPLOYEE_LIST_FILTERS))
  for (const key of DIRECTORY_FILTER_KEYS) {
    assert.ok(accepted.has(key), `${key} is not in EMPLOYEE_LIST_FILTERS`)
  }
})

test('the sortable columns are the endpoint’s own list', () => {
  assert.deepEqual([...EMPLOYEE_SORT_FIELDS], [...SERVER_EMPLOYEE_SORT_FIELDS])
})

test('the sort query uses the names `parseSortQuery` reads, not `orderBy`', () => {
  const query = buildListQuery({
    ...sortToQuery({ key: 'lastName', direction: 'desc' }),
    sortable: EMPLOYEE_SORT_FIELDS,
    page: 2,
    pageSize: 50,
  })
  const search = new URLSearchParams(query.slice(1))

  assert.equal(search.get('sort'), 'lastName')
  assert.equal(search.get('order'), 'desc')
  assert.equal(search.get('orderBy'), null)
  assert.equal(search.get('page'), '2')
  assert.equal(search.get('pageSize'), '50')
})

test('an unsorted table sends no sort parameter at all', () => {
  assert.deepEqual(sortToQuery({ key: null, direction: null }), {})
  assert.deepEqual(sortToQuery(null), {})
})

// ------------------------------------------------------------------ paths

test('a record path is the directory path plus an encoded id', () => {
  assert.equal(employeePath({ id: 'e-1' }), '/employees/e-1')
  assert.equal(employeePath({ id: 'a b/c' }), '/employees/a%20b%2Fc')
  assert.equal(employeePath({}), null)
  assert.equal(employeePath(null), null)
})

test('a filtered directory is the same screen with the filter in the URL', () => {
  assert.equal(directoryPath(), EMPLOYEE_ROUTES.DIRECTORY)
  assert.equal(directoryPath({ departmentId: null }), '/employees')
  assert.equal(employeesOfDepartmentPath('d-1'), '/employees?departmentId=d-1')
  assert.equal(employeesOfDepartmentPath(null), '/employees')
})

test('the employee prefix recognises the directory and its records, and nothing else', () => {
  assert.equal(isEmployeePath('/employees'), true)
  assert.equal(isEmployeePath('/employees/e-1'), true)
  assert.equal(isEmployeePath('/employee'), false)
  assert.equal(isEmployeePath('/organisation/positions'), false)
  assert.equal(isEmployeePath(null), false)
})

// ------------------------------------------------------------------ observed references

const directoryRow = (id, status) => ({
  id,
  employeeNumber: id,
  employment: {
    employmentStatus: status,
    employmentType: { id: 't-1', code: 'PERM', name: 'Permanent' },
  },
})

test('the statuses in use are folded out of the rows, once each and in code order', () => {
  const rows = [
    directoryRow('e-1', { id: 's-2', code: 'PROBATION', name: 'Probation', statusCategory: 'ACTIVE' }),
    directoryRow('e-2', { id: 's-1', code: 'ACTIVE', name: 'Active', statusCategory: 'ACTIVE' }),
    directoryRow('e-3', { id: 's-1', code: 'ACTIVE', name: 'Active', statusCategory: 'ACTIVE' }),
    { id: 'e-4', employment: { employmentStatus: null, employmentType: null } },
  ]

  const { statuses, types } = observedReferences(rows)

  assert.deepEqual(statuses.map((status) => status.code), ['ACTIVE', 'PROBATION'])
  assert.deepEqual(types.map((type) => type.code), ['PERM'])
  assert.equal(statuses[0].statusCategory, 'ACTIVE')
})

test('a row with no status id contributes nothing, rather than an option that cannot be sent', () => {
  const { statuses } = observedReferences([{ id: 'e-1', employment: { employmentStatus: { code: 'ACTIVE' } } }])

  assert.deepEqual(statuses, [])
  assert.deepEqual(observedReferences(null), { statuses: [], types: [] })
})

test('a status option is labelled with its code and its name, because both matter', () => {
  const options = statusOptions([
    { id: 's-1', code: 'ACTIVE', name: 'Active', statusCategory: 'ACTIVE' },
    { id: 's-2', code: 'ACTIVE_LONG', name: null, statusCategory: 'INACTIVE' },
  ])

  assert.deepEqual(options, [
    { value: 's-1', label: 'ACTIVE — Active' },
    { value: 's-2', label: 'ACTIVE_LONG' },
  ])
})

test('the target lists follow the transition matrix, not a guess', () => {
  const statuses = [
    { id: 's-active', code: 'ACTIVE', name: 'Active', statusCategory: 'ACTIVE' },
    { id: 's-probation', code: 'PROBATION', name: 'Probation', statusCategory: 'ACTIVE' },
    { id: 's-suspended', code: 'SUSPENDED', name: 'Suspended', statusCategory: 'INACTIVE' },
    { id: 's-terminated', code: 'TERMINATED', name: 'Terminated', statusCategory: 'TERMINAL' },
  ]

  const current = statuses[0]
  const changes = statusChangeTargets(statuses, current).map((option) => option.value)

  // Everything in the allowed categories, minus the current status, and never a terminal one.
  assert.deepEqual(changes, ['s-probation', 's-suspended'])
  for (const category of STATUS_TRANSITION_MATRIX.ACTIVE) {
    assert.ok(['ACTIVE', 'INACTIVE'].includes(category))
  }

  assert.deepEqual(statusChangeTargets(statuses, statuses[3]), [], 'a terminal status has no successor')

  assert.deepEqual(confirmationTargets(statuses, statuses[1]).map((option) => option.value), ['s-active'])
  assert.deepEqual(terminationTargets(statuses).map((option) => option.value), ['s-terminated'])
})

test('a filter whose option disappeared keeps the value somebody chose, labelled honestly', () => {
  const options = [{ value: 's-1', label: 'ACTIVE — Active' }]

  assert.deepEqual(keepSelectedOption(options, 's-1'), options)
  assert.deepEqual(keepSelectedOption(options, null), options)

  const kept = keepSelectedOption(options, 's-9')
  assert.equal(kept.length, 2)
  assert.equal(kept[1].value, 's-9')
  assert.match(kept[1].label, /not observed/)
})

// ------------------------------------------------------------------ the status badge

test('the status badge follows the status category the server sends', () => {
  const badgeFor = (statusCategory, isActive = true) =>
    employmentStatusBadge({
      employment: {
        isActive,
        employmentStatus: { id: 's', code: 'C', name: 'N', statusCategory },
      },
    })

  assert.deepEqual(badgeFor('ACTIVE'), { label: 'N', tone: 'success' })
  assert.deepEqual(badgeFor('INACTIVE'), { label: 'N', tone: 'warning' })
  assert.deepEqual(badgeFor('TERMINAL'), { label: 'N', tone: 'neutral' })
})

test('a terminated employee never reads as "Active", whatever the flag says', () => {
  const badge = employmentStatusBadge({
    employment: {
      isActive: true,
      employmentStatus: { id: 's-t', code: 'TERMINATED', name: 'Terminated', statusCategory: 'TERMINAL' },
    },
  })

  assert.equal(badge.label, 'Terminated')
  assert.notEqual(badge.tone, 'success')
})

test('a row with no status at all falls back to the flag rather than inventing one', () => {
  assert.deepEqual(employmentStatusBadge({ employment: { isActive: true, employmentStatus: null } }), {
    label: 'Active',
    tone: 'success',
  })
  assert.deepEqual(employmentStatusBadge({ employment: { isActive: false, employmentStatus: null } }), {
    label: 'Inactive',
    tone: 'neutral',
  })
  assert.deepEqual(employmentStatusBadge({}), { label: 'Not recorded', tone: 'neutral' })
})

test('the type options are the values in use, with no invented identifier', () => {
  const { types } = observedReferences([
    { employment: { employmentType: { id: 't-2', code: 'CONTRACT', name: 'Contract' } } },
    { employment: { employmentType: { id: 't-1', code: 'PERM', name: 'Permanent' } } },
  ])

  assert.deepEqual(typeOptions(types), [
    { value: 't-2', label: 'CONTRACT — Contract' },
    { value: 't-1', label: 'PERM — Permanent' },
  ])
})
