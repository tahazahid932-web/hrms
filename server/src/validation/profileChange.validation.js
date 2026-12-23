import { ValidationError } from '../utils/AppError.js'
import { isPlainObject, parseIdParam, parseListQuery } from './common.js'

/**
 * Profile change requests (ESS-06) — the allowlist and its validators.
 *
 * The employee names a **field key** from the closed table below, never a column name, a table
 * name, an object path or a JSON patch. A request that carries `fieldKey: 'employmentStatusId'`,
 * `fieldKey: 'employee.salary'` or a second, unlisted property is refused before any query runs,
 * which is what makes the "HR-controlled fields" rule structural rather than a review note.
 *
 * Every eligible field is one the project already validates and writes through its own model:
 * `hr_employee` for contact details, `hr_employee_address` for the primary current address and
 * `hr_employee_emergency_contact` for the primary contact. Nothing here duplicates a rule that
 * another module owns — the address and contact rows keep their own constraints (one address per
 * type, one contact per phone number), and a change that would break one of them fails when it is
 * applied, inside the approval transaction.
 *
 * Deliberately absent, and staying absent: employee number, name, date of birth, gender, marital
 * status, designation, position, department, branch, location, manager, employment type and status,
 * hire/confirmation/termination dates, salary and every payroll field, the authentication link,
 * roles and permissions. Those are HR-controlled (ESS decision 9) or lifecycle records.
 */

export const PROFILE_CHANGE_FIELD_KEYS = Object.freeze([
  'PERSONAL_PHONE',
  'PERSONAL_EMAIL',
  'ADDRESS_LINE1',
  'ADDRESS_LINE2',
  'ADDRESS_CITY',
  'ADDRESS_STATE',
  'ADDRESS_POSTAL_CODE',
  'ADDRESS_COUNTRY',
  'EMERGENCY_CONTACT_NAME',
  'EMERGENCY_CONTACT_RELATIONSHIP',
  'EMERGENCY_CONTACT_PHONE',
])

const PHONE_PATTERN = /^[+()\d][\d\s()+.-]{4,31}$/

function validatePhone(value) {
  if (!PHONE_PATTERN.test(value)) return 'must be a telephone number containing digits only (5-32 characters, optional +, spaces, brackets, dots or dashes)'
  return null
}

function validateEmail(value) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return 'must be an email address'
  return null
}

/**
 * The allowlist.
 *
 * `entity` says which model the value lives in, `column` which field of it, `max` the column's
 * width, `nullable` whether an empty value is a legitimate value (clearing an optional line), and
 * `validate` any field-specific rule on top of the length and character checks.
 */
export const PROFILE_CHANGE_FIELDS = Object.freeze({
  PERSONAL_PHONE: Object.freeze({
    label: 'Personal phone number',
    entity: 'employee',
    column: 'personalPhone',
    max: 32,
    nullable: true,
    validate: validatePhone,
  }),
  PERSONAL_EMAIL: Object.freeze({
    label: 'Personal email address',
    entity: 'employee',
    column: 'personalEmail',
    max: 160,
    nullable: true,
    validate: validateEmail,
  }),
  ADDRESS_LINE1: Object.freeze({ label: 'Address line 1', entity: 'address', column: 'addressLine1', max: 200 }),
  ADDRESS_LINE2: Object.freeze({ label: 'Address line 2', entity: 'address', column: 'addressLine2', max: 200, nullable: true }),
  ADDRESS_CITY: Object.freeze({ label: 'City', entity: 'address', column: 'city', max: 80 }),
  ADDRESS_STATE: Object.freeze({ label: 'State or region', entity: 'address', column: 'state', max: 80, nullable: true }),
  ADDRESS_POSTAL_CODE: Object.freeze({ label: 'Postal code', entity: 'address', column: 'postalCode', max: 20, nullable: true }),
  ADDRESS_COUNTRY: Object.freeze({ label: 'Country', entity: 'address', column: 'country', max: 80 }),
  EMERGENCY_CONTACT_NAME: Object.freeze({ label: 'Emergency contact name', entity: 'emergencyContact', column: 'fullName', max: 120 }),
  EMERGENCY_CONTACT_RELATIONSHIP: Object.freeze({ label: 'Emergency contact relationship', entity: 'emergencyContact', column: 'relationship', max: 60 }),
  EMERGENCY_CONTACT_PHONE: Object.freeze({
    label: 'Emergency contact phone number',
    entity: 'emergencyContact',
    column: 'phone',
    max: 32,
    validate: validatePhone,
  }),
})

/** Field keys that live in the primary current address. */
export const ADDRESS_FIELD_KEYS = Object.freeze(
  PROFILE_CHANGE_FIELD_KEYS.filter((key) => PROFILE_CHANGE_FIELDS[key].entity === 'address'),
)

/** Field keys that live in the primary emergency contact. */
export const EMERGENCY_CONTACT_FIELD_KEYS = Object.freeze(
  PROFILE_CHANGE_FIELD_KEYS.filter((key) => PROFILE_CHANGE_FIELDS[key].entity === 'emergencyContact'),
)

export function isAllowedFieldKey(value) {
  return typeof value === 'string' && Object.hasOwn(PROFILE_CHANGE_FIELDS, value)
}

/** The smallest length a value may have once trimmed. Empty is allowed only where `nullable`. */
function emptyValueAllowed(field) {
  return field.nullable === true
}

