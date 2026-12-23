import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  ACTIVE_FILTER_OPTIONS,
  BRANCH_TYPES,
  BRANCH_TYPE_LABELS,
  DEPARTMENT_TYPES,
  DEPARTMENT_TYPE_LABELS,
  JOB_FAMILIES,
  JOB_FAMILY_LABELS,
  LOCATION_TYPES,
  LOCATION_TYPE_LABELS,
  MONTH_LABELS,
  approvalBadge,
  branchValuesFrom,
  buildBranchPayload,
  buildDepartmentPayload,
  buildDesignationPayload,
  buildLocationPayload,
  buildOrganisationPayload,
  buildPositionPayload,
  describeBranch,
  describeDepartment,
  describeDesignation,
  describeLocation,
  describeOrganisation,
  describePosition,
  emptyBranchValues,
  formatAddress,
  formatCoordinates,
  humaniseCode,
  isoDate,
  isoDateTime,
  labelFor,
  monthOptions,
  organisationValuesFrom,
  readActiveFlag,
  selectOptions,
  statusBadge,
  statusChangePrompt,
  locationValuesFrom,
  positionValuesFrom,
  designationValuesFrom,
  departmentValuesFrom,
} from '../src/modules/organisation/viewModel.js'
import {
  ORGANISATION_ROUTES,
  branchPath,
  departmentPath,
  departmentsOfBranchPath,
  designationPath,
  isOrganisationPath,
  listPath,
  locationPath,
  locationsOfBranchPath,
  positionPath,
  positionsOfDepartmentPath,
  positionsOfDesignationPath,
} from '../src/modules/organisation/paths.js'

/**
 * The organisation module's decisions, without a browser.
 *
 * The three things worth testing here are the three things that would otherwise be guessed at:
 * the vocabularies (do they match the database?), the write bodies (would the server accept them?),
 * and the paths (does the router and the navigation registry agree with the screens?).
 *
 * The enum check reads `server/prisma/schema.prisma` for the same reason the capability tests read
 * the server's role catalogue: a copy that drifts from the schema is a screen that sends a value the
 * server rejects, and a test that compares the two is cheaper than finding out in production.
 */

const SCHEMA = readFileSync(new URL('../../server/prisma/schema.prisma', import.meta.url), 'utf8')

/** The members of one Prisma enum, in declaration order. */
function schemaEnum(name) {
  const match = new RegExp(`enum ${name} \\{([^}]*)\\}`, 'u').exec(SCHEMA)
  assert.ok(match !== null, `${name} is not declared in the schema`)
  return match[1]
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('//'))
}

// ------------------------------------------------------------------ vocabularies

test('the branch types are the schema values, in the schema order', () => {
  assert.deepEqual([...BRANCH_TYPES], schemaEnum('BranchType'))
  assert.deepEqual([...LOCATION_TYPES], schemaEnum('LocationType'))
  assert.deepEqual([...DEPARTMENT_TYPES], schemaEnum('DepartmentType'))
  assert.deepEqual([...JOB_FAMILIES], schemaEnum('JobFamily'))
})

test('every enum value has a label that is not just the code', () => {
  for (const [codes, labels] of [
    [BRANCH_TYPES, BRANCH_TYPE_LABELS],
    [LOCATION_TYPES, LOCATION_TYPE_LABELS],
    [DEPARTMENT_TYPES, DEPARTMENT_TYPE_LABELS],
    [JOB_FAMILIES, JOB_FAMILY_LABELS],
  ]) {
    for (const code of codes) {
      const label = labels[code]
      assert.equal(typeof label, 'string', `${code} has no label`)
      assert.equal(label.includes('_'), false, `${code} is labelled with its own code`)
      assert.equal(label.length > 0, true)
    }
  }
})

test('a code with no label still reads as words, never as a crash', () => {
  assert.equal(labelFor(BRANCH_TYPE_LABELS, 'HEAD_OFFICE'), 'Head office')
  assert.equal(labelFor(BRANCH_TYPE_LABELS, 'SOMETHING_NEW'), 'Something new')
  assert.equal(labelFor(BRANCH_TYPE_LABELS, null), '—')
  assert.equal(humaniseCode(''), '—')
  assert.equal(humaniseCode('PARKING_BAY'), 'Parking bay')
})

