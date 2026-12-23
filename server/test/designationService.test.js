import assert from 'node:assert/strict'
import test from 'node:test'
import { createDesignationService } from '../src/services/designation.service.js'
import { ConflictError, NotFoundError, ValidationError } from '../src/utils/AppError.js'
import { createFakeDb } from './support/fakeDb.js'

const DESIGNATION_ID = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'
const MISSING_ID = '99999999-9999-4999-8999-999999999999'

function designationRow(overrides = {}) {
  return {
    id: DESIGNATION_ID,
    code: 'ENG-2',
    title: 'Software Engineer',
    gradeLevel: 2,
    jobFamily: 'TECHNICAL',
    isManagerial: false,
    description: null,
    isActive: true,
    ...overrides,
  }
}

function serviceWith(seed = {}) {
  const db = createFakeDb({ seed })
  return { db, service: createDesignationService({ getDb: () => db }) }
}

test('create stores a designation with the catalogue defaults', async () => {
  const { db, service } = serviceWith()

  const created = await service.create({
    code: 'ENG-2',
    title: 'Software Engineer',
    gradeLevel: 2,
    jobFamily: 'TECHNICAL',
  })

  assert.equal(created.code, 'ENG-2')
  assert.equal(created.isManagerial, false)
  assert.equal(created.isActive, true)
  assert.equal(db.$store.designation.length, 1)
})

test('create rejects a duplicate code', async () => {
  const { service } = serviceWith({ designation: [designationRow()] })

  await assert.rejects(
    () => service.create({ code: 'ENG-2', title: 'Other', gradeLevel: 3, jobFamily: 'TECHNICAL' }),
    (error) => error instanceof ConflictError && /already in use/.test(error.message),
  )
})

test('create validates required fields and the job family enum', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.create({ code: 'ENG-3', gradeLevel: 2, jobFamily: 'TECHNICAL' }),
    (error) => error instanceof ValidationError && error.details[0].field === 'title',
  )

  await assert.rejects(
    () => service.create({ code: 'ENG-4', title: 'X', gradeLevel: 2, jobFamily: 'WIZARD' }),
    ValidationError,
  )
})

test('getById returns the designation and throws 404 when absent', async () => {
  const { service } = serviceWith({ designation: [designationRow()] })

  assert.equal((await service.getById(DESIGNATION_ID)).title, 'Software Engineer')
  await assert.rejects(() => service.getById(MISSING_ID), NotFoundError)
})

test('list filters by job family, grade level and search term', async () => {
  const { service } = serviceWith({
    designation: [
      designationRow(),
      designationRow({ id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2', code: 'MGR-1', title: 'Engineering Manager', gradeLevel: 5, jobFamily: 'MANAGEMENT', isManagerial: true }),
    ],
  })

  assert.equal((await service.list({ jobFamily: 'MANAGEMENT' })).pagination.total, 1)
  assert.equal((await service.list({ gradeLevel: '2' })).pagination.total, 1)
  assert.equal((await service.list({ isManagerial: 'true' })).pagination.total, 1)
  assert.equal((await service.list({ q: 'engineer' })).pagination.total, 2)
})

test('update deactivates a designation and rejects an unknown one', async () => {
  const { service } = serviceWith({ designation: [designationRow()] })

  const updated = await service.update(DESIGNATION_ID, { isActive: false })
  assert.equal(updated.isActive, false)

  await assert.rejects(() => service.update(MISSING_ID, { title: 'X' }), NotFoundError)
})

test('a designation exposes no delete operation', () => {
  const { service } = serviceWith()

  assert.equal(Object.hasOwn(service, 'remove'), false)
})
