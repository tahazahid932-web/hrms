import { formatBusinessDate, isoDate } from '../../lib/format.js'
import { humaniseCode } from '../../lib/vocabulary.js'

/**
 * Everything the employee screens decide without a browser.
 *
 * Four jobs live here, and none of them needs a renderer:
 *
 * 1. **The vocabularies.** `Gender`, `MaritalStatus` and `EmployeeCategory` come from the Prisma
 *    schema, and `test/employeesViewModel.test.js` reads `server/prisma/schema.prisma` and fails when
 *    the copies drift. Employment *status* and *type* are not enums — they are rows in
 *    `org_employment_status` and `org_employment_type` with no list endpoint — so this module never
 *    spells an id. `observedReferences()` folds the values the directory actually returned into the
 *    option lists, and that is the only source the client has.
 * 2. **The facts.** `describe*` turns a profile into label/value rows, so the profile page and any
 *    future card show the same thing in the same order. A value nobody set is left out rather than
 *    printed as "null".
 * 3. **The write bodies.** `build*Payload` mirrors the server's own rules — the same lengths, the
 *    same required fields, the same effective-date requirement — and returns `{ payload, errors }`.
 *    It never sends a field the server refuses: `branchId`, `departmentId`, `userId`, `isActive` and
 *    the timestamps are server-owned, and `positionId`, `employmentTypeId`, `employmentStatusId`,
 *    `managerEmployeeId` and `confirmationDate` are create-only, so the update body leaves them out.
 * 4. **The action policy.** The five lifecycle operations are drawn only for an account that
 *    demonstrably holds the permission, and are refused for an employee whose employment has ended.
 *    That mirrors the server's `assertEmploymentActive`; it is not a second copy of the rules, and the
 *    server still answers.
 *
 * The client is not the authority. These checks save a round trip on a typo; the server validates
 * every field and its message wins when the two disagree.
 */

// ------------------------------------------------------------------ vocabularies

/** The gender codes, in the schema's order. */
export const GENDERS = Object.freeze(['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'])

/** The marital-status codes, in the schema's order. */
export const MARITAL_STATUSES = Object.freeze(['SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED', 'OTHER'])

/** The employee categories, in the schema's order. */
export const EMPLOYEE_CATEGORIES = Object.freeze(['OFFICE', 'OPERATIONAL', 'FIELD', 'MANAGEMENT'])

export const GENDER_LABELS = Object.freeze({
  MALE: 'Male',
  FEMALE: 'Female',
  OTHER: 'Other',
  UNDISCLOSED: 'Not disclosed',
})

export const MARITAL_STATUS_LABELS = Object.freeze({
  SINGLE: 'Single',
  MARRIED: 'Married',
  DIVORCED: 'Divorced',
  WIDOWED: 'Widowed',
  OTHER: 'Other',
})

export const EMPLOYEE_CATEGORY_LABELS = Object.freeze({
  OFFICE: 'Office',
  OPERATIONAL: 'Operational',
  FIELD: 'Field',
  MANAGEMENT: 'Management',
})

/** The three status categories the schema declares, as words. */
export const STATUS_CATEGORY_LABELS = Object.freeze({
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
  TERMINAL: 'Ended',
})

export const genderOptions = () =>
  GENDERS.map((code) => ({ value: code, label: GENDER_LABELS[code] ?? humaniseCode(code) }))

export const maritalStatusOptions = () =>
  MARITAL_STATUSES.map((code) => ({ value: code, label: MARITAL_STATUS_LABELS[code] ?? humaniseCode(code) }))

export const employeeCategoryOptions = () =>
  EMPLOYEE_CATEGORIES.map((code) => ({ value: code, label: EMPLOYEE_CATEGORY_LABELS[code] ?? humaniseCode(code) }))

/** The status code the confirmation operation recognises, from the server's own service. */
export const PROBATION_STATUS_CODE = 'PROBATION'

// ------------------------------------------------------------------ reading values

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function optionalText(value) {
  const trimmed = text(value)
  return trimmed === '' ? null : trimmed
}

/** A person's full name from the `name` object the API sends, or `null` when there is nothing. */
export function fullName(name) {
  if (name === null || typeof name !== 'object') return null
  const parts = [optionalText(name.firstName), optionalText(name.lastName)].filter((part) => part !== null)
  return parts.length === 0 ? null : parts.join(' ')
}