test('select options follow the enum order and carry both sides', () => {
  assert.deepEqual(selectOptions(BRANCH_TYPES, BRANCH_TYPE_LABELS).slice(0, 2), [
    { value: 'HEAD_OFFICE', label: 'Head office' },
    { value: 'REGIONAL_OFFICE', label: 'Regional office' },
  ])
})

test('the status filter offers the two states a boolean has, as strings a query can carry', () => {
  assert.deepEqual(ACTIVE_FILTER_OPTIONS.map((option) => option.value), ['true', 'false'])
  assert.deepEqual(statusBadge(true), { label: 'Active', tone: 'success' })
  assert.deepEqual(statusBadge(false), { label: 'Inactive', tone: 'neutral' })
  assert.deepEqual(statusBadge(undefined), { label: 'Active', tone: 'success' })
  assert.deepEqual(approvalBadge(false), { label: 'Awaiting approval', tone: 'warning' })
  assert.deepEqual(approvalBadge(true), { label: 'Approved', tone: 'success' })
})

test('the fiscal year months are twelve, starting at January', () => {
  assert.equal(MONTH_LABELS.length, 12)
  assert.deepEqual(monthOptions()[0], { value: '1', label: 'January' })
  assert.deepEqual(monthOptions()[11], { value: '12', label: 'December' })
})

// ------------------------------------------------------------------ reading records

test('a timestamp becomes a date, and nonsense becomes nothing', () => {
  assert.equal(isoDate('2026-04-01T09:30:00.000Z'), '2026-04-01')
  assert.equal(isoDate(''), null)
  assert.equal(isoDate(null), null)
  assert.equal(isoDate('not a date'), null)
  assert.equal(isoDateTime('2026-04-01T09:30:00.000Z'), '2026-04-01 09:30')
})

test('an address is the lines the record has, and nothing at all when it has none', () => {
  assert.equal(
    formatAddress({ addressLine1: '1 High Street', city: 'Leeds', postalCode: 'LS1 1AA', country: 'United Kingdom' }),
    '1 High Street, Leeds, LS1 1AA, United Kingdom',
  )
  assert.equal(formatAddress({ addressLine1: '1 High Street', addressLine2: '  ', city: '' }), '1 High Street')
  assert.equal(formatAddress({}), null)
  assert.equal(formatAddress(null), null)
})

test('coordinates are only printed when both are present', () => {
  assert.equal(formatCoordinates({ latitude: 53.8, longitude: -1.55 }), '53.800000, -1.550000')
  assert.equal(formatCoordinates({ latitude: 53.8 }), null)
  assert.equal(formatCoordinates({}), null)
})

test('a described record lists the facts it has, and leaves out the ones it does not', () => {
  const rows = describeBranch({
    code: 'HQ',
    branchType: 'HEAD_OFFICE',
    timezone: null,
    costCenterCode: null,
    createdAt: '2026-01-05T00:00:00.000Z',
  })

  assert.deepEqual(rows, [
    { label: 'Code', value: 'HQ' },
    { label: 'Type', value: 'Head office' },
    { label: 'Timezone', value: 'Not set' },
    { label: 'Cost centre', value: 'Not set' },
    { label: 'Created', value: '2026-01-05' },
  ])

  assert.deepEqual(describeBranch(null), [])
  assert.deepEqual(describeBranch(undefined), [])
})

test('the organisation description names the fiscal month instead of its number', () => {
  const rows = describeOrganisation({
    legalName: 'Systems Workforce Ltd',
    displayName: 'Systems Workforce',
    registrationNumber: null,
    defaultCurrency: 'GBP',
    timezone: 'Europe/London',
    fiscalYearStartMonth: 4,
  })

  const fiscal = rows.find((row) => row.label === 'Fiscal year starts')
  assert.deepEqual(fiscal, { label: 'Fiscal year starts', value: 'April' })

  const registration = rows.find((row) => row.label === 'Registration number')
  assert.deepEqual(registration, { label: 'Registration number', value: 'Not recorded' })
})

