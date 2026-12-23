import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../src/api/client.js'
import { QueryError } from '../src/lib/query.js'
import {
  createBranch,
  createDepartment,
  createDesignation,
  createLocation,
  createOrganisation,
  createPosition,
  deleteDepartment,
  deleteLocation,
  fetchBranch,
  fetchBranches,
  fetchDepartment,
  fetchDepartmentChildren,
  fetchDepartmentParent,
  fetchDepartments,
  fetchDesignation,
  fetchDesignations,
  fetchLocation,
  fetchLocationChildren,
  fetchLocationParent,
  fetchLocations,
  fetchOrganisation,
  fetchPosition,
  fetchPositionReports,
  fetchPositionReportsTo,
  fetchPositions,
  updateBranch,
  updateDepartment,
  updateDesignation,
  updateLocation,
  updateOrganisation,
  updatePosition,
} from '../src/api/organisation.js'
import { bodyOf, emptyResponse, jsonResponse, pathOf, withStubbedFetch } from './support/fetchStub.js'

/**
 * The organisation module, against the server's real routes.
 *
 * What is checked here is the request: the path the router is mounted on, the verb, the query the
 * server's validator actually reads, and the body. What is not checked is the business rule behind
 * it — that lives on the server, and the client must not re-implement it.
 *
 * Two conventions these tests pin down because the server depends on them: an unset filter is
 * absent from the query string, and a filter the endpoint does not read is never sent.
 */

const page = (data = [], pagination = { page: 1, pageSize: 20, total: 0, totalPages: 0 }) => ({ success: true, data, pagination })

test('the organisation is a single row at /organisation, not a list', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: { id: 'org-1', displayName: 'Systems Workforce' } }),
    async (calls) => {
      const organisation = await fetchOrganisation()

      assert.equal(pathOf(calls[0]), '/organisation')
      assert.equal(organisation.displayName, 'Systems Workforce')
    },
  )
})

test('an organisation that is not set up is null, not an error', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, { success: true, data: null }),
    async () => {
      assert.equal(await fetchOrganisation(), null)
    },
  )
})

test('organisations are created and updated with the body the server validates', async () => {
  await withStubbedFetch(
    () => jsonResponse(201, { success: true, data: { id: 'org-2' } }),
    async (calls) => {
      const body = { legalName: 'Systems Workforce Ltd', displayName: 'Systems Workforce', defaultCurrency: 'USD', timezone: 'Asia/Riyadh', fiscalYearStartMonth: 1 }

      await createOrganisation(body)
      assert.equal(pathOf(calls[0]), '/organisation')
      assert.equal(calls[0].options.method, 'POST')
      assert.deepEqual(bodyOf(calls[0]), body)

      await updateOrganisation('org-2', { displayName: 'SW' })
      assert.equal(pathOf(calls[1]), '/organisation/org-2')
      assert.equal(calls[1].options.method, 'PATCH')
    },
  )
})

test('a branch list sends only the filters the endpoint reads', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, page([{ id: 'b-1' }])),
    async (calls) => {
      const result = await fetchBranches({
        filters: { branchType: 'HEAD_OFFICE', isActive: true, q: 'riyadh', status: 'PENDING', employeeId: 'e-1' },
        page: 2,
        pageSize: 50,
      })

      const search = new URLSearchParams(pathOf(calls[0]).split('?')[1])
      assert.equal(search.get('branchType'), 'HEAD_OFFICE')
      assert.equal(search.get('isActive'), 'true')
      assert.equal(search.get('q'), 'riyadh')
      assert.equal(search.get('page'), '2')
      assert.equal(search.get('pageSize'), '50')
      assert.equal(search.has('status'), false, 'a filter from another endpoint is never sent')
      assert.equal(search.has('employeeId'), false)
      assert.deepEqual(result.data, [{ id: 'b-1' }])
      assert.equal(result.pagination.total, 0)
    },
  )
})

test('an unset filter is absent, so the server applies its own default', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, page()),
    async (calls) => {
      await fetchBranches({ filters: { branchType: undefined, isActive: null, q: '' } })

      assert.equal(pathOf(calls[0]), '/branches')
    },
  )
})

test('the organisation lists offer no sort, because the server reads none', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, page()),
    async (calls) => {
      await fetchLocations({ filters: { locationType: 'OFFICE' } })
      await fetchDepartments({ filters: { departmentType: 'FUNCTIONAL' } })
      await fetchDesignations({ filters: { jobFamily: 'ENGINEERING' } })
      await fetchPositions({ filters: { isApproved: false } })

      for (const call of calls) {
        const search = new URLSearchParams(pathOf(call).split('?')[1] ?? '')
        assert.equal(search.has('sort'), false, `${pathOf(call)} must not carry a sort`)
        assert.equal(search.has('order'), false)
      }
    },
  )
})

