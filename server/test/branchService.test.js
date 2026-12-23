import assert from 'node:assert/strict'
import test from 'node:test'
import { createBranchService } from '../src/services/branch.service.js'
import { ConflictError, NotFoundError, ValidationError } from '../src/utils/AppError.js'
import { createFakeDb } from './support/fakeDb.js'

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const LOCATION_ID = '33333333-3333-4333-8333-333333333333'
const MISSING_ID = '44444444-4444-4444-8444-444444444444'

function branchRow(overrides = {}) {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    organizationId: ORG_ID,
    code: 'HQ',
    name: 'Head Office',
    branchType: 'HEAD_OFFICE',
    addressLocationId: null,
    timezone: 'Asia/Karachi',
    costCenterCode: null,
    isActive: true,
    ...overrides,
  }
}

function serviceWith(seed = {}) {
  const db = createFakeDb({
    seed: {
      organization: [{ id: ORG_ID, legalName: 'Systems Limited', displayName: 'Systems' }],
      location: [{ id: LOCATION_ID, code: 'HQ-SITE', name: 'HQ Site', locationType: 'SITE' }],
      ...seed,
    },
  })
  return { db, service: createBranchService({ getDb: () => db }) }
}

test('list returns a page of branches with pagination metadata', async () => {
  const { service } = serviceWith({
    branch: [branchRow(), branchRow({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', code: 'NORTH', name: 'North' })],
  })

  const result = await service.list({ page: '1', pageSize: '1' })

  assert.equal(result.data.length, 1)
  assert.deepEqual(result.pagination, { page: 1, pageSize: 1, total: 2, totalPages: 2 })
})

test('list filters by active flag, branch type and search term', async () => {
  const { service } = serviceWith({
    branch: [
      branchRow(),
      branchRow({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', code: 'PLANT-1', name: 'Plant One', branchType: 'PLANT', isActive: false }),
    ],
  })

  assert.equal((await service.list({ isActive: 'false' })).pagination.total, 1)
  assert.equal((await service.list({ branchType: 'PLANT' })).pagination.total, 1)
  assert.equal((await service.list({ q: 'plant' })).pagination.total, 1)
})

test('getById returns the branch and throws 404 when it is absent', async () => {
  const { service } = serviceWith({ branch: [branchRow()] })

  const branch = await service.getById('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
  assert.equal(branch.code, 'HQ')
  assert.equal(branch.addressLocationId, null)

  await assert.rejects(() => service.getById(MISSING_ID), NotFoundError)
})

test('getById rejects a malformed identifier before querying', async () => {
  const { service } = serviceWith()

  await assert.rejects(() => service.getById('42'), ValidationError)
})

test('create stores a branch inside a transaction', async () => {
  const { db, service } = serviceWith()

  const created = await service.create({
    organizationId: ORG_ID,
    code: 'NORTH',
    name: 'North Regional Office',
    branchType: 'REGIONAL_OFFICE',
    addressLocationId: LOCATION_ID,
  })

  assert.equal(created.code, 'NORTH')
  assert.equal(created.isActive, true)
  assert.equal(created.addressLocationId, LOCATION_ID)
  assert.equal(db.transactionCount, 1)
})

test('create rejects an unknown organisation', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () =>
      service.create({
        organizationId: MISSING_ID,
        code: 'NORTH',
        name: 'North',
        branchType: 'REGIONAL_OFFICE',
      }),
    (error) => error instanceof NotFoundError && /Organisation/.test(error.message),
  )
})

test('create rejects an unknown or soft-deleted address location', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () =>
      service.create({
        organizationId: ORG_ID,
        code: 'NORTH',
        name: 'North',
        branchType: 'REGIONAL_OFFICE',
        addressLocationId: MISSING_ID,
      }),
    (error) => error instanceof NotFoundError && /Address location/.test(error.message),
  )

  const deleted = serviceWith({
    location: [
      { id: LOCATION_ID, code: 'OLD', name: 'Old', locationType: 'SITE', deletedAt: new Date() },
    ],
  })

  await assert.rejects(
    () =>
      deleted.service.create({
        organizationId: ORG_ID,
        code: 'NORTH',
        name: 'North',
        branchType: 'REGIONAL_OFFICE',
        addressLocationId: LOCATION_ID,
      }),
    (error) => error instanceof NotFoundError && /Address location/.test(error.message),
  )
})

test('create rejects a duplicate branch code', async () => {
  const { service } = serviceWith({ branch: [branchRow()] })

  await assert.rejects(
    () =>
      service.create({
        organizationId: ORG_ID,
        code: 'HQ',
        name: 'Duplicate',
        branchType: 'HEAD_OFFICE',
      }),
    (error) => error instanceof ConflictError && /already in use/.test(error.message),
  )
})

test('create rejects an unknown field and a bad branch type', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () =>
      service.create({
        organizationId: ORG_ID,
        code: 'NORTH',
        name: 'North',
        branchType: 'REGIONAL_OFFICE',
        taxIdentifier: 'nope',
      }),
    ValidationError,
  )

  await assert.rejects(
    () =>
      service.create({
        organizationId: ORG_ID,
        code: 'NORTH',
        name: 'North',
        branchType: 'MOON_BASE',
      }),
    ValidationError,
  )
})

test('update rejects an unknown branch and a code owned by another branch', async () => {
  const { service } = serviceWith({
    branch: [
      branchRow(),
      branchRow({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', code: 'NORTH', name: 'North' }),
    ],
  })

  await assert.rejects(() => service.update(MISSING_ID, { name: 'X' }), NotFoundError)

  await assert.rejects(
    () => service.update('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', { code: 'HQ' }),
    (error) => error instanceof ConflictError && /already in use/.test(error.message),
  )
})

test('update keeps the current code and can deactivate the branch', async () => {
  const { service } = serviceWith({ branch: [branchRow()] })

  const updated = await service.update('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
    code: 'HQ',
    isActive: false,
  })

  assert.equal(updated.code, 'HQ')
  assert.equal(updated.isActive, false)
})
