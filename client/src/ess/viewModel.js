/**
 * Employee self-service view models.
 *
 * Everything a screen displays is derived here from the API response, as plain functions, so the
 * screens stay thin and the rules can be tested without a DOM or a renderer. Two rules:
 *
 * - **Nothing is invented.** A field the API returned as `null` produces no row at all, and a
 *   section with no rows renders an explicit empty state. There are no placeholder names,
 *   default departments or "N/A" values, and no employee data is written into the code.
 * - **No identifier is displayed.** The API returns none, and these models do not create one.
 */

/** How a self-service screen is doing. */
export const ESS_STATUS = Object.freeze({
  LOADING: 'loading',
  READY: 'ready',
  ERROR: 'error',
})

/** Why a self-service read failed. Each kind has one message and its own recovery. */
export const ESS_FAILURE = Object.freeze({
  SESSION_EXPIRED: 'session-expired',
  NOT_LINKED: 'not-linked',
  NOT_FOUND: 'not-found',
  UNAVAILABLE: 'unavailable',
  UNKNOWN: 'unknown',
})

const FAILURE_MESSAGES = Object.freeze({
  [ESS_FAILURE.SESSION_EXPIRED]: 'Your session has ended. Sign in again to continue.',
  [ESS_FAILURE.NOT_LINKED]:
    'This account is not linked to an employee record. An administrator has to link it before self-service can be used.',
  [ESS_FAILURE.NOT_FOUND]: 'Your employee record could not be found. An administrator can check the link.',
  [ESS_FAILURE.UNAVAILABLE]: 'The service is unavailable. Check your connection and try again.',
})

/**
 * Turn a failed read into something a screen can act on.
 *
 * The status codes are the API's own: `401` means the session is gone, `403` means this account
 * owns no employee record, `404` means the record it owned has gone, and a request that never
 * arrived reports status `0`.
 *
 * @param {{ status?: number, message?: string }|null} error
 * @returns {{ kind: string, message: string, retryable: boolean, signInRequired: boolean }}
 */
export function describeFailure(error) {
  const status = typeof error?.status === 'number' ? error.status : 0

  if (status === 401) {
    return {
      kind: ESS_FAILURE.SESSION_EXPIRED,
      message: FAILURE_MESSAGES[ESS_FAILURE.SESSION_EXPIRED],
      retryable: false,
      signInRequired: true,
    }
  }

  if (status === 403) {
    return {
      kind: ESS_FAILURE.NOT_LINKED,
      message: FAILURE_MESSAGES[ESS_FAILURE.NOT_LINKED],
      retryable: false,
      signInRequired: false,
    }
  }

  if (status === 404) {
    return {
      kind: ESS_FAILURE.NOT_FOUND,
      message: FAILURE_MESSAGES[ESS_FAILURE.NOT_FOUND],
      retryable: true,
      signInRequired: false,
    }
  }

  if (status === 0 || status === 503) {
    return {
      kind: ESS_FAILURE.UNAVAILABLE,
      message: FAILURE_MESSAGES[ESS_FAILURE.UNAVAILABLE],
      retryable: true,
      signInRequired: false,
    }
  }

  return {
    kind: ESS_FAILURE.UNKNOWN,
    message:
      typeof error?.message === 'string' && error.message !== ''
        ? error.message
        : 'The request failed. Try again.',
    retryable: true,
    signInRequired: false,
  }
}

const MONTHS = Object.freeze([
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
])

/**
 * A calendar date as `5 Jan 2026`.
 *
 * The API sends a date-only column as midnight UTC, so the value is read in UTC: a local
 * conversion would show the previous day west of Greenwich.
 */
