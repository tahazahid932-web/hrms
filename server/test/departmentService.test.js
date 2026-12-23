import assert from 'node:assert/strict'
import test from 'node:test'
import { createDepartmentService } from '../src/services/department.service.js'
import { ConflictError, NotFoundError, ValidationError } from '../src/utils/AppError.js'
import { createFakeDb } from './support/fakeDb.js'

const BRANCH_ID = '22222222-2222-4222-8222-222222222201'
const MISSING_ID = '99999999-9999-4999-8999-999999999999'

const A = ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa04', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa05', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa06']
const B = ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03']

function departmentRow(id, code, parentDepartmentId = null, overrides = {}) {
  return {
    id,
    branchId: BRANCH_ID,
    parentDepartmentId,
    code,
    name: `Department ${code}`,
    departmentType: 'FUNCTIONAL',
    headEmployeeId: null,
    costCenterCode: null,
    description: null,
    isActive: true,
    deletedAt: null,
    ...overrides,
  }
}

function seed() {
  const departments = [
    departmentRow(A[0], 'A1'),
    departmentRow(A[1], 'A2', A[0]),
    departmentRow(A[2], 'A3', A[1]),
    departmentRow(A[3], 'A4', A[2]),
    departmentRow(A[4], 'A5', A[3]),
    departmentRow(A[5], 'A6', A[4]),
    departmentRow(B[0], 'B1'),
    departmentRow(B[1], 'B2', B[0]),
    departmentRow(B[2], 'B3', B[1]),
  ]

  return {
    branch: [{ id: BRANCH_ID, code: 'HQ', name: 'Head Office', branchType: 'HEAD_OFFICE' }],
    department: departments,
  }
}

function serviceWith(overrides = {}) {
  const db = createFakeDb({ seed: { ...seed(), ...overrides } })
  return { db, service: createDepartmentService({ getDb: () => db }) }
}

test('create stores a root department', async () => {
  const { service } = serviceWith()

  const created = await service.create({
    branchId: BRANCH_ID,
    code: 'ROOT',
    name: 'Root Department',
    departmentType: 'FUNCTIONAL',
  })

  assert.equal(created.code, 'ROOT')
  assert.equal(created.parentDepartmentId, null)
  assert.equal(created.isActive, true)
})

test('create allows a department at the sixth level', async () => {
  const { service } = serviceWith()

  const created = await service.create({
    branchId: BRANCH_ID,
    parentDepartmentId: A[4],
    code: 'A6B',
    name: 'Sixth Level',
    departmentType: 'OPERATIONAL',
  })

  assert.equal(created.parentDepartmentId, A[4])
})

test('create refuses a seventh level', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () =>
      service.create({
        branchId: BRANCH_ID,
        parentDepartmentId: A[5],
        code: 'A7',
        name: 'Seventh Level',
        departmentType: 'OPERATIONAL',
      }),
    (error) => error instanceof ConflictError && /depth limit of 6/.test(error.message),
  )
})

test('create validates the branch, the parent and the head employee', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.create({ branchId: MISSING_ID, code: 'X1', name: 'X', departmentType: 'FUNCTIONAL' }),
    (error) => error instanceof NotFoundError && /Branch/.test(error.message),
  )

  await assert.rejects(
    () => service.create({ branchId: BRANCH_ID, parentDepartmentId: MISSING_ID, code: 'X2', name: 'X', departmentType: 'FUNCTIONAL' }),
    (error) => error instanceof NotFoundError && /Parent department/.test(error.message),
  )

  await assert.rejects(
    () => service.create({ branchId: BRANCH_ID, headEmployeeId: MISSING_ID, code: 'X3', name: 'X', departmentType: 'FUNCTIONAL' }),
    (error) => error instanceof NotFoundError && /Head employee/.test(error.message),
  )
})

test('create rejects a duplicate code and an unknown department type', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.create({ branchId: BRANCH_ID, code: 'A1', name: 'Duplicate', departmentType: 'FUNCTIONAL' }),
    (error) => error instanceof ConflictError && /already in use/.test(error.message),
  )

  await assert.rejects(
    () => service.create({ branchId: BRANCH_ID, code: 'X4', name: 'X', departmentType: 'MATRIX' }),
    ValidationError,
  )
})

test('update refuses self-parenting and cycles', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.update(A[0], { parentDepartmentId: A[0] }),
    (error) => error instanceof ConflictError && /its own parent/.test(error.message),
  )

  await assert.rejects(
    () => service.update(A[0], { parentDepartmentId: A[2] }),
    (error) => error instanceof ConflictError && /would contain a cycle/.test(error.message),
  )
})

test('update refuses a move that would push the subtree past the depth limit', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.update(A[1], { parentDepartmentId: B[1] }),
    (error) => error instanceof ConflictError && /depth limit of 6/.test(error.message),
  )
})

test('update allows a move that keeps the subtree within the depth limit', async () => {
  const { service } = serviceWith()

  const updated = await service.update(A[1], { parentDepartmentId: B[0] })

  assert.equal(updated.parentDepartmentId, B[0])
})

test('update throws 404 for an unknown department', async () => {
  const { service } = serviceWith()

  await assert.rejects(() => service.update(MISSING_ID, { name: 'X' }), NotFoundError)
})

test('getParent and listChildren expose the hierarchy', async () => {
  const { service } = serviceWith()

  assert.equal((await service.getParent(A[2])).id, A[1])
  assert.equal(await service.getParent(A[0]), null)

  const children = await service.listChildren(A[0])
  assert.deepEqual(children.data.map((row) => row.id), [A[1]])
})

test('list filters by branch, parent, type and active flag', async () => {
  const { service } = serviceWith()

  assert.equal((await service.list({ parentDepartmentId: A[0] })).pagination.total, 1)
  assert.equal((await service.list({ branchId: BRANCH_ID, pageSize: '100' })).pagination.total, 9)
  assert.equal((await service.list({ q: 'b2' })).pagination.total, 1)
})

test('remove refuses while child departments exist', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.remove(A[0]),
    (error) => error instanceof ConflictError && /child departments/.test(error.message),
  )
})

test('remove refuses while positions reference the department', async () => {
  const { service } = serviceWith({
    position: [{ id: MISSING_ID, code: 'P1', departmentId: A[5], designationId: MISSING_ID }],
  })

  await assert.rejects(
    () => service.remove(A[5]),
    (error) => error instanceof ConflictError && /positions/.test(error.message),
  )
})

test('remove refuses while employees belong to the department', async () => {
  const { service } = serviceWith({
    employee: [{ id: MISSING_ID, employeeNumber: 'E-1', departmentId: A[5] }],
  })

  await assert.rejects(
    () => service.remove(A[5]),
    (error) => error instanceof ConflictError && /employees/.test(error.message),
  )
})

test('remove soft-deletes a leaf department', async () => {
  const { db, service } = serviceWith()

  const removed = await service.remove(A[5])

  assert.equal(removed.isActive, false)
  assert.ok(removed.deletedAt instanceof Date)

  const stored = db.$store.department.find((row) => row.id === A[5])
  assert.ok(stored.deletedAt instanceof Date)

  await assert.rejects(() => service.getById(A[5]), NotFoundError)
})
