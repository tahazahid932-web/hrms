import assert from 'node:assert/strict'
import test from 'node:test'
import { createOrganisationService } from '../src/services/organisation.service.js'
import { ConflictError, NotFoundError, ValidationError } from '../src/utils/AppError.js'
import { createFakeDb } from './support/fakeDb.js'

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ORG_ID = '22222222-2222-4222-8222-222222222222'

function organisationRow(overrides = {}) {
  return {
    id: ORG_ID,
    legalName: 'Systems Limited',
    displayName: 'Systems',
    registrationNumber: 'REG-001',
    taxIdentifier: Buffer.from('ciphertext-bytes'),
    defaultCurrency: 'PKR',
    timezone: 'Asia/Karachi',
    fiscalYearStartMonth: 7,
    logoAttachmentId: null,
    isActive: true,
    ...overrides,
  }
}

function serviceWith(seed = {}) {
  const db = createFakeDb({ seed })
  return { db, service: createOrganisationService({ getDb: () => db }) }
}

test('getActive returns the organisation without exposing the tax identifier', async () => {
  const { service } = serviceWith({ organization: [organisationRow()] })

  const organisation = await service.getActive()

  assert.equal(organisation.id, ORG_ID)
  assert.equal(organisation.hasTaxIdentifier, true)
  assert.equal(Object.hasOwn(organisation, 'taxIdentifier'), false)
  assert.equal(JSON.stringify(organisation).includes('ciphertext'), false)
})

test('getActive reports that no tax identifier is stored when the column is empty', async () => {
  const { service } = serviceWith({ organization: [organisationRow({ taxIdentifier: null })] })

  const organisation = await service.getActive()

  assert.equal(organisation.hasTaxIdentifier, false)
})

test('getActive throws 404 when no active organisation exists', async () => {
  const { service } = serviceWith({ organization: [organisationRow({ isActive: false })] })

  await assert.rejects(() => service.getActive(), NotFoundError)
})

test('getById throws 404 for an unknown identifier', async () => {
  const { service } = serviceWith({ organization: [organisationRow()] })

  await assert.rejects(() => service.getById(OTHER_ORG_ID), NotFoundError)
})

test('create refuses a second active organisation', async () => {
  const { db, service } = serviceWith({ organization: [organisationRow()] })

  await assert.rejects(
    () =>
      service.create({
        legalName: 'Second Limited',
        displayName: 'Second',
        defaultCurrency: 'PKR',
        timezone: 'Asia/Karachi',
        fiscalYearStartMonth: 1,
      }),
    (error) => error instanceof ConflictError && /only one active organisation/.test(error.message),
  )

  assert.equal(db.$store.organization.length, 1)
})

test('create allows an inactive organisation alongside the active one', async () => {
  const { db, service } = serviceWith({ organization: [organisationRow()] })

  const created = await service.create({
    legalName: 'Dormant Limited',
    displayName: 'Dormant',
    defaultCurrency: 'PKR',
    timezone: 'Asia/Karachi',
    fiscalYearStartMonth: 1,
    isActive: false,
  })

  assert.equal(created.isActive, false)
  assert.equal(db.$store.organization.length, 2)
})

test('create validates the body and the referenced logo attachment', async () => {
  const { service } = serviceWith()

  await assert.rejects(
    () => service.create({ legalName: 'Systems Limited' }),
    (error) => error instanceof ValidationError && error.details.length === 4,
  )

  await assert.rejects(
    () =>
      service.create({
        legalName: 'Systems Limited',
        displayName: 'Systems',
        defaultCurrency: 'PKR',
        timezone: 'Asia/Karachi',
        fiscalYearStartMonth: 7,
        logoAttachmentId: OTHER_ORG_ID,
      }),
    (error) => error instanceof NotFoundError && /Logo attachment/.test(error.message),
  )
})

test('create rejects a duplicate registration number', async () => {
  const { service } = serviceWith({
    organization: [organisationRow({ isActive: false, registrationNumber: 'REG-001' })],
  })

  await assert.rejects(
    () =>
      service.create({
        legalName: 'Systems Limited',
        displayName: 'Systems',
        registrationNumber: 'REG-001',
        defaultCurrency: 'PKR',
        timezone: 'Asia/Karachi',
        fiscalYearStartMonth: 7,
      }),
    (error) => error instanceof ConflictError && /Registration number/.test(error.message),
  )
})

test('update refuses to activate a second organisation', async () => {
  const { service } = serviceWith({
    organization: [
      organisationRow(),
      organisationRow({ id: OTHER_ORG_ID, registrationNumber: 'REG-002', isActive: false }),
    ],
  })

  await assert.rejects(
    () => service.update(OTHER_ORG_ID, { isActive: true }),
    (error) => error instanceof ConflictError && /Another organisation/.test(error.message),
  )
})

test('update allows deactivating the active organisation', async () => {
  const { service } = serviceWith({ organization: [organisationRow()] })

  const updated = await service.update(ORG_ID, { isActive: false })

  assert.equal(updated.isActive, false)
})

test('update throws 404 for an unknown organisation', async () => {
  const { service } = serviceWith()

  await assert.rejects(() => service.update(OTHER_ORG_ID, { displayName: 'X' }), NotFoundError)
})

test('create and update run inside a transaction', async () => {
  const { db, service } = serviceWith()

  const created = await service.create({
    legalName: 'Systems Limited',
    displayName: 'Systems',
    defaultCurrency: 'PKR',
    timezone: 'Asia/Karachi',
    fiscalYearStartMonth: 7,
  })

  await service.update(created.id, { displayName: 'Systems Ltd' })

  assert.equal(db.transactionCount, 2)
})
