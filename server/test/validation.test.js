import assert from 'node:assert/strict'
import test from 'node:test'
import { ValidationError } from '../src/utils/AppError.js'
import {
  parseIdParam,
  parseListQuery,
  parseSortQuery,
  validatePayload,
} from '../src/validation/common.js'
import { validateBranchCreate } from '../src/validation/branch.validation.js'
import { validateDesignationCreate } from '../src/validation/designation.validation.js'
import {
  validateOrganisationCreate,
  validateOrganisationUpdate,
} from '../src/validation/organisation.validation.js'
import {
  validatePositionCreate,
  validatePositionUpdate,
} from '../src/validation/position.validation.js'

const UUID = '11111111-1111-4111-8111-111111111111'

function detailsOf(run) {
  try {
    run()
  } catch (error) {
    assert.ok(error instanceof ValidationError, `expected ValidationError, got ${error}`)
    return error.details
  }
  assert.fail('expected a ValidationError')
}

test('validatePayload trims strings and returns only provided fields', () => {
  const values = validatePayload(
    { code: '  HQ  ', name: 'Head Office' },
    { code: { type: 'string', required: true, max: 24 }, name: { type: 'string', max: 120 } },
  )

  assert.deepEqual(values, { code: 'HQ', name: 'Head Office' })
})

test('validatePayload rejects unknown fields instead of ignoring them', () => {
  const details = detailsOf(() =>
    validatePayload({ code: 'HQ', taxIdentifier: 'secret' }, { code: { type: 'string' } }),
  )

  assert.deepEqual(details, [{ field: 'taxIdentifier', message: 'is not a writable field' }])
})

test('validatePayload reports every missing required field at once', () => {
  const details = detailsOf(() =>
    validatePayload(
      {},
      { code: { type: 'string', required: true }, name: { type: 'string', required: true } },
    ),
  )

  assert.deepEqual(
    details.map((entry) => entry.field).sort(),
    ['code', 'name'],
  )
})

test('validatePayload enforces column length limits', () => {
  const details = detailsOf(() =>
    validatePayload({ code: 'X'.repeat(25) }, { code: { type: 'string', max: 24 } }),
  )

  assert.equal(details[0].message, 'must be at most 24 characters')
})

test('validatePayload enforces enum membership', () => {
  const details = detailsOf(() =>
    validatePayload(
      { branchType: 'MOON_BASE' },
      { branchType: { type: 'enum', values: ['HEAD_OFFICE', 'PLANT'] } },
    ),
  )

  assert.match(details[0].message, /must be one of/)
})

test('validatePayload rejects a malformed UUID', () => {
  const details = detailsOf(() =>
    validatePayload({ branchId: 'not-a-uuid' }, { branchId: { type: 'uuid' } }),
  )

  assert.equal(details[0].message, 'must be a UUID')
})

test('validatePayload accepts null only for nullable fields', () => {
  assert.deepEqual(
    validatePayload({ parentLocationId: null }, { parentLocationId: { type: 'uuid', nullable: true } }),
    { parentLocationId: null },
  )

  const details = detailsOf(() =>
    validatePayload({ code: null }, { code: { type: 'string' } }),
  )

  assert.equal(details[0].message, 'must not be null')
})

test('validatePayload in partial mode relaxes only the required check', () => {
  assert.deepEqual(
    validatePayload({ name: 'Renamed' }, { code: { type: 'string', required: true }, name: { type: 'string' } }, { partial: true }),
    { name: 'Renamed' },
  )
})

test('validatePayload rejects a non-object body', () => {
  assert.throws(
    () => validatePayload('nope', {}),
    (error) => error instanceof ValidationError && /JSON object/.test(error.message),
  )
})

test('organisation create requires the columns that have no database default', () => {
  const details = detailsOf(() => validateOrganisationCreate({ legalName: 'Systems Limited' }))

  assert.deepEqual(
    details.map((entry) => entry.field).sort(),
    ['defaultCurrency', 'displayName', 'fiscalYearStartMonth', 'timezone'],
  )
})

test('organisation validation rejects a write to the encrypted tax identifier', () => {
  for (const run of [validateOrganisationCreate, validateOrganisationUpdate]) {
    const details = detailsOf(() =>
      run({
        legalName: 'Systems Limited',
        displayName: 'Systems',
        defaultCurrency: 'PKR',
        timezone: 'Asia/Karachi',
        fiscalYearStartMonth: 7,
        taxIdentifier: '1234567890',
      }),
    )

    assert.equal(details[0].field, 'taxIdentifier')
    assert.match(details[0].message, /encryption service/)
  }
})

test('organisation validation bounds the fiscal year month and currency', () => {
  const base = {
    legalName: 'Systems Limited',
    displayName: 'Systems',
    defaultCurrency: 'PKR',
    timezone: 'Asia/Karachi',
    fiscalYearStartMonth: 7,
  }

  assert.deepEqual(validateOrganisationCreate(base).fiscalYearStartMonth, 7)

  assert.equal(
    detailsOf(() => validateOrganisationCreate({ ...base, fiscalYearStartMonth: 13 }))[0].message,
    'must be an integer between 1 and 12',
  )

  assert.match(
    detailsOf(() => validateOrganisationCreate({ ...base, defaultCurrency: 'rupees' }))[0].message,
    /ISO 4217/,
  )
})

