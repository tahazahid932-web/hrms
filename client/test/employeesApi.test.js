import assert from 'node:assert/strict'
import test from 'node:test'
import { API_BASE_URL, setAuthErrorHandlers } from '../src/api/client.js'
import {
  EMPLOYEE_SORT_FIELDS,
  changeEmployeeStatus,
  confirmEmployee,
  createEmployee,
  fetchEmployee,
  fetchEmployees,
  promoteEmployee,
  terminateEmployee,
  transferEmployee,
  updateEmployee,
} from '../src/api/employees.js'
import { bodyOf, jsonResponse, pathOf, withStubbedFetch } from './support/fetchStub.js'

/**
 * Employees and the employment lifecycle.
 *
 * The scope rule is what the screens must inherit from here: an employee outside the caller's branch
 * or department answers `404`, not `403`, because the API does not confirm that a record outside
 * your reach exists. A test below fixes that reading, so no screen turns it into "the id is wrong".
 */

const directoryEntry = {
  id: 'e-1',
  employeeNumber: 'SW-0001',
  name: { firstName: 'Ada', middleName: null, lastName: 'Lovelace', preferredName: null },
  contact: { workEmail: 'ada@systems-workforce.test', workPhone: null },
  organisationalAssignment: { branch: { id: 'b-1' }, department: { id: 'd-1' }, position: { id: 'p-1' }, manager: null },
  employment: { employmentType: { id: 't-1' }, employmentStatus: { id: 's-1' }, employeeCategory: 'PERMANENT', hireDate: '2024-01-02', isActive: true },
}

/** Every filter the endpoint reads, so a test can prove the whole set travels. */
function allFilters() {
  return {
    q: 'ada',
    branchId: 'b-1',
    departmentId: 'd-1',
    positionId: 'p-1',
    employmentTypeId: 't-1',
    employmentStatusId: 's-1',
    managerEmployeeId: 'e-9',
    employeeCategory: 'PERMANENT',
    isActive: true,
  }
}

test('the employee list sends every filter the endpoint reads, plus paging and an allowed sort', async () => {
  await withStubbedFetch(
    () =>
      jsonResponse(200, {
        success: true,
        data: [directoryEntry],
        pagination: { page: 2, pageSize: 25, total: 26, totalPages: 2 },
      }),
    async (calls) => {
      const result = await fetchEmployees({
        filters: allFilters(),
        page: 2,
        pageSize: 25,
        sort: 'employeeNumber',
        order: 'desc',
      })

      const search = new URLSearchParams(pathOf(calls[0]).split('?')[1])

      assert.equal(pathOf(calls[0]).split('?')[0], '/employees')
      for (const [key, value] of Object.entries(allFilters())) {
        assert.equal(search.get(key), String(value), key)
      }
      assert.equal(search.get('sort'), 'employeeNumber')
      assert.equal(search.get('order'), 'desc')
      assert.equal(search.get('page'), '2')
      assert.equal(search.get('pageSize'), '25')
      assert.equal(result.pagination.totalPages, 2)
      assert.equal(result.data[0].employeeNumber, 'SW-0001')
    },
  )
})

test('the list carries no personal data field, because the server does not send one', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: [directoryEntry], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 } }),
    async () => {
      const { data } = await fetchEmployees()

      assert.equal(Object.hasOwn(data[0], 'personal'), false)
      assert.equal(Object.hasOwn(data[0], 'dateOfBirth'), false)
    },
  )
})

test('a sort column the server does not allow is refused instead of ignored', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: [], pagination: {} }),
    async (calls) => {
      await assert.rejects(() => fetchEmployees({ sort: 'workEmail' }), /sort must be one of/)
      assert.equal(calls.length, 0)
    },
  )
})

test('the allowlist is the server’s own list of columns', () => {
  assert.deepEqual([...EMPLOYEE_SORT_FIELDS], [
    'employeeNumber',
    'firstName',
    'lastName',
    'hireDate',
    'createdAt',
    'updatedAt',
  ])
})

test('a record outside the caller’s scope is a 404 and stays a 404', async () => {
  await withStubbedFetch(
    () => jsonResponse(404, { success: false, message: 'Employee not found' }),
    async () => {
      const error = await fetchEmployee('e-elsewhere').catch((caught) => caught)

      assert.equal(error.status, 404)
      assert.equal(error.isForbidden, false)
      assert.equal(error.message, 'Employee not found')
    },
  )
})