/** The name a person is called by: the preferred one when there is one. */
export function knownName(name) {
  if (name === null || typeof name !== 'object') return null
  return optionalText(name.preferredName) ?? optionalText(name.firstName)
}

/** "Ada Lovelace (SW-0001)" — the name, and the number that never changes. */
export function displayName(name, employeeNumber) {
  const full = fullName(name)
  const number = optionalText(employeeNumber)
  if (full === null) return number ?? 'Unnamed employee'
  return number === null ? full : `${full} (${number})`
}

/**
 * A reference as its label: `{ code, name }` for a branch or department, `{ code, title }` for a
 * position. A reference the caller may not read arrives as `{ id }` alone, which is `null` here —
 * a page says "not visible to your account" rather than printing an identifier.
 */
export function referenceLabel(reference) {
  if (reference === null || typeof reference !== 'object') return null
  return optionalText(reference.name) ?? optionalText(reference.title) ?? optionalText(reference.code)
}

/** A manager as a person: name first, then number. `null` for "no manager in your scope". */
export function managerLabel(manager) {
  if (manager === null || typeof manager !== 'object') return null
  const full = fullName(manager)
  // A manager outside the caller's scope arrives as `{ id }`. Printing the identifier would be
  // noise dressed as a fact, so the row is simply not drawn.
  return full ?? optionalText(manager.employeeNumber)
}

/**
 * The employment-status badge for a row.
 *
 * The tone follows the status *category* the server sends, because `isActive` does not change when an
 * employment ends: a terminated employee still carries `isActive: true`. `isActive` is therefore the
 * fallback for a row whose status could not be resolved at all, never the primary signal.
 */
export function employmentStatusBadge(record) {
  const status = record?.employment?.employmentStatus ?? record?.employmentStatus ?? null
  const category = typeof status?.statusCategory === 'string' ? status.statusCategory : null

  if (status !== null && typeof status === 'object') {
    const label = optionalText(status.name) ?? optionalText(status.code) ?? 'Status unknown'
    if (category === 'ACTIVE') return { label, tone: 'success' }
    if (category === 'INACTIVE') return { label, tone: 'warning' }
    if (category === 'TERMINAL') return { label, tone: 'neutral' }
    return { label, tone: 'neutral' }
  }

  const active = record?.employment?.isActive ?? record?.isActive
  if (active === false) return { label: 'Inactive', tone: 'neutral' }
  if (active === true) return { label: 'Active', tone: 'success' }
  return { label: 'Not recorded', tone: 'neutral' }
}

/**
 * Has this employment ended?
 *
 * Two independent signals, exactly the pair the server checks before refusing a lifecycle operation:
 * a terminal status category, and a recorded termination date. Either one alone can be missing in
 * data that has drifted, and a screen that read only one would offer an action the server refuses.
 */
export function hasEmploymentEnded(record) {
  const employment = record?.employment ?? null
  if (employment === null || typeof employment !== 'object') return false

  const terminationDate = optionalText(employment.terminationDate)
  if (terminationDate !== null) return true

  const category = employment.employmentStatus?.statusCategory
  return category === 'TERMINAL'
}

/** A business date (`YYYY-MM-DD` or an ISO timestamp) as `YYYY-MM-DD`, or `null`. */
export function businessDate(value) {
  const raw = optionalText(value)
  if (raw === null) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  return isoDate(raw)
}

/**
 * Today, from the browser's clock.
 *
 * The server is the authority: a lifecycle `effectiveDate` must equal the business date in the
 * organisation's timezone, which the client is not told. This is a sensible default for the date
 * input; when the two disagree the server answers with the date it expects, under the field.
 */
