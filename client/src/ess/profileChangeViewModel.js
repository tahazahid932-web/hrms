/**
 * Profile change request view models (ESS-06).
 *
 * The screen may only offer what the server offers: the field list, the value on record and whether
 * a request is already outstanding all come from `GET /ess/profile/change-requests/options`. A field
 * the server would refuse is not drawn, and a field with a pending request is drawn as waiting
 * rather than as a second form.
 *
 * Two display rules carry over from the rest of self-service: a `null` value produces an explicit
 * "not on record" line instead of a blank, and no identifier is rendered — a request id only ever
 * becomes a key.
 */

/** The request statuses, labelled. The codes are the server's enum. */
export const PROFILE_CHANGE_STATUS_LABELS = Object.freeze({
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
})

export const PROFILE_CHANGE_STATUS_OPTIONS = Object.freeze([
  { value: '', label: 'Any status' },
  ...Object.entries(PROFILE_CHANGE_STATUS_LABELS).map(([value, label]) => ({ value, label })),
])

/** The three groups the server sorts its fields into, in the order they should be read. */
export const PROFILE_CHANGE_GROUPS = Object.freeze([
  { id: 'contact', label: 'Contact details' },
  { id: 'address', label: 'Home address' },
  { id: 'emergency', label: 'Emergency contact' },
])

/**
 * What a value looks like on screen.
 *
 * An empty or missing value is "Not on record", because a blank line beside a label reads as a
 * rendering fault and tells the employee nothing.
 */
export function displayValue(value) {
  if (value === null || value === undefined) return 'Not on record'
  const text = String(value).trim()
  return text === '' ? 'Not on record' : text
}

/**
 * The field catalogue, grouped.
 *
 * @param {{ fields?: object[] }|null} data the `options` payload
 * @returns {{ groups: { id: string, label: string, fields: object[] }[], any: number }}
 */
export function describeProfileChangeFields(data) {
  const fields = Array.isArray(data?.fields) ? data.fields : []
  const rows = fields.map((field) => ({
    fieldKey: field.fieldKey,
    label: field.label,
    currentValue: field.currentValue ?? null,
    currentValueLabel: displayValue(field.currentValue),
    group: field.group,
    canRequest: field.canRequest === true,
    isPending: typeof field.pendingRequestId === 'string',
  }))

  return {
    groups: PROFILE_CHANGE_GROUPS.map((group) => ({
      ...group,
      fields: rows.filter((row) => row.group === group.id),
    })).filter((group) => group.fields.length > 0),
    any: rows.length,
  }
}

/** One request, as a screen shows it. */
export function describeProfileChangeRequest(row) {
  return {
    key: row.id,
    fieldKey: row.fieldKey,
    fieldLabel: row.fieldLabel,
    currentValue: displayValue(row.currentValue),
    proposedValue: displayValue(row.proposedValue),
    reason: row.reason,
    status: row.status,
    statusLabel: PROFILE_CHANGE_STATUS_LABELS[row.status] ?? row.status,
    submittedOn: formatMoment(row.submittedAt),
    decidedOn: formatMoment(row.decidedAt),
    decisionComment: row.decisionComment ?? null,
    appliedOn: formatMoment(row.appliedAt),
    isPending: row.status === 'PENDING',
  }
}

/**
 * A timestamp as a date and time, without inventing a timezone.
 *
 * The API sends ISO instants. The browser's own locale and zone are the only ones the employee can
 * check against their watch, so the display uses them and states the date only when the time is not
 * known.
 */
export function formatMoment(value) {
  if (typeof value !== 'string' || value === '') return null

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return null

  return parsed.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * A page of requests.
 *
 * @param {{ requests?: object[], pagination?: object }|null} data
 */
export function describeProfileChangeRequests(data) {
  const rows = Array.isArray(data?.requests) ? data.requests.map(describeProfileChangeRequest) : []
  const pagination = data?.pagination ?? {}

  const page = Number.isInteger(pagination.page) ? pagination.page : 1
  const totalPages = Number.isInteger(pagination.totalPages) ? pagination.totalPages : 1

  return {
    rows,
    isEmpty: rows.length === 0,
    pagination: {
      page,
      label: rows.length === 0 ? null : `Page ${page} of ${totalPages}`,
      hasNextPage: pagination.hasNextPage === true,
      hasPreviousPage: pagination.hasPreviousPage === true,
    },
  }
}