test('each branch, location, department, designation and position read and write its own path', async () => {
  await withStubbedFetch(
    (url) => (url.includes('204') ? emptyResponse() : jsonResponse(200, { success: true, data: { id: 'x' } })),
    async (calls) => {
      await fetchBranch('b-1')
      await createBranch({ code: 'HQ', name: 'Head office', branchType: 'HEAD_OFFICE', organizationId: 'org-1' })
      await updateBranch('b-1', { isActive: false })

      await fetchLocation('l-1')
      await createLocation({ code: 'L1', name: 'Floor 1', locationType: 'OFFICE', branchId: 'b-1' })
      await updateLocation('l-1', { name: 'Floor one' })
      await deleteLocation('l-1')

      await fetchDepartment('d-1')
      await createDepartment({ branchId: 'b-1', code: 'ENG', name: 'Engineering', departmentType: 'FUNCTIONAL' })
      await updateDepartment('d-1', { name: 'Product engineering' })
      await deleteDepartment('d-1')

      await fetchDesignation('g-1')
      await createDesignation({ code: 'SE', title: 'Software engineer', gradeLevel: 3, jobFamily: 'ENGINEERING' })
      await updateDesignation('g-1', { title: 'Senior software engineer' })

      await fetchPosition('p-1')
      await createPosition({ departmentId: 'd-1', designationId: 'g-1', code: 'SE-1', headcount: 2 })
      await updatePosition('p-1', { headcount: 3 })

      const seen = calls.map((call) => `${call.options.method} ${pathOf(call)}`)

      assert.deepEqual(seen, [
        'GET /branches/b-1',
        'POST /branches',
        'PATCH /branches/b-1',
        'GET /locations/l-1',
        'POST /locations',
        'PATCH /locations/l-1',
        'DELETE /locations/l-1',
        'GET /departments/d-1',
        'POST /departments',
        'PATCH /departments/d-1',
        'DELETE /departments/d-1',
        'GET /designations/g-1',
        'POST /designations',
        'PATCH /designations/g-1',
        'GET /positions/p-1',
        'POST /positions',
        'PATCH /positions/p-1',
      ])
    },
  )
})

test('a tree is read one level at a time, and a root parent is null', async () => {
  await withStubbedFetch(
    (url) => (url.includes('/parent') ? jsonResponse(200, { success: true, data: null }) : jsonResponse(200, page([{ id: 'c-1' }]))),
    async (calls) => {
      const children = await fetchDepartmentChildren('d-1', { page: 2, pageSize: 10 })
      const parent = await fetchDepartmentParent('d-1')

      assert.equal(pathOf(calls[0]), '/departments/d-1/children?page=2&pageSize=10')
      assert.deepEqual(children.data, [{ id: 'c-1' }])
      assert.equal(pathOf(calls[1]), '/departments/d-1/parent')
      assert.equal(parent, null)
    },
  )
})

test('location children and reports are paged, and a position with no parent reports none', async () => {
  await withStubbedFetch(
    (url) => (url.includes('reports-to') ? jsonResponse(200, { success: true, data: null }) : jsonResponse(200, page())),
    async (calls) => {
      await fetchLocationChildren('l-1')
      await fetchLocationParent('l-1')
      await fetchPositionReports('p-1', { pageSize: 5 })
      const reportsTo = await fetchPositionReportsTo('p-1')

      assert.equal(pathOf(calls[0]), '/locations/l-1/children')
      assert.equal(pathOf(calls[1]), '/locations/l-1/parent')
      assert.equal(pathOf(calls[2]), '/positions/p-1/reports?pageSize=5')
      assert.equal(pathOf(calls[3]), '/positions/p-1/reports-to')
      assert.equal(reportsTo, null)
    },
  )
})

test('a position cannot be created or updated with the approval flag', async () => {
  await withStubbedFetch(
    () => jsonResponse(201, { success: true, data: { id: 'p-1' } }),
    async (calls) => {
      await assert.rejects(() => createPosition({ code: 'P1', isApproved: true }), /approval workflow is not implemented/)
      await assert.rejects(() => updatePosition('p-1', { isApproved: true }), /approval workflow is not implemented/)
      assert.equal(calls.length, 0, 'nothing was sent')
    },
  )
})

test('a 403 on a list becomes an ApiError the screen can classify', async () => {
  await withStubbedFetch(
    () => jsonResponse(403, { success: false, message: 'Forbidden' }),
    async () => {
      const error = await fetchBranches({}).catch((caught) => caught)

      assert.ok(error instanceof ApiError)
      assert.equal(error.status, 403)
      assert.equal(error.isForbidden, true)
    },
  )
})

test('a 400 from the query validator keeps the field it named', async () => {
  await withStubbedFetch(
    () =>
      jsonResponse(400, {
        success: false,
        message: 'Invalid query parameters',
        details: [{ field: 'branchType', message: 'must be one of: HEAD_OFFICE, BRANCH' }],
      }),
    async () => {
      const error = await fetchBranches({ filters: { branchType: 'PALACE' } }).catch((caught) => caught)

      assert.equal(error.isValidation, true)
      assert.equal(error.messageFor('branchType'), 'must be one of: HEAD_OFFICE, BRANCH')
    },
  )
})

test('a page size the server would refuse is refused here first', async () => {
  await withStubbedFetch(
    () => jsonResponse(200, page()),
    async (calls) => {
      await assert.rejects(() => fetchBranches({ pageSize: 500 }), QueryError)
      assert.equal(calls.length, 0)
    },
  )
})
