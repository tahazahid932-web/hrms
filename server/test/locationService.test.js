import assert from 'node:assert/strict'
import test from 'node:test'
import { createLocationService } from '../src/services/location.service.js'
import { ConflictError, NotFoundError, ValidationError } from '../src/utils/AppError.js'
import { createFakeDb } from './support/fakeDb.js'

const BRANCH_ID = '22222222-2222-4222-8222-222222222201'
const SITE_ID = '11111111-1111-4111-8111-111111111101'
const BUILDING_ID = '11111111-1111-4111-8111-111111111102'
const FLOOR_ID = '11111111-1111-4111-8111-111111111103'
const DELETED_ID = '11111111-1111-4111-8111-111111111104'
const MISSING_ID = '99999999-9999-4999-8999-999999999999'

function locationRow(overrides = {}) {
  return {
    code: 'LOC',
    name: 'Location',
    locationType: 'SITE',
    parentLocationId: null,
    branchId: BRANCH_ID,
    isActive: true,
    deletedAt: null,
    ...overrides,
  }
}

function serviceWith(seed = {}) {
  const db = createFakeDb({
    seed: {
      branch: [{ id: BRANCH_ID, code: 'HQ', name: 'Head Office', branchType: 'HEAD_OFFICE' }],
      location: [
        locationRow({ id: SITE_ID, code: 'SITE', name: 'Head Office Site' }),
        locationRow({ id: BUILDING_ID, code: 'BLD', name: 'Tower A', locationType: 'BUILDING', parentLocationId: SITE_ID }),
        locationRow({ id: FLOOR_ID, code: 'FLR', name: 'Level 3', locationType: 'FLOOR', parentLocationId: BUILDING_ID }),
        locationRow({ id: DELETED_ID, code: 'GONE', name: 'Retired', deletedAt: new Date(), isActive: false }),
      ],
      ...seed,
    },
  })
  return { db, service: createLocationService({ getDb: () => db }) }
}

test('create stores a root location', async () => {
  const { db, service } = serviceWith()

  const created = await service.create({ code: 'NEW', name: 'New Site', locationType: 'SITE' })

  assert.equal(created.code, 'NEW')
  assert.equal(created.parentLocationId, null)
  assert.equal(created.isBookable, false)
  assert.equal(db.transactionCount, 1)
})

test('create stores a child location under a live parent', async () => {
  const { service } = serviceWith()

  const created = await service.create({
    code: 'ROOM-1',
    name: 'Meeting Room 1',
    locationType: 'ROOM',
    parentLocationId: FLOOR_ID,
    isBookable: true,
    capacity: 12,
  })

  assert.equal(created.parentLocationId, FLOOR_ID)
  assert.equal(created.isBookable, true)
  assert.equal(created.capacity, 12)
})

test('create rejects unknown parents, unknown branches and duplicate codes', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.create({ code: 'X1', name: 'X', locationType: 'ROOM', parentLocationId: MISSING_ID }),
    (error) => error instanceof NotFoundError && /Parent location/.test(error.message),
  )

  await assert.rejects(
    () => service.create({ code: 'X2', name: 'X', locationType: 'ROOM', branchId: MISSING_ID }),
    (error) => error instanceof NotFoundError && /Branch/.test(error.message),
  )

  await assert.rejects(
    () => service.create({ code: 'SITE', name: 'Duplicate', locationType: 'SITE' }),
    (error) => error instanceof ConflictError && /already in use/.test(error.message),
  )
})

test('create refuses a soft-deleted parent', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.create({ code: 'X3', name: 'X', locationType: 'ROOM', parentLocationId: DELETED_ID }),
    NotFoundError,
  )
})

test('create rejects an invalid location type and a malformed coordinate', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.create({ code: 'X4', name: 'X', locationType: 'PENTHOUSE' }),
    ValidationError,
  )

  await assert.rejects(
    () => service.create({ code: 'X5', name: 'X', locationType: 'SITE', latitude: 120 }),
    ValidationError,
  )
})

test('update refuses to make a location its own parent', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.update(SITE_ID, { parentLocationId: SITE_ID }),
    (error) => error instanceof ConflictError && /its own parent/.test(error.message),
  )
})

test('update refuses to create a cycle in the hierarchy', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.update(SITE_ID, { parentLocationId: FLOOR_ID }),
    (error) => error instanceof ConflictError && /would contain a cycle/.test(error.message),
  )
})

test('update moves a location to another valid parent', async () => {
  const { service } = serviceWith()

  const updated = await service.update(FLOOR_ID, { parentLocationId: SITE_ID })

  assert.equal(updated.parentLocationId, SITE_ID)
})

test('update throws 404 for an unknown or deleted location', async () => {
  const { service } = serviceWith()

  await assert.rejects(() => service.update(MISSING_ID, { name: 'X' }), NotFoundError)
  await assert.rejects(() => service.update(DELETED_ID, { name: 'X' }), NotFoundError)
})

test('getParent returns the parent record or null for a root', async () => {
  const { service } = serviceWith()

  const parent = await service.getParent(FLOOR_ID)
  assert.equal(parent.id, BUILDING_ID)
  assert.equal(parent.code, 'BLD')

  assert.equal(await service.getParent(SITE_ID), null)
  await assert.rejects(() => service.getParent(MISSING_ID), NotFoundError)
})

test('listChildren returns only direct children of the location', async () => {
  const { service } = serviceWith()

  const result = await service.listChildren(SITE_ID)

  assert.deepEqual(result.data.map((row) => row.id), [BUILDING_ID])
  assert.equal(result.pagination.total, 1)
})

test('list excludes soft-deleted locations and filters by type', async () => {
  const { service } = serviceWith()

  const all = await service.list({ pageSize: '100' })
  assert.equal(all.data.some((row) => row.id === DELETED_ID), false)
  assert.equal(all.pagination.total, 3)

  const buildings = await service.list({ locationType: 'BUILDING' })
  assert.equal(buildings.pagination.total, 1)
})

test('getById hides soft-deleted locations', async () => {
  const { service } = serviceWith()

  assert.equal((await service.getById(SITE_ID)).id, SITE_ID)
  await assert.rejects(() => service.getById(DELETED_ID), NotFoundError)
})

test('remove refuses while child locations exist', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.remove(SITE_ID),
    (error) => error instanceof ConflictError && /child locations/.test(error.message),
  )
})

test('remove refuses while the location is a branch address', async () => {
  const { service } = serviceWith({
    branch: [
      { id: BRANCH_ID, code: 'HQ', name: 'Head Office', branchType: 'HEAD_OFFICE', addressLocationId: FLOOR_ID },
    ],
  })

  await assert.rejects(
    () => service.remove(FLOOR_ID),
    (error) => error instanceof ConflictError && /registered address/.test(error.message),
  )
})

test('remove soft-deletes a leaf location', async () => {
  const { db, service } = serviceWith()

  const removed = await service.remove(FLOOR_ID)

  assert.equal(removed.isActive, false)
  assert.ok(removed.deletedAt instanceof Date)

  const stored = db.$store.location.find((row) => row.id === FLOOR_ID)
  assert.ok(stored.deletedAt instanceof Date)

  await assert.rejects(() => service.getById(FLOOR_ID), NotFoundError)
})

test('remove throws 404 for an unknown location', async () => {
  const { service } = serviceWith()

  await assert.rejects(() => service.remove(MISSING_ID), NotFoundError)
})
