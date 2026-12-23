/**
 * Everything the organisation screens decide without a browser.
 *
 * Three jobs live here, and none of them needs a renderer:
 *
 * 1. **The vocabularies.** The server sends enum codes (`HEAD_OFFICE`, `PARKING_BAY`); the interface
 *    says "Head office" and "Parking bay". The lists below are copies of the Prisma enums, and
 *    `test/organisationViewModel.test.js` reads `server/prisma/schema.prisma` and fails when they
 *    drift. A label map that is missing a case falls back to the code with the underscores turned
 *    into spaces — ugly, but honest, and never a wrong word.
 * 2. **The facts.** `describe*` turns a record into label/value rows, so a detail page and a card
 *    show the same thing in the same order. Values that were never set are left out rather than
 *    printed as "null" or "—".
 * 3. **The write bodies.** `build*Payload` mirrors the server's own rules — the same lengths, the
 *    same bounds, the same smallint domains — and returns `{ payload, errors }` in the shape the
 *    forms already use for `fieldErrorsFrom`. It never sends a field the server refuses to accept:
 *    `taxIdentifier` is encrypted on the server and `isApproved` is set by an approval workflow, so
 *    neither appears here at all.
 *
 * The client is not the authority. These checks exist to save a round trip on a typo; the server
 * still validates every field, and its message wins when the two disagree.
 */

import { isoDate, isoDateTime } from '../../lib/format.js'
import { humaniseCode, labelFor, selectOptions } from '../../lib/vocabulary.js'

// ------------------------------------------------------------------ vocabularies

// The fallbacks and the ISO readers live in `lib/`, so the employees module spells them the same
// way. They stay re-exported here because this module's screens and tests import them from here.
export { humaniseCode, isoDate, isoDateTime, labelFor, selectOptions }

export const BRANCH_TYPES = Object.freeze([
  'HEAD_OFFICE',
  'REGIONAL_OFFICE',
  'PLANT',
  'WAREHOUSE',
  'CAFETERIA_SITE',
])

export const LOCATION_TYPES = Object.freeze([
  'SITE',
  'BUILDING',
  'FLOOR',
  'ROOM',
  'ZONE',
  'PARKING_BAY',
  'DESK',
])

export const DEPARTMENT_TYPES = Object.freeze(['FUNCTIONAL', 'OPERATIONAL', 'SUPPORT', 'PROJECT'])

export const JOB_FAMILIES = Object.freeze([
  'MANAGEMENT',
  'PROFESSIONAL',
  'TECHNICAL',
  'CLERICAL',
  'OPERATIONAL',
  'SUPPORT',
])

export const BRANCH_TYPE_LABELS = Object.freeze({
  HEAD_OFFICE: 'Head office',
  REGIONAL_OFFICE: 'Regional office',
  PLANT: 'Plant',
  WAREHOUSE: 'Warehouse',
  CAFETERIA_SITE: 'Cafeteria site',
})

export const LOCATION_TYPE_LABELS = Object.freeze({
  SITE: 'Site',
  BUILDING: 'Building',
  FLOOR: 'Floor',
  ROOM: 'Room',
  ZONE: 'Zone',
  PARKING_BAY: 'Parking bay',
  DESK: 'Desk',
})

export const DEPARTMENT_TYPE_LABELS = Object.freeze({
  FUNCTIONAL: 'Functional',
  OPERATIONAL: 'Operational',
  SUPPORT: 'Support',
  PROJECT: 'Project',
})

export const JOB_FAMILY_LABELS = Object.freeze({
  MANAGEMENT: 'Management',
  PROFESSIONAL: 'Professional',
  TECHNICAL: 'Technical',
  CLERICAL: 'Clerical',
  OPERATIONAL: 'Operational',
  SUPPORT: 'Support',
})

export const MONTH_LABELS = Object.freeze([
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
])

/** The three-state filter a list offers for `isActive`, which is a boolean on the wire. */
export const ACTIVE_FILTER_OPTIONS = Object.freeze([
  { value: 'true', label: 'Active' },
  { value: 'false', label: 'Inactive' },
])

/** A record's active flag as a badge. */
export function statusBadge(isActive) {
  return isActive === false
    ? { label: 'Inactive', tone: 'neutral' }
    : { label: 'Active', tone: 'success' }
}