test('the detail read carries the personal block the list omits', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { id: 'e-1', personal: { dateOfBirth: '1990-02-03' } } }),
    async (calls) => {
      const employee = await fetchEmployee('e-1')

      assert.equal(pathOf(calls[0]), '/employees/e-1')
      assert.equal(employee.personal.dateOfBirth, '1990-02-03')
    },
  )
})

test('creating and updating an employee send the body unchanged', async () => {
  await withStubbedFetch(
    () => jsonResponse(201, { success: true, data: { id: 'e-2' } }),
    async (calls) => {
      const create = {
        employeeNumber: 'SW-0002',
        firstName: 'Grace',
        lastName: 'Hopper',
        dateOfBirth: '1906-12-09',
        gender: 'FEMALE',
        positionId: 'p-1',
        employmentTypeId: 't-1',
        employmentStatusId: 's-1',
        hireDate: '2024-03-01',
        employeeCategory: 'PERMANENT',
      }

      await createEmployee(create)
      await updateEmployee('e-2', { preferredName: 'Amazing Grace' })

      assert.equal(calls[0].options.method, 'POST')
      assert.deepEqual(bodyOf(calls[0]), create)
      assert.equal(calls[1].options.method, 'PATCH')
      assert.equal(pathOf(calls[1]), '/employees/e-2')
    },
  )
})

test('each lifecycle operation is its own route with its own body', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { id: 'e-1' } }),
    async (calls) => {
      await confirmEmployee('e-1', { employmentStatusId: 's-2', effectiveDate: '2026-01-01', reason: 'Passed probation' })
      await transferEmployee('e-1', { positionId: 'p-2', effectiveDate: '2026-02-01' })
      await promoteEmployee('e-1', { positionId: 'p-3', effectiveDate: '2026-03-01', reason: 'Promotion' })
      await changeEmployeeStatus('e-1', { employmentStatusId: 's-3', effectiveDate: '2026-04-01' })
      await terminateEmployee('e-1', { effectiveDate: '2026-05-01', reason: 'Resignation' })

      assert.deepEqual(
        calls.map((call) => `${call.options.method} ${pathOf(call)}`),
        [
          'POST /employees/e-1/confirmation',
          'POST /employees/e-1/transfer',
          'POST /employees/e-1/promotion',
          'POST /employees/e-1/status',
          'POST /employees/e-1/termination',
        ],
      )
      assert.deepEqual(bodyOf(calls[1]), { positionId: 'p-2', effectiveDate: '2026-02-01' })
    },
  )
})

test('a transfer that names a department is sent as a declaration, not silently dropped', async () => {
  await withStubbedFetch(
    () => jsonResponse(422, { success: false, message: 'departmentId must match the position’s department' }),
    async (calls) => {
      const error = await transferEmployee('e-1', { positionId: 'p-2', departmentId: 'd-9', effectiveDate: '2026-02-01' }).catch(
        (caught) => caught,
      )

      assert.deepEqual(bodyOf(calls[0]), { positionId: 'p-2', departmentId: 'd-9', effectiveDate: '2026-02-01' })
      assert.equal(error.isUnprocessable, true)
      assert.match(error.message, /must match the position/)
    },
  )
})

test('a lifecycle refusal keeps the field it named, for a form to show', async () => {
  await withStubbedFetch(
    () =>
      jsonResponse(400, {
        success: false,
        message: 'Validation failed',
        details: [{ field: 'effectiveDate', message: 'must be a date' }],
      }),
    async () => {
      const error = await confirmEmployee('e-1', { employmentStatusId: 's-2', effectiveDate: 'next week' }).catch(
        (caught) => caught,
      )

      assert.equal(error.messageFor('effectiveDate'), 'must be a date')
    },
  )
})

test('every request in this module is a same-origin, credential-bearing call', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: [], pagination: {} }),
    async (calls) => {
      setAuthErrorHandlers({})
      await fetchEmployees()

      assert.equal(calls[0].url.startsWith(API_BASE_URL), true)
      assert.equal(calls[0].options.credentials, 'include')
      assert.equal(
        Object.keys(calls[0].options.headers).some((name) => name.toLowerCase() === 'authorization'),
        false,
      )
    },
  )
})
