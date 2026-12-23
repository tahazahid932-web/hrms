import { formatInstant } from '../../lib/format.js'
import {
  PROFILE_CHANGE_FIELD_KEYS,
  PROFILE_CHANGE_FIELD_LABELS,
  PROFILE_CHANGE_STATUS_LABELS,
  PROFILE_CHANGE_STATUS_TONES,
} from './constants.js'

/**
 * The review queue's rows, its filter options and every sentence the screen prints.
 *
 * Everything a screen decides is decided here, so it can be tested without a browser: which rows the
 * server's payload becomes, what a missing value reads as, whether a row can still be decided, and
 * which word a status gets.
 *
 * Two rules come from the API and are not negotiable:
 *
 * - **The reviewer is given no employee id.** A row carries an employee number and a name; there is
 *   no link to `/employees/:id`, because the endpoint does not send one and inventing a lookup would
 *   be a second, unauthorised read.
 * - **An empty value is a value.** Clearing an optional line is a legitimate request, so a missing
 *   current value reads as "Not on record" rather than as a blank the reader has to interpret.
 */

/** A value as the queue draws it. `null`, `undefined` and an empty string are all "not on record". */
export function displayValue(value) {
  if (value === null || value === undefined) return 'Not on record'
  const text = String(value).trim()
  return text === '' ? 'Empty' : text
}

export function fieldLabelOf(fieldKey) {
  return PROFILE_CHANGE_FIELD_LABELS[fieldKey] ?? null
}

export function statusLabelOf(status) {
  return PROFILE_CHANGE_STATUS_LABELS[status] ?? null
}

export function statusToneOf(status) {
  return PROFILE_CHANGE_STATUS_TONES[status] ?? 'neutral'
}

/**
 * The `status` filter: the three states the endpoint accepts, and nothing else.
 *
 * Neither list carries the "everything" entry: `FilterBar` adds one from the filter's `placeholder`,
 * so a blank here would put two of them in the same select.
 */
export const PROFILE_CHANGE_STATUS_OPTIONS = Object.freeze(
  Object.entries(PROFILE_CHANGE_STATUS_LABELS).map(([value, label]) => ({ value, label })),
)

/** The `fieldKey` filter: the closed allowlist, in the order the server declares it. */
export const PROFILE_CHANGE_FIELD_OPTIONS = Object.freeze(
  PROFILE_CHANGE_FIELD_KEYS.map((key) => ({ value: key, label: PROFILE_CHANGE_FIELD_LABELS[key] })),
)

/** When a decision was made, or `null` while none has been. */
function decisionMoment(value) {
  if (value === null || value === undefined) return null
  const text = formatInstant(value)
  return text === null ? null : text
}

/**
 * One request as the queue draws it.
 *
 * `fieldLabel` comes from the server's payload and is preferred; the local catalogue is the fallback
 * for a key this client does not know yet, so an added field still prints the server's own word
 * instead of a raw enum.
 */
export function describeProfileChangeRow(row) {
  const employee = row?.employee ?? null

  return {
    key: row?.id ?? '',
    employeeName: employee?.name === undefined || employee?.name === '' ? null : employee.name,
    employeeNumber: employee?.employeeNumber ?? null,
    fieldKey: row?.fieldKey ?? null,
    fieldLabel: row?.fieldLabel ?? fieldLabelOf(row?.fieldKey) ?? 'Unknown field',
    currentValue: displayValue(row?.currentValue),
    proposedValue: displayValue(row?.proposedValue),
    reason: row?.reason ?? '—',
    status: row?.status ?? null,
    statusLabel: statusLabelOf(row?.status) ?? '—',
    submitted: formatInstant(row?.submittedAt),
    decided: decisionMoment(row?.decidedAt),
    decisionComment: row?.decisionComment ?? null,
    applied: decisionMoment(row?.appliedAt),
    isOpen: row?.status === 'PENDING',
  }
}

/** The rows of one page, in the order the server sent them (oldest submission first). */
export function describeProfileChangeRows(requests) {
  if (!Array.isArray(requests)) return []
  return requests.map(describeProfileChangeRow)
}

export default {
  PROFILE_CHANGE_FIELD_OPTIONS,
  PROFILE_CHANGE_STATUS_OPTIONS,
  describeProfileChangeRow,
  describeProfileChangeRows,
  displayValue,
  fieldLabelOf,
  statusLabelOf,
  statusToneOf,
}
