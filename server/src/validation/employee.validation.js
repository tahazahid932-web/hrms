import {
  EMPLOYEE_CATEGORIES as EMPLOYEE_CATEGORY_VALUES,
  GENDERS as GENDER_VALUES,
  MARITAL_STATUSES as MARITAL_STATUS_VALUES,
} from '../domain/enums.js'
import { ValidationError } from '../utils/AppError.js'
import { validatePayload } from './common.js'

export const GENDERS = [...GENDER_VALUES]
export const MARITAL_STATUSES = [...MARITAL_STATUS_VALUES]
export const EMPLOYEE_CATEGORIES = [...EMPLOYEE_CATEGORY_VALUES]

/**
 * Employee validation (Milestone A5).
 *
 * The writable surface is deliberately narrower than the `hr_employee` table:
 *
 * - `employeeNumber` is set once. BR-06 makes it permanent, so it is not in the update rules.
 * - `branchId` and `departmentId` are never accepted. BR-03 derives them from the position, and
 *   the service writes them from the position it validated, so a client cannot create an
 *   employee whose branch disagrees with the position's department.
 * - `positionId`, `employmentTypeId`, `employmentStatusId`, `managerEmployeeId` and
 *   `confirmationDate` are create-only. Each is an effective-dated change owned by the transfer,
 *   status-change and confirmation workflows (BR-04, BR-07), which A5 does not implement.
 * - `userId`, `isActive`, `deletedAt`, `id` and the timestamps are server-controlled.
 *
 * An unknown field is rejected by `validatePayload`, so a client that sends `userId` or
 * `branchId` is told the field is not writable instead of having it silently ignored.
 */

/** A conservative shape check. Deliverability is the mail server's problem, not ours. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const PERSONAL_FIELDS = {
  firstName: { type: 'string', max: 80, required: true },
  middleName: { type: 'string', max: 80, nullable: true },
  lastName: { type: 'string', max: 80, required: true },
  preferredName: { type: 'string', max: 80, nullable: true },
  dateOfBirth: { type: 'date', required: true },
  gender: { type: 'enum', values: GENDERS, required: true },
  maritalStatus: { type: 'enum', values: MARITAL_STATUSES, nullable: true },
  nationality: { type: 'string', max: 80, nullable: true },
}

const CONTACT_FIELDS = {
  personalEmail: { type: 'string', max: 160, nullable: true },
  workEmail: { type: 'string', max: 160, nullable: true },
  personalPhone: { type: 'string', max: 32, nullable: true },
  workPhone: { type: 'string', max: 32, nullable: true },
}

export const EMPLOYEE_CREATE_RULES = {
  employeeNumber: { type: 'string', required: true, max: 32 },
  ...PERSONAL_FIELDS,
  ...CONTACT_FIELDS,
  photoAttachmentId: { type: 'uuid', nullable: true },
  positionId: { type: 'uuid', required: true },
  employmentTypeId: { type: 'uuid', required: true },
  employmentStatusId: { type: 'uuid', required: true },
  managerEmployeeId: { type: 'uuid', nullable: true },
  hireDate: { type: 'date', required: true },
  confirmationDate: { type: 'date', nullable: true },
  employeeCategory: { type: 'enum', required: true, values: EMPLOYEE_CATEGORIES },
}

export const EMPLOYEE_UPDATE_RULES = {
  ...PERSONAL_FIELDS,
  ...CONTACT_FIELDS,
  photoAttachmentId: { type: 'uuid', nullable: true },
  employeeCategory: { type: 'enum', values: EMPLOYEE_CATEGORIES },
}

export const EMPLOYEE_LIST_FILTERS = {
  q: { type: 'string', max: 80 },
  branchId: { type: 'uuid' },
  departmentId: { type: 'uuid' },
  positionId: { type: 'uuid' },
  employmentTypeId: { type: 'uuid' },
  employmentStatusId: { type: 'uuid' },
  managerEmployeeId: { type: 'uuid' },
  employeeCategory: { type: 'enum', values: EMPLOYEE_CATEGORIES },
  isActive: { type: 'boolean' },
}

/** The columns a client may sort by. `orderBy` never takes a name from the query string. */
export const EMPLOYEE_SORT_FIELDS = [
  'employeeNumber',
  'firstName',
  'lastName',
  'hireDate',
  'createdAt',
  'updatedAt',
]

const EMAIL_FIELDS = ['personalEmail', 'workEmail']

/**
 * Normalise and check the email fields of a validated payload.
 *
 * Addresses are stored lowercase, matching how `auth_user.email` is handled: the schema's
 * uniqueness for `work_email` is a plain index, so two records that differ only by case would
 * otherwise both be accepted.
 *
 * @throws {ValidationError}
 */
function normaliseEmails(values) {
  const errors = []

  for (const field of EMAIL_FIELDS) {
    if (!Object.hasOwn(values, field)) continue
    const value = values[field]
    if (value === null) continue

    const normalised = value.toLowerCase()
    if (!EMAIL_PATTERN.test(normalised)) {
      errors.push({ field, message: 'must be an email address' })
      continue
    }
    values[field] = normalised
  }

  if (errors.length > 0) throw new ValidationError('Validation failed', errors)
}

/** @returns {Record<string, unknown>} */
export function validateEmployeeCreate(payload) {
  const values = validatePayload(payload, EMPLOYEE_CREATE_RULES)
  normaliseEmails(values)
  return values
}

/** @returns {Record<string, unknown>} only the fields the client supplied */
export function validateEmployeeUpdate(payload) {
  const values = validatePayload(payload, EMPLOYEE_UPDATE_RULES, { partial: true })
  normaliseEmails(values)
  return values
}