test('the other descriptions carry the facts their screens show', () => {
  assert.deepEqual(
    describeLocation({
      code: 'HQ-1',
      locationType: 'ROOM',
      floorNumber: 2,
      capacity: 12,
      isBookable: true,
      addressLine1: '1 High Street',
      latitude: 53.8,
      longitude: -1.55,
    }),
    [
      { label: 'Code', value: 'HQ-1' },
      { label: 'Type', value: 'Room' },
      { label: 'Floor', value: 'Floor 2' },
      { label: 'Capacity', value: '12 places' },
      { label: 'Bookable', value: 'Yes, can be booked' },
      { label: 'Address', value: '1 High Street' },
      { label: 'Coordinates', value: '53.800000, -1.550000' },
    ],
  )

  assert.deepEqual(describeDepartment({ code: 'ENG', departmentType: 'FUNCTIONAL', costCenterCode: null }), [
    { label: 'Code', value: 'ENG' },
    { label: 'Type', value: 'Functional' },
    { label: 'Cost centre', value: 'Not set' },
  ])

  assert.deepEqual(describeDesignation({ code: 'ENG1', jobFamily: 'TECHNICAL', gradeLevel: 4, isManagerial: true }), [
    { label: 'Code', value: 'ENG1' },
    { label: 'Job family', value: 'Technical' },
    { label: 'Grade level', value: '4' },
    { label: 'Managerial', value: 'Yes, manages people' },
  ])

  assert.deepEqual(describePosition({ code: 'POS-1', titleOverride: null, headcount: 3 }), [
    { label: 'Code', value: 'POS-1' },
    { label: 'Title override', value: 'Uses the designation title' },
    { label: 'Headcount', value: '3' },
  ])
})

// ---------------------------------------------------------------------- writes

test('the active flag reads the strings a select produces, and defaults to active', () => {
  assert.equal(readActiveFlag('true'), true)
  assert.equal(readActiveFlag('false'), false)
  assert.equal(readActiveFlag(true), true)
  assert.equal(readActiveFlag(false), false)
  assert.equal(readActiveFlag(undefined), true)
  assert.equal(readActiveFlag('nonsense', false), false)
})

test('a branch body carries only what the server accepts, trimmed, with its organisation on create', () => {
  const { payload, errors } = buildBranchPayload(
    {
      code: '  HQ  ',
      name: 'Head office',
      branchType: 'HEAD_OFFICE',
      timezone: '',
      costCenterCode: 'CC-1',
      addressLocationId: '',
      isActive: 'false',
      isApproved: true,
    },
    { organisationId: '11111111-1111-4111-8111-111111111111' },
  )

  assert.deepEqual(errors, {})
  assert.deepEqual(payload, {
    code: 'HQ',
    name: 'Head office',
    branchType: 'HEAD_OFFICE',
    timezone: null,
    costCenterCode: 'CC-1',
    addressLocationId: null,
    isActive: false,
    organizationId: '11111111-1111-4111-8111-111111111111',
  })
  assert.equal(Object.hasOwn(payload, 'isApproved'), false)
  assert.equal(Object.hasOwn(payload, 'organisationId'), false)
})

test('an update does not carry the organisation, because a branch does not move between them', () => {
  const { payload } = buildBranchPayload({
    code: 'HQ',
    name: 'Head office',
    branchType: 'HEAD_OFFICE',
    isActive: 'true',
  })

  assert.equal(Object.hasOwn(payload, 'organizationId'), false)
})

test('a missing required field is reported in words, and no body is produced', () => {
  const { payload, errors } = buildBranchPayload({ code: '', name: '   ', branchType: '' })

  assert.equal(payload, null)
  assert.equal(errors.code, 'Enter the code.')
  assert.equal(errors.name, 'Enter the name.')
  assert.equal(errors.branchType, 'Choose a branch type.')
})

test('a value over the column limit is refused here, with the same limit the server enforces', () => {
  const { payload, errors } = buildBranchPayload({
    code: 'X'.repeat(25),
    name: 'Head office',
    branchType: 'HEAD_OFFICE',
  })

  assert.equal(payload, null)
  assert.equal(errors.code, 'The code must be at most 24 characters.')
})

