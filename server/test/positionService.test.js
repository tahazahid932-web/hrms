import assert from 'node:assert/strict'
import test from 'node:test'
import { createPositionService } from '../src/services/position.service.js'
import { ConflictError, NotFoundError, ValidationError } from '../src/utils/AppError.js'
import { createFakeDb } from './support/fakeDb.js'

const DEPT_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddd01'
const DESIG_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddd02'
const P1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01'
const P2 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02'
const P3 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee03'
const MISSING_ID = '99999999-9999-4999-8999-999999999999'

function positionRow(id, code, reportsToPositionId = null, overrides = {}) {
  return {
    id,
    departmentId: DEPT_ID,
    designationId: DESIG_ID,
    reportsToPositionId,
    code,
    titleOverride: null,
    headcount: 1,
    isApproved: false,
    isActive: true,
    ...overrides,
  }
}

function serviceWith(seed = {}) {
  const db = createFakeDb({
    seed: {
      department: [{ id: DEPT_ID, code: 'ENG', name: 'Engineering', departmentType: 'FUNCTIONAL', branchId: MISSING_ID }],
      designation: [{ id: DESIG_ID, code: 'ENG-2', title: 'Software Engineer', gradeLevel: 2, jobFamily: 'TECHNICAL' }],
      position: [
        positionRow(P1, 'P1'),
        positionRow(P2, 'P2', P1),
        positionRow(P3, 'P3', P2),
      ],
      ...seed,
    },
  })
  return { db, service: createPositionService({ getDb: () => db }) }
}

test('create stores a position that is not approved', async () => {
  const { db, service } = serviceWith()

  const created = await service.create({
    departmentId: DEPT_ID,
    designationId: DESIG_ID,
    code: 'P4',
    headcount: 3,
  })

  assert.equal(created.isApproved, false)
  assert.equal(created.headcount, 3)
  assert.equal(created.isActive, true)
  assert.equal(created.reportsToPositionId, null)
  assert.equal(db.transactionCount, 1)
})

test('create rejects an explicit approval flag', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () =>
      service.create({
        departmentId: DEPT_ID,
        designationId: DESIG_ID,
        code: 'P5',
        isApproved: true,
      }),
    (error) => error instanceof ValidationError && error.details[0].field === 'isApproved',
  )
})

test('create validates department, designation and reporting position', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.create({ departmentId: MISSING_ID, designationId: DESIG_ID, code: 'P6' }),
    (error) => error instanceof NotFoundError && /Department/.test(error.message),
  )

  await assert.rejects(
    () => service.create({ departmentId: DEPT_ID, designationId: MISSING_ID, code: 'P7' }),
    (error) => error instanceof NotFoundError && /Designation/.test(error.message),
  )

  await assert.rejects(
    () =>
      service.create({
        departmentId: DEPT_ID,
        designationId: DESIG_ID,
        code: 'P8',
        reportsToPositionId: MISSING_ID,
      }),
    (error) => error instanceof NotFoundError && /Reporting position/.test(error.message),
  )
})

test('create rejects a duplicate position code', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.create({ departmentId: DEPT_ID, designationId: DESIG_ID, code: 'P1' }),
    (error) => error instanceof ConflictError && /already in use/.test(error.message),
  )
})

test('update refuses self-reporting and reporting cycles', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.update(P1, { reportsToPositionId: P1 }),
    (error) => error instanceof ConflictError && /cannot report to itself/.test(error.message),
  )

  await assert.rejects(
    () => service.update(P1, { reportsToPositionId: P3 }),
    (error) => error instanceof ConflictError && /would contain a cycle/.test(error.message),
  )
})

test('update allows a reporting change that stays acyclic', async () => {
  const { service } = serviceWith()

  const updated = await service.update(P3, { reportsToPositionId: P1 })

  assert.equal(updated.reportsToPositionId, P1)
})

test('update cannot change the approval flag', async () => {
  const { service } = serviceWith()

  await assert.rejects(() => service.update(P1, { isApproved: true }), ValidationError)
})

test('getReportsTo returns the manager or null for a root position', async () => {
  const { service } = serviceWith()

  assert.equal((await service.getReportsTo(P2)).id, P1)
  assert.equal(await service.getReportsTo(P1), null)
  await assert.rejects(() => service.getReportsTo(MISSING_ID), NotFoundError)
})

test('listReports returns direct subordinates only', async () => {
  const { service } = serviceWith()

  const reports = await service.listReports(P1)

  assert.deepEqual(reports.data.map((row) => row.id), [P2])
})

test('list filters by department, approval flag and search term', async () => {
  const { service } = serviceWith({
    position: [positionRow(P1, 'P1'), positionRow(P2, 'P2', P1, { isApproved: true, isActive: false })],
  })

  assert.equal((await service.list({ isApproved: 'true' })).pagination.total, 1)
  assert.equal((await service.list({ isActive: 'false' })).pagination.total, 1)
  assert.equal((await service.list({ departmentId: DEPT_ID })).pagination.total, 2)
  assert.equal((await service.list({ q: 'p2' })).pagination.total, 1)
})

test('getById throws 404 for an unknown position', async () => {
  const { service } = serviceWith()

  await assert.rejects(() => service.getById(MISSING_ID), NotFoundError)
})

test('a position exposes no delete operation', () => {
  const { service } = serviceWith()

  assert.equal(Object.hasOwn(service, 'remove'), false)
})