export function today() {
  return new Date().toISOString().slice(0, 10)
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

// ------------------------------------------------------------------ the profile, as facts

/** Personal information: who the record is about. */
export function describePersonal(personal) {
  if (personal === null || typeof personal !== 'object') return []

  const middle = optionalText(personal.middleName)

  return facts([
    fact('First name', personal.firstName),
    middle === null ? null : fact('Middle name', middle),
    fact('Last name', personal.lastName),
    fact('Known as', personal.preferredName),
    fact('Date of birth', displayDate(personal.dateOfBirth)),
    fact('Gender', personal.gender === undefined || personal.gender === null ? null : labelOf(GENDER_LABELS, personal.gender)),
    fact(
      'Marital status',
      personal.maritalStatus === undefined || personal.maritalStatus === null
        ? null
        : labelOf(MARITAL_STATUS_LABELS, personal.maritalStatus),
    ),
    fact('Nationality', personal.nationality),
  ])
}

/** Contact information: how to reach the person. */
export function describeContact(contact) {
  if (contact === null || typeof contact !== 'object') return []

  return facts([
    fact('Work email', contact.workEmail),
    fact('Work phone', contact.workPhone),
    fact('Personal email', contact.personalEmail),
    fact('Personal phone', contact.personalPhone),
  ])
}

/** Employment: the terms of the employment, including how it ended when it has. */
/**
 * A business date as a reader wants it: `2024-01-02T00:00:00.000Z` → `2 Jan 2024`.
 *
 * The form inputs keep the ISO form (`businessDate`), because that is what `<input type="date">`
 * accepts. Facts are read, not edited, so they use the written form.
 */
function displayDate(value) {
  const iso = businessDate(value)
  return iso === null ? null : formatBusinessDate(iso)
}

/**
 * A status as one phrase: its name, plus its category only when the two say different things.
 *
 * "Active (Active)" is the kind of label that teaches a reader to stop reading labels. The category
 * is what the lifecycle matrix keys on, so it is worth printing where it is not obvious — a
 * probationary employee is in the active category, and that is exactly the fact the confirmation
 * rule turns on.
 */
function statusSentence(status) {
  const label = referenceLabel(status)
  if (label === null) return null

  const category =
    typeof status?.statusCategory === 'string'
      ? (STATUS_CATEGORY_LABELS[status.statusCategory] ?? humaniseCode(status.statusCategory))
      : null

  return category === null || category === label ? label : `${label} (${category})`
}

export function describeEmployment(employment) {
  if (employment === null || typeof employment !== 'object') return []

  const status = employment.employmentStatus
  const statusLabel = statusSentence(status)

  return facts([
    fact('Employment status', statusLabel),
    fact('Employment type', referenceLabel(employment.employmentType)),
    fact('Category', labelOf(EMPLOYEE_CATEGORY_LABELS, employment.employeeCategory)),
    fact('Hire date', displayDate(employment.hireDate)),
    fact('Confirmation date', displayDate(employment.confirmationDate)),
    fact('Termination date', displayDate(employment.terminationDate)),
    fact('Termination reason', employment.terminationReason),
  ])
}

/** Organisation assignment: where the person sits, and who they report to. */
export function describeAssignment(assignment) {
  if (assignment === null || typeof assignment !== 'object') return []

  return facts([
    fact('Branch', referenceLabel(assignment.branch)),
    fact('Department', referenceLabel(assignment.department)),
    fact('Position', referenceLabel(assignment.position)),
  ])
}

function labelOf(labels, code) {
  if (typeof code !== 'string' || code === '') return null
  return labels[code] ?? humaniseCode(code)
}

// ------------------------------------------------------------------ directory filters

/**
 * The filters the directory offers, in the order they appear.
 *
 * Every key is one `GET /employees` reads. The list has no `isActive` filter because an employment
 * that ends does not clear the flag — the column stays `true` — so a control named after it would say
 * "Active" about somebody who left. Employment status is filtered by `employmentStatusId` instead.
 */
export const DIRECTORY_FILTER_KEYS = Object.freeze([
  'q',
  'branchId',
  'departmentId',
  'positionId',
  'employmentStatusId',
  'employeeCategory',
])

/**
 * The status and type values the directory actually returned.
 *
 * `org_employment_status` and `org_employment_type` have no list endpoint, so these dictionaries
 * cannot be fetched. They are folded out of the rows the caller can read: a status in use is a real
 * status with its real identifier, and a picker built from them can only offer something the server
 * will accept. What it cannot do is offer a value nobody is on yet, and the screens say so.
 *
 * @param {Array<object>} rows directory entries
 * @returns {{ statuses: Array<object>, types: Array<object> }}
 */
export function observedReferences(rows) {
  const statuses = new Map()
  const types = new Map()

  for (const row of Array.isArray(rows) ? rows : []) {
    const status = row?.employment?.employmentStatus
    if (typeof status?.id === 'string' && !statuses.has(status.id)) {
      statuses.set(status.id, {
        id: status.id,
        code: optionalText(status.code) ?? '',
        name: optionalText(status.name) ?? null,
        statusCategory: optionalText(status.statusCategory) ?? null,
      })
    }

    const type = row?.employment?.employmentType
    if (typeof type?.id === 'string' && !types.has(type.id)) {
      types.set(type.id, {
        id: type.id,
        code: optionalText(type.code) ?? '',
        name: optionalText(type.name) ?? null,
      })
    }
  }

  return { statuses: sortedByCode(statuses), types: sortedByCode(types) }
}

function sortedByCode(map) {
  return [...map.values()].sort((left, right) => left.code.localeCompare(right.code))
}

/** `[{ value, label }]` for a status list: `ACTIVE — Active`. */
export function statusOptions(statuses, { exclude = [], only = null } = {}) {
  const excluded = new Set(exclude.filter((id) => typeof id === 'string'))

  return (Array.isArray(statuses) ? statuses : [])
    .filter((status) => typeof status?.id === 'string' && !excluded.has(status.id))
    .filter((status) => only === null || only.includes(status.statusCategory))
    .map((status) => ({ value: status.id, label: statusLabel(status) }))
}

/**
 * Keep a selected option that the list no longer contains.
 *
 * A filter whose options are folded out of the rows in use can lose the option somebody chose — the
 * employee carrying that status may be on another page, or may have changed since the link was
 * shared. A native select whose value has no matching option renders blank, which reads as "no
 * filter" while the list stays filtered. Labelling the choice honestly is the lesser evil.
 *
 * @param {Array<{value: string, label: string}>} options
 * @param {string|null|undefined} selected
 */
export function keepSelectedOption(options, selected) {
  if (typeof selected !== 'string' || selected === '') return options
  if (options.some((option) => option.value === selected)) return options
  return [...options, { value: selected, label: 'Status in use (label not observed)' }]
}

/** `[{ value, label }]` for a type list. */
export function typeOptions(types) {
  return (Array.isArray(types) ? types : [])
    .filter((type) => typeof type?.id === 'string')
    .map((type) => ({ value: type.id, label: typeLabel(type) }))
}

function statusLabel(status) {
  const name = optionalText(status?.name)
  const code = optionalText(status?.code)
  if (code !== null && name !== null) return `${code} — ${name}`
  return name ?? code ?? String(status?.id ?? '')
}

function typeLabel(type) {
  const name = optionalText(type?.name)
  const code = optionalText(type?.code)
  if (code !== null && name !== null) return `${code} — ${name}`
  return name ?? code ?? String(type?.id ?? '')
}

// ------------------------------------------------------------------ lifecycle policy

/**
 * The five lifecycle operations, with the permission each one needs.
 *
 * The permissions are the server's own codes. Who holds them is decided by the server's role
 * catalogue and is never inferred here: this list says which grant an action needs, not who has it.
 */
export const LIFECYCLE_ACTIONS = Object.freeze([
  Object.freeze({ key: 'confirmation', label: 'Confirm', permission: 'employee.confirm' }),
  Object.freeze({ key: 'transfer', label: 'Transfer', permission: 'employee.transfer' }),
  Object.freeze({ key: 'promotion', label: 'Promote', permission: 'employee.promote' }),
  Object.freeze({ key: 'status', label: 'Change status', permission: 'employee.status_update' }),
  Object.freeze({ key: 'termination', label: 'Terminate', permission: 'employee.terminate' }),
])

/**
 * Which lifecycle operations this account, on this record, may be offered.
 *
 * Three answers per action, and the difference matters:
 * - the permission is absent → the action is not drawn (`permitted: false`);
 * - the permission is present and the record allows it → drawn and enabled;
 * - the permission is present and the record does not allow it → drawn, disabled, with the reason.
 *   A disabled control with no explanation is a puzzle, and hiding it would leave the reader
 *   wondering whether the operation exists at all.
 *
 * @param {{ record: object|null, permitted: (permission: string) => boolean }} options
 */
export function lifecycleActions({ record = null, permitted = () => false } = {}) {
  const ended = hasEmploymentEnded(record)
  const confirmation = confirmationEligibility(record)

  return LIFECYCLE_ACTIONS.map((action) => {
    if (permitted(action.permission) !== true) {
      return { ...action, permitted: false, available: false, reason: null }
    }

    if (ended) {
      return {
        ...action,
        permitted: true,
        available: false,
        reason: 'The employment has ended, so the record is read-only.',
      }
    }

    if (action.key === 'confirmation' && confirmation.available !== true) {
      return { ...action, permitted: true, available: false, reason: confirmation.reason }
    }

    return { ...action, permitted: true, available: true, reason: null }
  })
}

/**
 * May this employee be confirmed?
 *
 * The server's rule, quoted rather than reinterpreted: the current status must be `PROBATION` in the
 * `ACTIVE` category, and no confirmation date may be recorded yet.
 */
export function confirmationEligibility(record) {
  const employment = record?.employment ?? null
  const status = employment?.employmentStatus ?? null

  if (employment === null || typeof employment !== 'object') {
    return { available: false, reason: 'The employment details have not loaded, so confirmation cannot be offered.' }
  }
  if (optionalText(employment.confirmationDate) !== null) {
    return { available: false, reason: 'This employee already has a confirmation date.' }
  }
  if (status?.code !== PROBATION_STATUS_CODE || status?.statusCategory !== 'ACTIVE') {
    return {
      available: false,
      reason: 'Only an employee whose current status is PROBATION can be confirmed.',
    }
  }
  return { available: true, reason: null }
}

/**
 * The statuses a generic status change may move to.
 *
 * The server's matrix by category: `ACTIVE` and `INACTIVE` interchange; `TERMINAL` absorbs and never
 * appears as a target. The current status is excluded because a change to itself is refused.
 */
export const STATUS_TRANSITION_MATRIX = Object.freeze({
  ACTIVE: Object.freeze(['ACTIVE', 'INACTIVE']),
  INACTIVE: Object.freeze(['ACTIVE', 'INACTIVE']),
  TERMINAL: Object.freeze([]),
})

/** The statuses the status-change dialog offers for a record in the given category. */
export function statusChangeTargets(statuses, currentStatus) {
  const category = typeof currentStatus?.statusCategory === 'string' ? currentStatus.statusCategory : null
  const allowed = category === null ? ['ACTIVE', 'INACTIVE'] : (STATUS_TRANSITION_MATRIX[category] ?? [])
  return statusOptions(statuses, { exclude: [currentStatus?.id], only: allowed })
}

/** The statuses the confirmation dialog offers: active, non-terminal, and not the current one. */
export function confirmationTargets(statuses, currentStatus) {
  return statusOptions(statuses, { exclude: [currentStatus?.id], only: ['ACTIVE'] })
}

/** The terminal statuses the termination dialog may name. */
export function terminationTargets(statuses) {
  return statusOptions(statuses, { only: ['TERMINAL'] })
}

// ------------------------------------------------------------------ form values

/** The form values for a new employee: every field empty, nothing guessed. */
export function emptyEmployeeValues() {
  return {
    employeeNumber: '',
    firstName: '',
    middleName: '',
    lastName: '',
    preferredName: '',
    dateOfBirth: '',
    gender: '',
    maritalStatus: '',
    nationality: '',
    personalEmail: '',
    workEmail: '',
    personalPhone: '',
    workPhone: '',
    positionId: '',
    employmentTypeId: '',
    employmentStatusId: '',
    managerEmployeeId: '',
    hireDate: '',
    confirmationDate: '',
    employeeCategory: '',
  }
}

/**
 * The form values for an existing employee.
 *
 * Only the fields the PATCH accepts are carried back into the edit form; the create-only ones are
 * read by the profile and changed through a lifecycle operation.
 */
export function employeeValuesFrom(profile) {
  const personal = profile?.personal ?? {}
  const contact = profile?.contact ?? {}
  const employment = profile?.employment ?? {}

  return {
    ...emptyEmployeeValues(),
    employeeNumber: optionalText(profile?.employeeNumber) ?? '',
    firstName: optionalText(personal.firstName) ?? '',
    middleName: optionalText(personal.middleName) ?? '',
    lastName: optionalText(personal.lastName) ?? '',
    preferredName: optionalText(personal.preferredName) ?? '',
    dateOfBirth: businessDate(personal.dateOfBirth) ?? '',
    gender: optionalText(personal.gender) ?? '',
    maritalStatus: optionalText(personal.maritalStatus) ?? '',
    nationality: optionalText(personal.nationality) ?? '',
    personalEmail: optionalText(contact.personalEmail) ?? '',
    workEmail: optionalText(contact.workEmail) ?? '',
    personalPhone: optionalText(contact.personalPhone) ?? '',
    workPhone: optionalText(contact.workPhone) ?? '',
    employeeCategory: optionalText(employment.employeeCategory) ?? '',
    positionId: optionalText(profile?.organisationalAssignment?.position?.id) ?? '',
    employmentTypeId: optionalText(employment.employmentType?.id) ?? '',
    employmentStatusId: optionalText(employment.employmentStatus?.id) ?? '',
    managerEmployeeId: optionalText(profile?.organisationalAssignment?.manager?.id) ?? '',
    hireDate: businessDate(employment.hireDate) ?? '',
    confirmationDate: businessDate(employment.confirmationDate) ?? '',
  }
}

/** The values every lifecycle dialog starts from: the business date the browser believes is today. */
export function emptyLifecycleValues() {
  return { employmentStatusId: '', positionId: '', effectiveDate: today(), reason: '' }
}

// ------------------------------------------------------------------ write bodies

/**
 * The result of a form submit: either a body to send, or the messages to put under the fields.
 *
 * @typedef {{ payload: object|null, errors: Record<string, string> }} PayloadResult
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function sentenceCase(label) {
  return label === '' ? 'The value' : label.charAt(0).toUpperCase() + label.slice(1)
}

function requiredText(raw, { label, max }) {
  const value = text(raw)
  if (value === '') return { error: `Enter ${label}.` }
  if (value.length > max) return { error: `${sentenceCase(label)} must be at most ${max} characters.` }
  return { value }
}

function optionalTextValue(raw, { label, max }) {
  const value = optionalText(raw)
  if (value === null) return { value: null }
  if (value.length > max) return { error: `${sentenceCase(label)} must be at most ${max} characters.` }
  return { value }
}

function optionalEmail(raw, { label, max }) {
  const value = optionalText(raw)
  if (value === null) return { value: null }
  if (value.length > max) return { error: `${sentenceCase(label)} must be at most ${max} characters.` }
  if (!EMAIL.test(value.toLowerCase())) return { error: `${sentenceCase(label)} must be an email address.` }
  return { value: value.toLowerCase() }
}

function requiredDate(raw, { label }) {
  const value = text(raw)
  if (value === '') return { error: `Enter ${label}.` }
  if (!DATE.test(value)) return { error: `${sentenceCase(label)} must be a date.` }
  return { value }
}

function optionalDate(raw, { label }) {
  const value = optionalText(raw)
  if (value === null) return { value: null }
  if (!DATE.test(value)) return { error: `${sentenceCase(label)} must be a date.` }
  return { value }
}

/** `an employee number`, `a category` — the article a sentence about a noun needs. */
function indefinite(noun) {
  return /^[aeiou]/i.test(noun) ? `an ${noun}` : `a ${noun}`
}

function requiredChoice(raw, { label }) {
  const value = text(raw)
  if (value === '') return { error: `Choose ${indefinite(label)}.` }
  return { value }
}

function requiredEnum(raw, { label, values }) {
  const value = text(raw)
  if (value === '') return { error: `Choose ${indefinite(label)}.` }
  if (!values.includes(value)) return { error: `Choose one of the listed ${label} values.` }
  return { value }
}

function optionalEnum(raw, { label, values }) {
  const value = optionalText(raw)
  if (value === null) return { value: null }
  if (!values.includes(value)) return { error: `Choose one of the listed ${label} values.` }
  return { value }
}

function apply(result, field, errors, payload) {
  if (result.error !== undefined) {
    errors[field] = result.error
    return
  }
  payload[field] = result.value
}

/** The personal and contact fields both bodies share. */
function applyPersonal(values, errors, payload) {
  apply(requiredText(values.firstName, { label: 'a first name', max: 80 }), 'firstName', errors, payload)
  apply(optionalTextValue(values.middleName, { label: 'a middle name', max: 80 }), 'middleName', errors, payload)
  apply(requiredText(values.lastName, { label: 'a last name', max: 80 }), 'lastName', errors, payload)
  apply(optionalTextValue(values.preferredName, { label: 'a preferred name', max: 80 }), 'preferredName', errors, payload)
  apply(requiredDate(values.dateOfBirth, { label: 'a date of birth' }), 'dateOfBirth', errors, payload)
  apply(requiredEnum(values.gender, { label: 'gender', values: GENDERS }), 'gender', errors, payload)
  apply(optionalEnum(values.maritalStatus, { label: 'marital status', values: MARITAL_STATUSES }), 'maritalStatus', errors, payload)
  apply(optionalTextValue(values.nationality, { label: 'a nationality', max: 80 }), 'nationality', errors, payload)
}

function applyContact(values, errors, payload) {
  apply(optionalEmail(values.workEmail, { label: 'a work email', max: 160 }), 'workEmail', errors, payload)
  apply(optionalTextValue(values.workPhone, { label: 'a work phone', max: 32 }), 'workPhone', errors, payload)
  apply(optionalEmail(values.personalEmail, { label: 'a personal email', max: 160 }), 'personalEmail', errors, payload)
  apply(optionalTextValue(values.personalPhone, { label: 'a personal phone', max: 32 }), 'personalPhone', errors, payload)
}

/**
 * `POST /employees`.
 *
 * The create body names a position and lets the server derive the branch and department from it
 * (BR-03); it also sets the employment type, status, manager and confirmation date, which no update
 * route accepts afterwards. `photoAttachmentId` is deliberately absent: there is no attachment list
 * endpoint, so a form field for it could only ever be a field to fill in by hand.
 */
export function buildCreatePayload(values = {}) {
  const errors = {}
  const payload = {}

  apply(requiredText(values.employeeNumber, { label: 'an employee number', max: 32 }), 'employeeNumber', errors, payload)
  applyPersonal(values, errors, payload)
  applyContact(values, errors, payload)
  apply(requiredEnum(values.employeeCategory, { label: 'category', values: EMPLOYEE_CATEGORIES }), 'employeeCategory', errors, payload)
  apply(requiredChoice(values.positionId, { label: 'position' }), 'positionId', errors, payload)
  apply(requiredChoice(values.employmentTypeId, { label: 'employment type' }), 'employmentTypeId', errors, payload)
  apply(requiredChoice(values.employmentStatusId, { label: 'employment status' }), 'employmentStatusId', errors, payload)

  const manager = optionalText(values.managerEmployeeId)
  if (manager !== null) payload.managerEmployeeId = manager

  apply(requiredDate(values.hireDate, { label: 'a hire date' }), 'hireDate', errors, payload)

  const confirmation = optionalDate(values.confirmationDate, { label: 'a confirmation date' })
  if (confirmation.error !== undefined) {
    errors.confirmationDate = confirmation.error
  } else if (confirmation.value !== null) {
    if (typeof payload.hireDate === 'string' && confirmation.value < payload.hireDate) {
      errors.confirmationDate = 'The confirmation date must not be before the hire date.'
    } else {
      payload.confirmationDate = confirmation.value
    }
  }

  return { payload: Object.keys(errors).length === 0 ? payload : null, errors }
}

/**
 * `PATCH /employees/:id`.
 *
 * Personal, contact and category only. An empty optional field is sent as `null`, which is how the
 * server clears a value it holds; the fields it refuses are not in this body at all.
 */
export function buildUpdatePayload(values = {}) {
  const errors = {}
  const payload = {}

  applyPersonal(values, errors, payload)
  applyContact(values, errors, payload)
  apply(requiredEnum(values.employeeCategory, { label: 'category', values: EMPLOYEE_CATEGORIES }), 'employeeCategory', errors, payload)

  return { payload: Object.keys(errors).length === 0 ? payload : null, errors }
}

function applyEffectiveDate(values, errors, payload) {
  apply(requiredDate(values.effectiveDate, { label: 'an effective date' }), 'effectiveDate', errors, payload)
}

function applyReason(values, errors, payload) {
  const reason = optionalTextValue(values.reason, { label: 'a reason', max: 300 })
  if (reason.error !== undefined) {
    errors.reason = reason.error
    return
  }
  if (reason.value !== null) payload.reason = reason.value
}

/** `POST /employees/:id/confirmation` — `{ employmentStatusId, effectiveDate, reason? }`. */
export function buildConfirmationPayload(values = {}) {
  const errors = {}
  const payload = {}

  apply(requiredChoice(values.employmentStatusId, { label: 'the status the employee moves to' }), 'employmentStatusId', errors, payload)
  applyEffectiveDate(values, errors, payload)
  applyReason(values, errors, payload)

  return { payload: Object.keys(errors).length === 0 ? payload : null, errors }
}

/**
 * `POST /employees/:id/transfer` — `{ positionId, effectiveDate, reason? }`.
 *
 * `departmentId` is not sent. The server accepts it only as a declaration that must equal the
 * position's department, and a value the client computed from the same position can only agree or
 * be stale. The dialog shows the department the position implies instead of offering a picker.
 */
export function buildTransferPayload(values = {}) {
  const errors = {}
  const payload = {}

  apply(requiredChoice(values.positionId, { label: 'the position to move into' }), 'positionId', errors, payload)
  applyEffectiveDate(values, errors, payload)
  applyReason(values, errors, payload)

  return { payload: Object.keys(errors).length === 0 ? payload : null, errors }
}

/** `POST /employees/:id/promotion` — `{ positionId, effectiveDate, reason? }`; the status is untouched. */
export function buildPromotionPayload(values = {}) {
  const errors = {}
  const payload = {}

  apply(requiredChoice(values.positionId, { label: 'the position to promote into' }), 'positionId', errors, payload)
  applyEffectiveDate(values, errors, payload)
  applyReason(values, errors, payload)

  return { payload: Object.keys(errors).length === 0 ? payload : null, errors }
}

/** `POST /employees/:id/status` — `{ employmentStatusId, effectiveDate, reason? }`. */
export function buildStatusChangePayload(values = {}) {
  const errors = {}
  const payload = {}

  apply(requiredChoice(values.employmentStatusId, { label: 'the status to move to' }), 'employmentStatusId', errors, payload)
  applyEffectiveDate(values, errors, payload)
  applyReason(values, errors, payload)

  return { payload: Object.keys(errors).length === 0 ? payload : null, errors }
}

/**
 * `POST /employees/:id/termination` — `{ employmentStatusId?, effectiveDate, reason? }`.
 *
 * The status is optional on purpose: when it is left out the server uses the single active terminal
 * status, and refuses if there are none or several. A dialog therefore offers "let the server choose"
 * as its default rather than guessing an identifier.
 */
export function buildTerminationPayload(values = {}) {
  const errors = {}
  const payload = {}

  const status = optionalText(values.employmentStatusId)
  if (status !== null) payload.employmentStatusId = status

  applyEffectiveDate(values, errors, payload)
  applyReason(values, errors, payload)

  return { payload: Object.keys(errors).length === 0 ? payload : null, errors }
}

/** One entry per operation, so a dialog and a test name the same builder. */
export const PAYLOAD_BUILDERS = Object.freeze({
  confirmation: buildConfirmationPayload,
  transfer: buildTransferPayload,
  promotion: buildPromotionPayload,
  status: buildStatusChangePayload,
  termination: buildTerminationPayload,
})

// ------------------------------------------------------------------ sentences

/** The one-line description each lifecycle dialog opens with. */
export const LIFECYCLE_DESCRIPTIONS = Object.freeze({
  confirmation:
    'Confirmation ends probation. The employee moves to the status you choose, and the confirmation date is recorded.',
  transfer:
    'A transfer moves the employee to another position. The branch and department follow the position; the status does not change.',
  promotion:
    'A promotion moves the employee to a position in a higher designational grade. The status does not change.',
  status: 'A status change moves the employee between active and inactive statuses. The position does not change.',
  termination:
    'Termination ends the employment. The record stays readable and becomes read-only for every employment operation.',
})

/** The sentence a termination dialog shows above its confirm button. */
export function terminationPrompt(record) {
  const name = fullName(record?.personal ?? record?.name) ?? 'This employee'
  return `${name} will be recorded as having left the organisation. This cannot be undone: a terminated employment cannot be confirmed, moved, promoted or restarted.`
}

export default {
  EMPLOYEE_CATEGORIES,
  EMPLOYEE_CATEGORY_LABELS,
  GENDERS,
  GENDER_LABELS,
  LIFECYCLE_ACTIONS,
  MARITAL_STATUSES,
  MARITAL_STATUS_LABELS,
  STATUS_TRANSITION_MATRIX,
  buildConfirmationPayload,
  buildCreatePayload,
  buildPromotionPayload,
  buildStatusChangePayload,
  buildTerminationPayload,
  buildTransferPayload,
  buildUpdatePayload,
  businessDate,
  confirmationEligibility,
  confirmationTargets,
  describeAssignment,
  describeContact,
  describeEmployment,
  describePersonal,
  displayName,
  employeeCategoryOptions,
  employeeValuesFrom,
  employmentStatusBadge,
  fullName,
  genderOptions,
  hasEmploymentEnded,
  keepSelectedOption,
  knownName,
  lifecycleActions,
  managerLabel,
  maritalStatusOptions,
  observedReferences,
  referenceLabel,
  statusChangeTargets,
  statusOptions,
  terminationTargets,
  typeOptions,
}