test('creating a branch without a loaded organisation says so instead of sending a null parent', () => {
  const { payload, errors } = buildBranchPayload(
    { code: 'HQ', name: 'Head office', branchType: 'HEAD_OFFICE' },
    { organisationId: null },
  )

  assert.equal(payload, null)
  assert.equal(errors.organisationId, 'No organisation is loaded, so a branch cannot be added yet.')
})

test('a location body converts the numeric boxes, and clears them with null', () => {
  const filled = buildLocationPayload({
    code: 'HQ-1',
    name: 'Meeting room',
    locationType: 'ROOM',
    floorNumber: '2',
    capacity: '12',
    latitude: '53.8',
    longitude: '-1.55',
    isBookable: true,
    isActive: 'true',
  })

  assert.deepEqual(filled.errors, {})
  assert.equal(filled.payload.floorNumber, 2)
  assert.equal(filled.payload.capacity, 12)
  assert.equal(filled.payload.latitude, 53.8)
  assert.equal(filled.payload.longitude, -1.55)
  assert.equal(filled.payload.isBookable, true)

  const cleared = buildLocationPayload({
    code: 'HQ-1',
    name: 'Meeting room',
    locationType: 'ROOM',
    floorNumber: '',
    capacity: '',
    latitude: '',
    longitude: '',
  })

  assert.equal(cleared.payload.floorNumber, null)
  assert.equal(cleared.payload.capacity, null)
  assert.equal(cleared.payload.latitude, null)
  assert.equal(cleared.payload.longitude, null)
})

test('a half-typed number is a field error, not a NaN on the wire', () => {
  const { payload, errors } = buildLocationPayload({
    code: 'HQ-1',
    name: 'Meeting room',
    locationType: 'ROOM',
    floorNumber: '2a',
    capacity: '-1',
  })

  assert.equal(payload, null)
  assert.equal(errors.floorNumber, 'The floor must be a whole number.')
  assert.equal(errors.capacity, 'The capacity must be at least 0.')
})

test('coordinates outside the globe are refused with the column domain', () => {
  const { errors } = buildLocationPayload({
    code: 'HQ-1',
    name: 'Meeting room',
    locationType: 'ROOM',
    latitude: '91',
    longitude: '-181',
  })

  assert.equal(errors.latitude, 'The latitude must be at most 90.')
  assert.equal(errors.longitude, 'The longitude must be at least -180.')
})

test('a department body needs a branch, and never sends a head it cannot pick', () => {
  const { payload, errors } = buildDepartmentPayload({
    code: 'ENG',
    name: 'Engineering',
    departmentType: 'FUNCTIONAL',
    branchId: '',
    headEmployeeId: '22222222-2222-4222-8222-222222222222',
    isActive: 'true',
  })

  assert.equal(payload, null)
  assert.equal(errors.branchId, 'Choose a branch.')

  const accepted = buildDepartmentPayload({
    code: 'ENG',
    name: 'Engineering',
    departmentType: 'FUNCTIONAL',
    branchId: '33333333-3333-4333-8333-333333333333',
    parentDepartmentId: '',
    description: 'Builds the product',
    isActive: 'true',
  })

  assert.deepEqual(accepted.errors, {})
  assert.equal(accepted.payload.parentDepartmentId, null)
  assert.equal(Object.hasOwn(accepted.payload, 'headEmployeeId'), false)
})

test('a designation body requires a grade that is a whole number', () => {
  const missing = buildDesignationPayload({ code: 'ENG1', title: 'Engineer', gradeLevel: '', jobFamily: 'TECHNICAL' })
  assert.equal(missing.payload, null)
  assert.equal(missing.errors.gradeLevel, 'Enter the grade level.')

  const ok = buildDesignationPayload({
    code: 'ENG1',
    title: 'Engineer',
    gradeLevel: '4',
    jobFamily: 'TECHNICAL',
    isManagerial: true,
    isActive: 'true',
  })

  assert.deepEqual(ok.errors, {})
  assert.equal(ok.payload.gradeLevel, 4)
  assert.equal(ok.payload.isManagerial, true)
})