/**
 * Normalise and validate one proposed value for one allowlisted field.
 *
 * Control characters are refused rather than stripped: a value that contains them is an attempt to
 * store something the screen cannot display, and quietly cleaning it would hide that.
 *
 * @returns {string|null} the value to store, `null` when the field is being cleared
 * @throws {ValidationError} naming the field that failed
 */
export function validateFieldValue(fieldKey, rawValue) {
  const field = PROFILE_CHANGE_FIELDS[fieldKey]
  if (field === undefined) {
    throw new ValidationError('Validation failed', [{ field: 'fieldKey', message: `must be one of: ${PROFILE_CHANGE_FIELD_KEYS.join(', ')}` }])
  }

  if (typeof rawValue !== 'string') {
    throw new ValidationError('Validation failed', [{ field: 'proposedValue', message: 'must be a string' }])
  }

  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(rawValue)) {
    throw new ValidationError('Validation failed', [
      { field: 'proposedValue', message: 'must not contain control characters' },
    ])
  }

  const value = rawValue.trim()

  if (value === '') {
    if (emptyValueAllowed(field)) return null
    throw new ValidationError('Validation failed', [{ field: 'proposedValue', message: 'must not be empty' }])
  }

  if (value.length > field.max) {
    throw new ValidationError('Validation failed', [
      { field: 'proposedValue', message: `must be at most ${field.max} characters` },
    ])
  }

  if (field.validate) {
    const problem = field.validate(value)
    if (problem !== null) {
      throw new ValidationError('Validation failed', [{ field: 'proposedValue', message: problem }])
    }
  }

  return value
}

/** What the employee sends. Nothing else is accepted, so no extra property can be smuggled in. */
export const PROFILE_CHANGE_PAYLOAD_RULES = Object.freeze({
  fieldKey: { type: 'string', required: true, max: 64 },
  proposedValue: { type: 'string', required: true, max: 300, trim: false },
  reason: { type: 'string', required: true, max: 500 },
})

/**
 * Validate a submission.
 *
 * The body is parsed twice on purpose: `validatePayload` proves that only the three declared
 * properties are present (an unknown one is `is not a writable field`), and the field-specific
 * validator then proves the value belongs to the named field.
 *
 * @returns {{ fieldKey: string, proposedValue: string|null, reason: string }}
 */
export function parseProfileChangePayload(payload) {
  if (!isPlainObject(payload)) {
    throw new ValidationError('Request body must be a JSON object')
  }

  const errors = []
  for (const key of Object.keys(payload)) {
    if (!Object.hasOwn(PROFILE_CHANGE_PAYLOAD_RULES, key)) {
      errors.push({ field: key, message: 'is not a writable field' })
    }
  }

  if (typeof payload.fieldKey === 'string' && !isAllowedFieldKey(payload.fieldKey)) {
    errors.push({ field: 'fieldKey', message: `must be one of: ${PROFILE_CHANGE_FIELD_KEYS.join(', ')}` })
  }

  for (const [key, rule] of Object.entries(PROFILE_CHANGE_PAYLOAD_RULES)) {
    if (!Object.hasOwn(payload, key)) {
      errors.push({ field: key, message: 'is required' })
      continue
    }
    const value = payload[key]
    if (typeof value !== 'string') {
      errors.push({ field: key, message: 'must be a string' })
      continue
    }
    if (key === 'reason' && value.trim() === '') {
      errors.push({ field: key, message: 'must not be empty' })
    }
    if (key === 'fieldKey' && value.length > rule.max) {
      errors.push({ field: key, message: `must be at most ${rule.max} characters` })
    }
    if (key === 'reason' && value.trim().length > rule.max) {
      errors.push({ field: key, message: `must be at most ${rule.max} characters` })
    }
  }

  if (errors.length > 0) throw new ValidationError('Validation failed', errors)

  return {
    fieldKey: payload.fieldKey,
    proposedValue: validateFieldValue(payload.fieldKey, payload.proposedValue),
    reason: payload.reason.trim(),
  }
}

/** The HR decision payload: a decision may carry a comment, and nothing else. */
export function parseProfileChangeDecision(payload = {}) {
  if (!isPlainObject(payload)) {
    throw new ValidationError('Request body must be a JSON object')
  }

  const errors = []
  for (const key of Object.keys(payload)) {
    if (key !== 'comment') errors.push({ field: key, message: 'is not a writable field' })
  }

  let comment = null
  if (Object.hasOwn(payload, 'comment')) {
    if (typeof payload.comment !== 'string') {
      errors.push({ field: 'comment', message: 'must be a string' })
    } else if (payload.comment.trim() === '') {
      errors.push({ field: 'comment', message: 'must not be empty' })
    } else if (payload.comment.trim().length > 500) {
      errors.push({ field: 'comment', message: 'must be at most 500 characters' })
    } else {
      comment = payload.comment.trim()
    }
  }

  if (errors.length > 0) throw new ValidationError('Validation failed', errors)

  return { comment }
}

/** A request identifier from the path. */
export function parseProfileChangeId(value) {
  return parseIdParam(value)
}

/** `?status=` on either list. */
export function parseProfileChangeListQuery(query = {}) {
  return parseListQuery(query, {
    filters: {
      status: { type: 'enum', values: ['PENDING', 'APPROVED', 'REJECTED'] },
      fieldKey: { type: 'string', max: 64 },
    },
  })
}
