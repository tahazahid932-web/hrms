import {
  CORRECTION_STATUSES,
  DOCUMENT_STATUSES as DOCUMENT_STATUS_VALUES,
  LEAVE_APPLICATION_STATUSES,
} from '../domain/enums.js'
import { ValidationError } from '../utils/AppError.js'
import { parseListQuery } from './common.js'
import { parseDateRange } from './attendance.validation.js'

/**
 * Query rules for the employee self-service request and document reads (ESS-04/05).
 *
 * Two shapes are being validated, and neither of them can carry an employee identifier: the
 * employee is resolved by the route guard from the session, so there is nothing here for a caller
 * to substitute.
 *
 * The request list merges two modules whose status vocabularies differ, so `status` is checked
 * against the union of both and each source applies the codes it knows. A code the selected
 * `type` does not use is therefore a valid filter that matches nothing, not a validation error —
 * the alternative would be a filter whose meaning changed with another parameter.
 */

export const REQUEST_TYPE = Object.freeze({
  LEAVE: 'leave',
  CORRECTION: 'correction',
})

export const REQUEST_TYPES = Object.freeze([REQUEST_TYPE.LEAVE, REQUEST_TYPE.CORRECTION])

/**
 * The deepest page the merged list will serve.
 *
 * A merge of two sources cannot be paginated by the database: the page is cut after both sides
 * are read, so `skip + pageSize` rows are read from each source. The window is bounded here, before
 * any query runs, and the refusal names the filters that would bring the history into reach. At the
 * default page size that is fifty pages of one employee's requests.
 */
export const MAX_MERGE_WINDOW = 1000

/** The widest `from`–`to` window a request list accepts. The range *is* the bound on the merge. */
export const MAX_REQUEST_RANGE_DAYS = 1095

const REQUEST_STATUSES = Object.freeze([
  ...LEAVE_APPLICATION_STATUSES,
  ...CORRECTION_STATUSES,
])

const DOCUMENT_STATUSES = Object.freeze([...DOCUMENT_STATUS_VALUES])

const REQUEST_FILTERS = Object.freeze({
  type: { type: 'enum', values: REQUEST_TYPES },
  status: { type: 'enum', values: REQUEST_STATUSES },
})

const DOCUMENT_FILTERS = Object.freeze({
  status: { type: 'enum', values: DOCUMENT_STATUSES },
})

/**
 * `GET /ess/requests` — the merged list.
 *
 * @param {object} query the raw query string
 * @returns {{ type: string|null, status: string|null, from: string|null, to: string|null,
 *   page: number, pageSize: number, skip: number, take: number }}
 */
export function parseRequestsQuery(query = {}) {
  const parsed = parseListQuery(query, { filters: REQUEST_FILTERS })
  const range = parseDateRange(query, { maxDays: MAX_REQUEST_RANGE_DAYS })

  if (parsed.skip + parsed.take > MAX_MERGE_WINDOW) {
    throw new ValidationError('Invalid query parameters', [
      {
        field: 'page',
        message: `is beyond the deepest page this list serves; narrow it with "from", "to", "type" or "status"`,
      },
    ])
  }

  return {
    type: parsed.filters.type ?? null,
    status: parsed.filters.status ?? null,
    from: range.from,
    to: range.to,
    fromDate: range.fromDate,
    toDate: range.toDate,
    page: parsed.page,
    pageSize: parsed.pageSize,
    skip: parsed.skip,
    take: parsed.take,
  }
}

/** One of `leave` or `correction`, from the path. */
export function parseRequestTypeParam(value) {
  if (!REQUEST_TYPES.includes(value)) {
    throw new ValidationError('Validation failed', [
      { field: 'type', message: `must be one of: ${REQUEST_TYPES.join(', ')}` },
    ])
  }

  return value
}

/**
 * `GET /ess/documents` — the document centre.
 *
 * @param {object} query the raw query string
 * @returns {{ status: string|null, page: number, pageSize: number, skip: number, take: number }}
 */
export function parseDocumentsQuery(query = {}) {
  const parsed = parseListQuery(query, { filters: DOCUMENT_FILTERS })

  return {
    status: parsed.filters.status ?? null,
    page: parsed.page,
    pageSize: parsed.pageSize,
    skip: parsed.skip,
    take: parsed.take,
  }
}