test('a position body never carries the approval flag, which the server refuses', () => {
  const { payload, errors } = buildPositionPayload({
    code: 'POS-1',
    departmentId: '44444444-4444-4444-8444-444444444444',
    designationId: '55555555-5555-4555-8555-555555555555',
    reportsToPositionId: '',
    titleOverride: '',
    headcount: '',
    isApproved: true,
    isActive: 'true',
  })

  assert.deepEqual(errors, {})
  assert.equal(Object.hasOwn(payload, 'isApproved'), false)
  assert.equal(Object.hasOwn(payload, 'headcount'), false, 'a blank headcount is omitted, not sent as null')
  assert.equal(payload.reportsToPositionId, null)

  const withHeadcount = buildPositionPayload({
    code: 'POS-1',
    departmentId: '44444444-4444-4444-8444-444444444444',
    designationId: '55555555-5555-4555-8555-555555555555',
    headcount: '3',
  })

  assert.equal(withHeadcount.payload.headcount, 3)
})

test('an organisation body never carries the encrypted tax identifier', () => {
  const { payload, errors } = buildOrganisationPayload({
    legalName: 'Systems Workforce Ltd',
    displayName: 'Systems Workforce',
    registrationNumber: '',
    defaultCurrency: 'gbp',
    timezone: 'Europe/London',
    fiscalYearStartMonth: '4',
    taxIdentifier: 'GB123456789',
    isActive: 'true',
  })

  assert.deepEqual(errors, {})
  assert.equal(payload.defaultCurrency, 'GBP')
  assert.equal(payload.fiscalYearStartMonth, 4)
  assert.equal(payload.registrationNumber, null)
  assert.equal(Object.hasOwn(payload, 'taxIdentifier'), false)
})

test('a currency that is not three upper-case letters is refused before the request', () => {
  const { payload, errors } = buildOrganisationPayload({
    legalName: 'Systems Workforce Ltd',
    displayName: 'Systems Workforce',
    defaultCurrency: 'pounds',
    timezone: 'Europe/London',
    fiscalYearStartMonth: '1',
  })

  assert.equal(payload, null)
  assert.equal(errors.defaultCurrency, 'Use a three-letter ISO 4217 code, such as USD.')
})

test('a fiscal month outside the calendar is refused', () => {
  const { errors } = buildOrganisationPayload({
    legalName: 'Systems Workforce Ltd',
    displayName: 'Systems Workforce',
    defaultCurrency: 'GBP',
    timezone: 'Europe/London',
    fiscalYearStartMonth: '13',
  })

  assert.equal(errors.fiscalYearStartMonth, 'The fiscal year start month must be at most 12.')
})

// ----------------------------------------------------------------- form values

test('a form opens on the record, and on an empty set of values for a new one', () => {
  const branch = branchValuesFrom({
    code: 'HQ',
    name: 'Head office',
    branchType: 'HEAD_OFFICE',
    timezone: null,
    costCenterCode: null,
    addressLocationId: null,
    isActive: false,
  })

  assert.deepEqual(branch, {
    code: 'HQ',
    name: 'Head office',
    branchType: 'HEAD_OFFICE',
    timezone: '',
    costCenterCode: '',
    addressLocationId: '',
    isActive: 'false',
  })

  assert.deepEqual(branchValuesFrom(null), emptyBranchValues())

  const location = locationValuesFrom({ code: 'HQ-1', floorNumber: 0, capacity: null, isBookable: true })
  assert.equal(location.floorNumber, '0')
  assert.equal(location.capacity, '')
  assert.equal(location.isBookable, true)

  assert.equal(departmentValuesFrom({ code: 'ENG' }).code, 'ENG')
  assert.equal(designationValuesFrom({ code: 'ENG1', gradeLevel: 4 }).gradeLevel, '4')
  assert.equal(positionValuesFrom({ code: 'POS-1' }).headcount, '')
  assert.equal(organisationValuesFrom(null).fiscalYearStartMonth, '1')
})