/** A position's approval flag as a badge. Approval is set by a workflow, never by this client. */
export function approvalBadge(isApproved) {
  return isApproved === true
    ? { label: 'Approved', tone: 'success' }
    : { label: 'Awaiting approval', tone: 'warning' }
}

// ------------------------------------------------------------------ reading values

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function optionalText(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

/** A row that is only present when there is something to say. */
function fact(label, value) {
  const shown = typeof value === 'string' ? value.trim() : value
  if (shown === null || shown === undefined || shown === '') return null
  return { label, value: String(shown) }
}

function facts(rows) {
  return rows.filter((row) => row !== null)
}

/** An address as the lines a reader expects, without empty ones. */
export function formatAddress(location) {
  const parts = [
    optionalText(location?.addressLine1),
    optionalText(location?.addressLine2),
    optionalText(location?.city),
    optionalText(location?.state),
    optionalText(location?.postalCode),
    optionalText(location?.country),
  ].filter((part) => part !== null)

  return parts.length === 0 ? null : parts.join(', ')
}

/** Latitude and longitude as one string, or `null` when either is missing. */
export function formatCoordinates(location) {
  const latitude = location?.latitude
  const longitude = location?.longitude
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null
  return `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`
}

// ------------------------------------------------------------------ facts

export function describeOrganisation(organisation) {
  if (organisation === null || typeof organisation !== 'object') return []

  const month = organisation.fiscalYearStartMonth

  return facts([
    fact('Legal name', organisation.legalName),
    fact('Display name', organisation.displayName),
    fact('Registration number', organisation.registrationNumber ?? 'Not recorded'),
    fact('Default currency', organisation.defaultCurrency),
    fact('Timezone', organisation.timezone),
    fact('Fiscal year starts', MONTH_LABELS[month - 1] ?? null),
    fact('Created', isoDateTime(organisation.createdAt)),
    fact('Last changed', isoDateTime(organisation.updatedAt)),
  ])
}

export function describeBranch(branch) {
  if (branch === null || typeof branch !== 'object') return []

  return facts([
    fact('Code', branch.code),
    fact('Type', labelFor(BRANCH_TYPE_LABELS, branch.branchType)),
    fact('Timezone', branch.timezone ?? 'Not set'),
    fact('Cost centre', branch.costCenterCode ?? 'Not set'),
    fact('Created', isoDate(branch.createdAt)),
  ])
}

export function describeLocation(location) {
  if (location === null || typeof location !== 'object') return []

  return facts([
    fact('Code', location.code),
    fact('Type', labelFor(LOCATION_TYPE_LABELS, location.locationType)),
    fact('Floor', location.floorNumber === null || location.floorNumber === undefined ? null : `Floor ${location.floorNumber}`),
    fact('Capacity', typeof location.capacity === 'number' ? `${location.capacity} places` : null),
    fact('Bookable', location.isBookable === true ? 'Yes, can be booked' : 'No'),
    fact('Address', formatAddress(location)),
    fact('Coordinates', formatCoordinates(location)),
    fact('Created', isoDate(location.createdAt)),
  ])
}

export function describeDepartment(department) {
  if (department === null || typeof department !== 'object') return []

  return facts([
    fact('Code', department.code),
    fact('Type', labelFor(DEPARTMENT_TYPE_LABELS, department.departmentType)),
    fact('Cost centre', department.costCenterCode ?? 'Not set'),
    fact('Description', department.description),
    fact('Created', isoDate(department.createdAt)),
  ])
}

export function describeDesignation(designation) {
  if (designation === null || typeof designation !== 'object') return []

  return facts([
    fact('Code', designation.code),
    fact('Job family', labelFor(JOB_FAMILY_LABELS, designation.jobFamily)),
    fact('Grade level', typeof designation.gradeLevel === 'number' ? String(designation.gradeLevel) : null),
    fact('Managerial', designation.isManagerial === true ? 'Yes, manages people' : 'No'),
    fact('Description', designation.description),
    fact('Created', isoDate(designation.createdAt)),
  ])
}

export function describePosition(position) {
  if (position === null || typeof position !== 'object') return []

  return facts([
    fact('Code', position.code),
    fact('Title override', position.titleOverride ?? 'Uses the designation title'),
    fact('Headcount', typeof position.headcount === 'number' ? String(position.headcount) : null),
    fact('Created', isoDate(position.createdAt)),
  ])
}

// ------------------------------------------------------------------ writes

/**
 * The result of a form submit: either a body to send, or the messages to put under the fields.
 *
 * @typedef {{ payload: object|null, errors: Record<string, string> }} PayloadResult
 */

function boundedIntegerField(raw, { label, min, max, required = false }) {
  const value = text(raw)

  if (value === '') {
    if (required) return { error: `Enter ${label}.` }
    return { value: null }
  }

  if (!/^-?\d+$/.test(value)) return { error: `${sentenceCase(label)} must be a whole number.` }

  const parsed = Number(value)
  if (min !== undefined && parsed < min) return { error: `${sentenceCase(label)} must be at least ${min}.` }
  if (max !== undefined && parsed > max) return { error: `${sentenceCase(label)} must be at most ${max}.` }

  return { value: parsed }
}

function boundedNumberField(raw, { label, min, max }) {
  const value = text(raw)
  if (value === '') return { value: null }

  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return { error: `${sentenceCase(label)} must be a number.` }
  if (min !== undefined && parsed < min) return { error: `${sentenceCase(label)} must be at least ${min}.` }
  if (max !== undefined && parsed > max) return { error: `${sentenceCase(label)} must be at most ${max}.` }

  return { value: parsed }
}

function sentenceCase(label) {
  if (label === '') return 'The value'
  return label.charAt(0).toUpperCase() + label.slice(1)
}

function requiredTextField(raw, { label, max }) {
  const value = text(raw)
  if (value === '') return { error: `Enter ${label}.` }
  if (value.length > max) return { error: `${sentenceCase(label)} must be at most ${max} characters.` }
  return { value }
}

function optionalTextField(raw, { label, max }) {
  const value = optionalText(raw)
  if (value === null) return { value: null }
  if (value.length > max) return { error: `${sentenceCase(label)} must be at most ${max} characters.` }
  return { value }
}

function requiredEnumField(raw, { label, values }) {
  const value = text(raw)
  if (value === '') return { error: `Choose ${label}.` }
  if (!values.includes(value)) return { error: `Choose one of the listed ${label} values.` }
  return { value }
}

function requiredIdField(raw, { label }) {
  const value = text(raw)
  if (value === '') return { error: `Choose ${label}.` }
  return { value }
}

function optionalIdField(raw) {
  return { value: optionalText(raw) }
}

function applyField(result, field, errors, payload) {
  if (result.error !== undefined) {
    errors[field] = result.error
    return
  }
  payload[field] = result.value
}

/** `isActive` as the form holds it: the string from a `<select>`, or a real boolean. */
export function readActiveFlag(value, fallback = true) {
  if (value === 'true' || value === true) return true
  if (value === 'false' || value === false) return false
  return fallback
}

/**
 * `POST /organisation` and `PATCH /organisation/:id`.
 *
 * `taxIdentifier` is never part of a body: the server keeps it encrypted and rejects a plaintext
 * write, so a form field for it would only ever produce an error.
 */
export function buildOrganisationPayload(values = {}) {
  const errors = {}
  const payload = {}

  applyField(requiredTextField(values.legalName, { label: 'the legal name', max: 200 }), 'legalName', errors, payload)
  applyField(requiredTextField(values.displayName, { label: 'the display name', max: 120 }), 'displayName', errors, payload)
  applyField(
    optionalTextField(values.registrationNumber, { label: 'the registration number', max: 64 }),
    'registrationNumber',
    errors,
    payload,
  )

  const currency = text(values.defaultCurrency).toUpperCase()
  if (currency === '') errors.defaultCurrency = 'Enter the three-letter currency code.'
  else if (!/^[A-Z]{3}$/.test(currency)) errors.defaultCurrency = 'Use a three-letter ISO 4217 code, such as USD.'
  else payload.defaultCurrency = currency

  applyField(requiredTextField(values.timezone, { label: 'the timezone', max: 64 }), 'timezone', errors, payload)

  applyField(
    boundedIntegerField(values.fiscalYearStartMonth, {
      label: 'the fiscal year start month',
      min: 1,
      max: 12,
      required: true,
    }),
    'fiscalYearStartMonth',
    errors,
    payload,
  )

  payload.isActive = readActiveFlag(values.isActive)

  return Object.keys(errors).length > 0 ? { payload: null, errors } : { payload, errors: {} }
}

/**
 * `POST /branches` and `PATCH /branches/:id`.
 *
 * `organisationId` is sent on create only: pass it to attach the branch, pass `null` to say "this is a
 * create and no organisation is loaded" (which is an error worth reporting), and leave the option out
 * for an update. Moving a branch between organisations is not an operation this screen offers, so an
 * update leaves the field alone.
 */
export function buildBranchPayload(values = {}, { organisationId } = {}) {
  const errors = {}
  const payload = {}

  applyField(requiredTextField(values.code, { label: 'the code', max: 24 }), 'code', errors, payload)
  applyField(requiredTextField(values.name, { label: 'the name', max: 120 }), 'name', errors, payload)
  applyField(
    requiredEnumField(values.branchType, { label: 'a branch type', values: BRANCH_TYPES }),
    'branchType',
    errors,
    payload,
  )
  applyField(optionalTextField(values.timezone, { label: 'the timezone', max: 64 }), 'timezone', errors, payload)
  applyField(
    optionalTextField(values.costCenterCode, { label: 'the cost centre', max: 32 }),
    'costCenterCode',
    errors,
    payload,
  )
  applyField(optionalIdField(values.addressLocationId), 'addressLocationId', errors, payload)
  payload.isActive = readActiveFlag(values.isActive)

  if (organisationId !== undefined) {
    const organisation = text(organisationId)
    if (organisation === '') errors.organisationId = 'No organisation is loaded, so a branch cannot be added yet.'
    else payload.organizationId = organisation
  }

  return Object.keys(errors).length > 0 ? { payload: null, errors } : { payload, errors: {} }
}

export function buildLocationPayload(values = {}) {
  const errors = {}
  const payload = {}

  applyField(requiredTextField(values.code, { label: 'the code', max: 32 }), 'code', errors, payload)
  applyField(requiredTextField(values.name, { label: 'the name', max: 120 }), 'name', errors, payload)
  applyField(
    requiredEnumField(values.locationType, { label: 'a location type', values: LOCATION_TYPES }),
    'locationType',
    errors,
    payload,
  )
  applyField(optionalIdField(values.branchId), 'branchId', errors, payload)
  applyField(optionalIdField(values.parentLocationId), 'parentLocationId', errors, payload)
  applyField(
    boundedIntegerField(values.floorNumber, { label: 'the floor', min: -32768, max: 32767 }),
    'floorNumber',
    errors,
    payload,
  )
  applyField(boundedIntegerField(values.capacity, { label: 'the capacity', min: 0 }), 'capacity', errors, payload)

  payload.isBookable = values.isBookable === true || values.isBookable === 'true'

  applyField(
    optionalTextField(values.addressLine1, { label: 'the first address line', max: 200 }),
    'addressLine1',
    errors,
    payload,
  )
  applyField(
    optionalTextField(values.addressLine2, { label: 'the second address line', max: 200 }),
    'addressLine2',
    errors,
    payload,
  )
  applyField(optionalTextField(values.city, { label: 'the city', max: 80 }), 'city', errors, payload)
  applyField(optionalTextField(values.state, { label: 'the state', max: 80 }), 'state', errors, payload)
  applyField(optionalTextField(values.postalCode, { label: 'the postal code', max: 20 }), 'postalCode', errors, payload)
  applyField(optionalTextField(values.country, { label: 'the country', max: 80 }), 'country', errors, payload)
  applyField(
    boundedNumberField(values.latitude, { label: 'the latitude', min: -90, max: 90 }),
    'latitude',
    errors,
    payload,
  )
  applyField(
    boundedNumberField(values.longitude, { label: 'the longitude', min: -180, max: 180 }),
    'longitude',
    errors,
    payload,
  )

  payload.isActive = readActiveFlag(values.isActive)

  return Object.keys(errors).length > 0 ? { payload: null, errors } : { payload, errors: {} }
}

/**
 * `POST /departments` and `PATCH /departments/:id`.
 *
 * `headEmployeeId` is not part of the body: assigning a head needs an employee picker, and this
 * phase has no searchable combobox to build one from. The server accepts the field, so wiring it is a
 * form change rather than an API change.
 */
export function buildDepartmentPayload(values = {}) {
  const errors = {}
  const payload = {}

  applyField(requiredIdField(values.branchId, { label: 'a branch' }), 'branchId', errors, payload)
  applyField(optionalIdField(values.parentDepartmentId), 'parentDepartmentId', errors, payload)
  applyField(requiredTextField(values.code, { label: 'the code', max: 32 }), 'code', errors, payload)
  applyField(requiredTextField(values.name, { label: 'the name', max: 120 }), 'name', errors, payload)
  applyField(
    requiredEnumField(values.departmentType, { label: 'a department type', values: DEPARTMENT_TYPES }),
    'departmentType',
    errors,
    payload,
  )
  applyField(
    optionalTextField(values.costCenterCode, { label: 'the cost centre', max: 32 }),
    'costCenterCode',
    errors,
    payload,
  )
  applyField(optionalTextField(values.description, { label: 'the description', max: 500 }), 'description', errors, payload)

  payload.isActive = readActiveFlag(values.isActive)

  return Object.keys(errors).length > 0 ? { payload: null, errors } : { payload, errors: {} }
}

export function buildDesignationPayload(values = {}) {
  const errors = {}
  const payload = {}

  applyField(requiredTextField(values.code, { label: 'the code', max: 32 }), 'code', errors, payload)
  applyField(requiredTextField(values.title, { label: 'the title', max: 120 }), 'title', errors, payload)
  applyField(
    boundedIntegerField(values.gradeLevel, { label: 'the grade level', min: -32768, max: 32767, required: true }),
    'gradeLevel',
    errors,
    payload,
  )
  applyField(
    requiredEnumField(values.jobFamily, { label: 'a job family', values: JOB_FAMILIES }),
    'jobFamily',
    errors,
    payload,
  )

  payload.isManagerial = values.isManagerial === true || values.isManagerial === 'true'
  applyField(optionalTextField(values.description, { label: 'the description', max: 500 }), 'description', errors, payload)
  payload.isActive = readActiveFlag(values.isActive)

  return Object.keys(errors).length > 0 ? { payload: null, errors } : { payload, errors: {} }
}

/**
 * `POST /positions` and `PATCH /positions/:id`.
 *
 * `isApproved` is never sent. The server rejects the field outright: approval belongs to a workflow
 * that does not exist yet, and a client that could set the flag would be bypassing it.
 *
 * A blank headcount is omitted rather than sent as `null`, because the column is not nullable and the
 * server would refuse the request.
 */
export function buildPositionPayload(values = {}) {
  const errors = {}
  const payload = {}

  applyField(requiredIdField(values.departmentId, { label: 'a department' }), 'departmentId', errors, payload)
  applyField(requiredIdField(values.designationId, { label: 'a designation' }), 'designationId', errors, payload)
  applyField(optionalIdField(values.reportsToPositionId), 'reportsToPositionId', errors, payload)
  applyField(requiredTextField(values.code, { label: 'the code', max: 32 }), 'code', errors, payload)
  applyField(
    optionalTextField(values.titleOverride, { label: 'the title override', max: 120 }),
    'titleOverride',
    errors,
    payload,
  )

  const headcount = boundedIntegerField(values.headcount, { label: 'the headcount', min: 0, max: 32767 })
  if (headcount.error !== undefined) errors.headcount = headcount.error
  else if (headcount.value !== null) payload.headcount = headcount.value

  payload.isActive = readActiveFlag(values.isActive)

  return Object.keys(errors).length > 0 ? { payload: null, errors } : { payload, errors: {} }
}

// ------------------------------------------------------------------ form values

/** The form a create dialog starts from, per record, with the flags a `<select>` needs. */
export function emptyBranchValues() {
  return {
    code: '',
    name: '',
    branchType: '',
    timezone: '',
    costCenterCode: '',
    addressLocationId: '',
    isActive: 'true',
  }
}

export function branchValuesFrom(branch) {
  if (branch === null || typeof branch !== 'object') return emptyBranchValues()
  return {
    code: branch.code ?? '',
    name: branch.name ?? '',
    branchType: branch.branchType ?? '',
    timezone: branch.timezone ?? '',
    costCenterCode: branch.costCenterCode ?? '',
    addressLocationId: branch.addressLocationId ?? '',
    isActive: branch.isActive === false ? 'false' : 'true',
  }
}

export function emptyLocationValues() {
  return {
    code: '',
    name: '',
    locationType: '',
    branchId: '',
    parentLocationId: '',
    floorNumber: '',
    capacity: '',
    isBookable: false,
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    postalCode: '',
    country: '',
    latitude: '',
    longitude: '',
    isActive: 'true',
  }
}

export function locationValuesFrom(location) {
  if (location === null || typeof location !== 'object') return emptyLocationValues()

  const number = (value) => (typeof value === 'number' ? String(value) : '')

  return {
    code: location.code ?? '',
    name: location.name ?? '',
    locationType: location.locationType ?? '',
    branchId: location.branchId ?? '',
    parentLocationId: location.parentLocationId ?? '',
    floorNumber: number(location.floorNumber),
    capacity: number(location.capacity),
    isBookable: location.isBookable === true,
    addressLine1: location.addressLine1 ?? '',
    addressLine2: location.addressLine2 ?? '',
    city: location.city ?? '',
    state: location.state ?? '',
    postalCode: location.postalCode ?? '',
    country: location.country ?? '',
    latitude: number(location.latitude),
    longitude: number(location.longitude),
    isActive: location.isActive === false ? 'false' : 'true',
  }
}

export function emptyDepartmentValues() {
  return {
    code: '',
    name: '',
    departmentType: '',
    branchId: '',
    parentDepartmentId: '',
    costCenterCode: '',
    description: '',
    isActive: 'true',
  }
}

export function departmentValuesFrom(department) {
  if (department === null || typeof department !== 'object') return emptyDepartmentValues()
  return {
    code: department.code ?? '',
    name: department.name ?? '',
    departmentType: department.departmentType ?? '',
    branchId: department.branchId ?? '',
    parentDepartmentId: department.parentDepartmentId ?? '',
    costCenterCode: department.costCenterCode ?? '',
    description: department.description ?? '',
    isActive: department.isActive === false ? 'false' : 'true',
  }
}

export function emptyDesignationValues() {
  return {
    code: '',
    title: '',
    gradeLevel: '',
    jobFamily: '',
    isManagerial: false,
    description: '',
    isActive: 'true',
  }
}

export function designationValuesFrom(designation) {
  if (designation === null || typeof designation !== 'object') return emptyDesignationValues()
  return {
    code: designation.code ?? '',
    title: designation.title ?? '',
    gradeLevel: typeof designation.gradeLevel === 'number' ? String(designation.gradeLevel) : '',
    jobFamily: designation.jobFamily ?? '',
    isManagerial: designation.isManagerial === true,
    description: designation.description ?? '',
    isActive: designation.isActive === false ? 'false' : 'true',
  }
}

export function emptyPositionValues() {
  return {
    code: '',
    departmentId: '',
    designationId: '',
    reportsToPositionId: '',
    titleOverride: '',
    headcount: '',
    isActive: 'true',
  }
}

export function positionValuesFrom(position) {
  if (position === null || typeof position !== 'object') return emptyPositionValues()
  return {
    code: position.code ?? '',
    departmentId: position.departmentId ?? '',
    designationId: position.designationId ?? '',
    reportsToPositionId: position.reportsToPositionId ?? '',
    titleOverride: position.titleOverride ?? '',
    headcount: typeof position.headcount === 'number' ? String(position.headcount) : '',
    isActive: position.isActive === false ? 'false' : 'true',
  }
}

/** The organisation form, from the record the server sent. */
export function organisationValuesFrom(organisation) {
  const record = organisation !== null && typeof organisation === 'object' ? organisation : {}
  return {
    legalName: record.legalName ?? '',
    displayName: record.displayName ?? '',
    registrationNumber: record.registrationNumber ?? '',
    defaultCurrency: record.defaultCurrency ?? '',
    timezone: record.timezone ?? '',
    fiscalYearStartMonth:
      typeof record.fiscalYearStartMonth === 'number' ? String(record.fiscalYearStartMonth) : '1',
    isActive: record.isActive === false ? 'false' : 'true',
  }
}

/** The twelve months as `<Select>` options, for the fiscal year start. */
export function monthOptions() {
  return MONTH_LABELS.map((label, index) => ({ value: String(index + 1), label }))
}

/** A confirm dialog's wording for a status change, so five screens say the same sentence. */
export function statusChangePrompt({ isActive, noun, name }) {
  const turningOff = isActive !== false
  const subject = name === undefined || name === '' ? `This ${noun}` : `The ${noun} “${name}”`

  return turningOff
    ? {
        title: `Deactivate ${noun}`,
        body: `${subject} stays on file with all its history, but it stops being offered for new records. You can activate it again at any time.`,
        confirmLabel: 'Deactivate',
        tone: 'danger',
      }
    : {
        title: `Activate ${noun}`,
        body: `${subject} becomes selectable again for new records.`,
        confirmLabel: 'Activate',
        tone: 'primary',
      }
}