export function formatDate(value) {
  if (value === null || value === undefined || value === '') return null

  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null

  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`
}

/** Keep only the rows that carry a value. A missing field is not a row with a dash in it. */
function compact(rows) {
  return rows.filter((row) => row.value !== null && row.value !== undefined && row.value !== '')
}

function row(label, value) {
  return { label, value }
}

function textOf(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/**
 * The dashboard view of `/ess/context`.
 *
 * @param {object|null} context the API payload
 */
export function describeContext(context) {
  const employee = context?.employee ?? null

  if (employee === null) {
    return {
      displayName: null,
      employeeNumber: null,
      statusLabel: null,
      terminated: false,
      rows: [],
      isEmpty: true,
    }
  }

  const rows = compact([
    row('Employee number', textOf(employee.employeeNumber)),
    row('Job title', textOf(employee.designation?.title)),
    row('Department', textOf(employee.department?.name)),
    row('Branch', textOf(employee.branch?.name)),
    row('Employment status', textOf(employee.employmentStatus?.name)),
    row('Employment start', formatDate(employee.employmentStartDate)),
    row('Termination date', formatDate(employee.terminationDate)),
  ])

  return {
    displayName: textOf(employee.displayName),
    employeeNumber: textOf(employee.employeeNumber),
    statusLabel: textOf(employee.employmentStatus?.name),
    terminated: employee.employmentStatus?.isTerminal === true,
    rows,
    isEmpty: rows.length === 0,
  }
}

const ADDRESS_TYPE_LABELS = Object.freeze({
  CURRENT: 'Current address',
  PERMANENT: 'Permanent address',
  MAILING: 'Mailing address',
})

const EMPLOYEE_CATEGORY_LABELS = Object.freeze({
  OFFICE: 'Office',
  OPERATIONAL: 'Operational',
  FIELD: 'Field',
  MANAGEMENT: 'Management',
})

function describeAddress(address) {
  const locality = [textOf(address.city), textOf(address.state), textOf(address.postalCode)]
    .filter((part) => part !== null)
    .join(', ')

  return {
    heading: ADDRESS_TYPE_LABELS[address.addressType] ?? 'Address',
    isPrimary: address.isPrimary === true,
    lines: compact([
      row('Line 1', textOf(address.addressLine1)),
      row('Line 2', textOf(address.addressLine2)),
      row('City', locality === '' ? null : locality),
      row('Country', textOf(address.country)),
    ]).map((entry) => entry.value),
  }
}

function describeEmergencyContact(contact) {
  return {
    heading: textOf(contact.fullName) ?? 'Emergency contact',
    relationship: textOf(contact.relationship),
    isPrimary: contact.isPrimary === true,
    lines: compact([
      row('Phone', textOf(contact.phone)),
      row('Alternate phone', textOf(contact.alternatePhone)),
      row('Email', textOf(contact.email)),
    ]).map((entry) => entry.value),
  }
}

/**
 * The profile view of `/ess/profile`.
 *
 * @param {object|null} profile the API payload
 */
export function describeProfile(profile) {
  const identity = profile?.identity ?? null
  const name = identity?.name ?? null

  const fullName = name === null
    ? null
    : compact([
        row('First name', textOf(name.firstName)),
        row('Middle name', textOf(name.middleName)),
        row('Last name', textOf(name.lastName)),
        row('Preferred name', textOf(name.preferredName)),
      ])

  const identityRows = compact([
    row('Employee number', textOf(identity?.employeeNumber)),
    row('Date of birth', formatDate(identity?.dateOfBirth)),
    row('Gender', textOf(identity?.gender)),
    row('Marital status', textOf(identity?.maritalStatus)),
    row('Nationality', textOf(identity?.nationality)),
  ])

  const contactRows = compact([
    row('Work email', textOf(profile?.contact?.workEmail)),
    row('Work phone', textOf(profile?.contact?.workPhone)),
    row('Personal email', textOf(profile?.contact?.personalEmail)),
    row('Personal phone', textOf(profile?.contact?.personalPhone)),
  ])

  const employment = profile?.employment ?? null
  const employmentRows = compact([
    row('Job title', textOf(employment?.designation?.title)),
    row('Department', textOf(employment?.department?.name)),
    row('Branch', textOf(employment?.branch?.name)),
    row('Employment type', textOf(employment?.employmentType?.name)),
    row('Employment status', textOf(employment?.employmentStatus?.name)),
    row('Employee category', EMPLOYEE_CATEGORY_LABELS[employment?.employeeCategory] ?? null),
    row('Employment start', formatDate(employment?.hireDate)),
    row('Confirmation date', formatDate(employment?.confirmationDate)),
    row('Termination date', formatDate(employment?.terminationDate)),
  ])

  const addresses = (profile?.addresses ?? []).map(describeAddress)
  const emergencyContacts = (profile?.emergencyContacts ?? []).map(describeEmergencyContact)

  return {
    displayName: textOf(identity?.displayName),
    employeeNumber: textOf(identity?.employeeNumber),
    name: fullName === null ? [] : fullName,
    identity: identityRows,
    contact: contactRows,
    employment: employmentRows,
    addresses,
    emergencyContacts,
    terminated: employment?.employmentStatus?.isTerminal === true,
  }
}