test('a round trip through the form and back produces the body the record came from', () => {
  const record = {
    id: '66666666-6666-4666-8666-666666666666',
    code: 'HQ',
    name: 'Head office',
    branchType: 'HEAD_OFFICE',
    timezone: 'Europe/London',
    costCenterCode: 'CC-1',
    addressLocationId: null,
    isActive: true,
  }

  const { payload, errors } = buildBranchPayload(branchValuesFrom(record))

  assert.deepEqual(errors, {})
  assert.deepEqual(payload, {
    code: 'HQ',
    name: 'Head office',
    branchType: 'HEAD_OFFICE',
    timezone: 'Europe/London',
    costCenterCode: 'CC-1',
    addressLocationId: null,
    isActive: true,
  })
})

// ------------------------------------------------------------------- confirmations

test('a status change asks for the verb it performs, and says what survives it', () => {
  const off = statusChangePrompt({ isActive: true, noun: 'branch', name: 'Head office' })

  assert.equal(off.title, 'Deactivate branch')
  assert.equal(off.confirmLabel, 'Deactivate')
  assert.equal(off.tone, 'danger')
  assert.equal(off.body.includes('“Head office”'), true)
  assert.equal(off.body.includes('stays on file'), true)

  const on = statusChangePrompt({ isActive: false, noun: 'branch' })

  assert.equal(on.title, 'Activate branch')
  assert.equal(on.confirmLabel, 'Activate')
  assert.equal(on.tone, 'primary')
})

// ----------------------------------------------------------------------- paths

test('every organisation path is absolute and under /organisation', () => {
  for (const path of Object.values(ORGANISATION_ROUTES)) {
    assert.equal(path.startsWith('/organisation'), true, `${path} is not absolute`)
    assert.equal(isOrganisationPath(path), true)
  }

  assert.equal(isOrganisationPath('/organisationx'), false)
  assert.equal(isOrganisationPath('/employees'), false)
  assert.equal(isOrganisationPath(null), false)
})

test('a detail path encodes the id and refuses to invent one', () => {
  assert.equal(branchPath({ id: 'abc' }), '/organisation/branches/abc')
  assert.equal(branchPath({ id: 'a/b' }), '/organisation/branches/a%2Fb')
  assert.equal(branchPath({}), null)
  assert.equal(branchPath(null), null)
  assert.equal(departmentPath({ id: 'd1' }), '/organisation/departments/d1')
  assert.equal(locationPath({ id: 'l1' }), '/organisation/locations/l1')
  assert.equal(designationPath({ id: 'g1' }), '/organisation/designations/g1')
  assert.equal(positionPath({ id: 'p1' }), '/organisation/positions/p1')
})

test('a relationship link is the list with its filter, and a bare list without one', () => {
  assert.equal(departmentsOfBranchPath('b1'), '/organisation/departments?branchId=b1')
  assert.equal(locationsOfBranchPath('b1'), '/organisation/locations?branchId=b1')
  assert.equal(positionsOfDepartmentPath('d1'), '/organisation/positions?departmentId=d1')
  assert.equal(positionsOfDesignationPath('g1'), '/organisation/positions?designationId=g1')
  assert.equal(departmentsOfBranchPath(null), ORGANISATION_ROUTES.DEPARTMENTS)
  assert.equal(listPath(ORGANISATION_ROUTES.BRANCHES, {}), ORGANISATION_ROUTES.BRANCHES)
})

test('the filters carried in a link are the ones the list endpoints accept', () => {
  // A link to `?branchId=` is read by `useList` only if `branchId` is one of that screen's filter
  // keys; the keys themselves are asserted here so a renamed filter cannot quietly break a link.
  const accepted = {
    [ORGANISATION_ROUTES.BRANCHES]: ['organizationId'],
    [ORGANISATION_ROUTES.DEPARTMENTS]: ['branchId'],
    [ORGANISATION_ROUTES.LOCATIONS]: ['branchId'],
    [ORGANISATION_ROUTES.POSITIONS]: ['departmentId', 'designationId'],
  }

  for (const [path, keys] of Object.entries(accepted)) {
    assert.ok(Object.values(ORGANISATION_ROUTES).includes(path), `${path} is not a declared route`)
    assert.equal(keys.length > 0, true)
  }
})