test('branch validation requires an organisation and a known branch type', () => {
  const details = detailsOf(() =>
    validateBranchCreate({ organizationId: UUID, code: 'HQ', name: 'Head Office', branchType: 'MOON' }),
  )

  assert.equal(details.length, 1)
  assert.equal(details[0].field, 'branchType')
})

test('position validation keeps isApproved read-only', () => {
  const details = detailsOf(() =>
    validatePositionCreate({
      departmentId: UUID,
      designationId: UUID,
      code: 'POS-1',
      isApproved: true,
    }),
  )

  assert.equal(details[0].field, 'isApproved')
  assert.match(details[0].message, /approval workflow/)

  assert.deepEqual(validatePositionUpdate({ isActive: false }), { isActive: false })
})

test('designation validation requires an integer grade level', () => {
  const details = detailsOf(() =>
    validateDesignationCreate({
      code: 'ENG',
      title: 'Engineer',
      gradeLevel: 2.5,
      jobFamily: 'TECHNICAL',
    }),
  )

  assert.equal(details[0].field, 'gradeLevel')
  assert.equal(details[0].message, 'must be an integer')
})

test('parseListQuery applies defaults and derives skip/take', () => {
  assert.deepEqual(parseListQuery({}), {
    page: 1,
    pageSize: 20,
    skip: 0,
    take: 20,
    filters: {},
  })

  assert.deepEqual(parseListQuery({ page: '3', pageSize: '10' }), {
    page: 3,
    pageSize: 10,
    skip: 20,
    take: 10,
    filters: {},
  })
})

test('parseListQuery rejects an out-of-range page size and a bad page', () => {
  assert.equal(detailsOf(() => parseListQuery({ pageSize: '500' }))[0].field, 'pageSize')
  assert.equal(detailsOf(() => parseListQuery({ page: '0' }))[0].field, 'page')
  assert.equal(detailsOf(() => parseListQuery({ page: 'abc' }))[0].field, 'page')
})

test('parseListQuery coerces declared filters and ignores unknown parameters', () => {
  const parsed = parseListQuery(
    { isActive: 'false', branchType: 'PLANT', q: '  hq  ', sort: 'name', page: '1' },
    {
      filters: {
        isActive: { type: 'boolean' },
        branchType: { type: 'enum', values: ['PLANT', 'HEAD_OFFICE'] },
        q: { type: 'string', max: 120 },
      },
    },
  )

  assert.deepEqual(parsed.filters, { isActive: false, branchType: 'PLANT', q: 'hq' })
})

test('parseListQuery rejects an invalid filter value', () => {
  const details = detailsOf(() =>
    parseListQuery({ isActive: 'yes' }, { filters: { isActive: { type: 'boolean' } } }),
  )

  assert.equal(details[0].message, 'must be "true" or "false"')
})

test('parseListQuery rejects a repeated filter parameter', () => {
  const details = detailsOf(() =>
    parseListQuery({ isActive: ['true', 'false'] }, { filters: { isActive: { type: 'boolean' } } }),
  )

  assert.equal(details[0].message, 'must be a single value')
})

test('parseIdParam rejects a non-UUID path parameter', () => {
  assert.equal(parseIdParam(UUID), UUID)
  assert.equal(detailsOf(() => parseIdParam('42'))[0].field, 'id')
})

test('the date rule accepts a calendar date and returns UTC midnight', () => {
  const values = validatePayload({ hired: '2026-02-28' }, { hired: { type: 'date', required: true } })

  assert.ok(values.hired instanceof Date)
  assert.equal(values.hired.toISOString(), '2026-02-28T00:00:00.000Z')
})

test('the date rule rejects a day that does not exist in the calendar', () => {
  const details = detailsOf(() =>
    validatePayload({ hired: '2026-02-30' }, { hired: { type: 'date', required: true } }),
  )

  assert.equal(details[0].message, 'is not a valid calendar date')
  assert.equal(
    detailsOf(() => validatePayload({ hired: '2026-1-5' }, { hired: { type: 'date' } }))[0].message,
    'must be a date string in YYYY-MM-DD format',
  )
  assert.equal(
    detailsOf(() => validatePayload({ hired: 20260105 }, { hired: { type: 'date' } }))[0].message,
    'must be a date string in YYYY-MM-DD format',
  )
})

test('parseSortQuery returns the default when nothing is asked for', () => {
  assert.deepEqual(parseSortQuery({}, { fields: ['a', 'b'], defaultField: 'a' }), { a: 'asc' })
  assert.deepEqual(
    parseSortQuery({}, { fields: ['a', 'b'], defaultField: 'b', defaultOrder: 'desc' }),
    { b: 'desc' },
  )
})

test('parseSortQuery accepts only an allowlisted field and a real direction', () => {
  assert.deepEqual(
    parseSortQuery({ sort: 'b', order: 'desc' }, { fields: ['a', 'b'], defaultField: 'a' }),
    { b: 'desc' },
  )

  assert.equal(
    detailsOf(() => parseSortQuery({ sort: 'c' }, { fields: ['a', 'b'], defaultField: 'a' }))[0].field,
    'sort',
  )
  assert.equal(
    detailsOf(() => parseSortQuery({ order: 'up' }, { fields: ['a'], defaultField: 'a' }))[0].field,
    'order',
  )
})
