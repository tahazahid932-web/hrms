/**
 * The query string, in one place.
 *
 * Every list endpoint on the server shares one pagination contract — `page` (from 1), `pageSize`
 * (at most 100, 20 by default), an allowlisted `sort` and an `order` of `asc` or `desc` — and one
 * convention for filters: a value the caller did not choose is absent from the string, never empty.
 * This module builds and reads that string so no API module invents its own spelling.
 *
 * Three rules are enforced here rather than trusted to the caller, because getting them wrong is
 * silent:
 *
 * - **A sort column must be one the server allows.** `parseSortQuery` on the server answers a
 *   `400` for an unsupported field, and an unknown field must never reach Prisma. Offering a column
 *   the endpoint does not sort by is a client defect, so it throws here instead of being dropped:
 *   a dropped sort looks like "the table ignores my click".
 * - **A date is a string, not a `Date`.** Business dates are `YYYY-MM-DD`; serialising a `Date`
 *   would attach a time and a zone the server did not ask for.
 * - **Pagination is not clamped in silence.** A page size outside `1…100` is a defect, not a
 *   preference to correct quietly.
 */

export const DEFAULT_PAGE_SIZE = 20
export const MAX_PAGE_SIZE = 100
export const SORT_DIRECTIONS = Object.freeze(['asc', 'desc'])

/** A query this client refused to build. Always a programming error, never a user error. */
export class QueryError extends Error {
  constructor(message) {
    super(message)
    this.name = 'QueryError'
  }
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Serialise filter values into `a=1&b=2`, preserving the order they were given in.
 *
 * `undefined`, `null` and `''` mean "the caller did not choose this" and are omitted — the server
 * then applies its own default, which is the only way an unset filter and an empty one stay
 * distinguishable.
 *
 * @param {Record<string, unknown>} values
 * @returns {string} the query string without a leading `?`, or `''`
 * @throws {QueryError}
 */
export function serialiseQuery(values = {}) {
  if (!isPlainObject(values)) throw new QueryError('query values must be a plain object')

  const search = new URLSearchParams()

  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null) continue
    if (typeof value === 'boolean') {
      search.set(key, value ? 'true' : 'false')
      continue
    }
    if (typeof value === 'number') {
      if (!Number.isInteger(value)) throw new QueryError(`${key} must be an integer`)
      search.set(key, String(value))
      continue
    }
    if (value instanceof Date) {
      throw new QueryError(`${key} must be a YYYY-MM-DD string, not a Date`)
    }
    if (typeof value !== 'string') throw new QueryError(`${key} must be a string, boolean or integer`)

    const trimmed = value.trim()
    if (trimmed === '') continue
    search.set(key, trimmed)
  }

  return search.toString()
}

/**
 * Keep only the filters a given endpoint reads.
 *
 * The server *ignores* an unknown query parameter (`parseListQuery`), so a filter sent under another
 * endpoint's spelling comes back as an unfiltered list that looks like data. Each API module passes
 * its own allowlist here, and this is the only place that decides what it may send.
 *
 * @param {Record<string, unknown>|undefined|null} filters
 * @param {readonly string[]} allowed
 * @returns {Record<string, unknown>|undefined} `undefined` when there was nothing to filter on
 */
export function pickFilters(filters, allowed) {
  if (!isPlainObject(filters)) return undefined

  const kept = {}
  for (const key of allowed) {
    if (Object.hasOwn(filters, key)) kept[key] = filters[key]
  }
  return Object.keys(kept).length > 0 ? kept : undefined
}

/**
 * Build the query string for one list request.
 *
 * @param {{
 *   filters?: Record<string, unknown>,
 *   page?: number,
 *   pageSize?: number,
 *   sort?: string|null,
 *   order?: 'asc'|'desc'|null,
 *   sortable?: readonly string[]|null,
 * }} [options] `sortable` is the endpoint's allowlist; omit it for an endpoint that cannot sort
 * @returns {string} `''` or `?a=1&b=2`
 * @throws {QueryError}
 */
export function buildListQuery({ filters, page, pageSize, sort, order, sortable = null } = {}) {
  const values = { ...(isPlainObject(filters) ? filters : {}) }

  if (page !== undefined && page !== null) {
    if (!Number.isInteger(page) || page < 1) throw new QueryError('page must be an integer of at least 1')
    values.page = page
  }

  if (pageSize !== undefined && pageSize !== null) {
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
      throw new QueryError(`pageSize must be an integer between 1 and ${MAX_PAGE_SIZE}`)
    }
    values.pageSize = pageSize
  }

  if (sort !== undefined && sort !== null && sort !== '') {
    if (!Array.isArray(sortable)) {
      throw new QueryError('this endpoint does not sort, so no sort column may be sent')
    }
    if (!sortable.includes(sort)) {
      throw new QueryError(`sort must be one of: ${sortable.join(', ')}`)
    }
    values.sort = sort
  }

  if (order !== undefined && order !== null && order !== '') {
    if (!SORT_DIRECTIONS.includes(order)) throw new QueryError('order must be "asc" or "desc"')
    values.order = order
  }

  const query = serialiseQuery(values)
  return query === '' ? '' : `?${query}`
}

/**
 * Read list state back out of a URL search string.
 *
 * The URL is the source of truth for what a list is showing: it survives a reload, a shared link
 * and the back button, and it holds no credentials. Junk is ignored rather than thrown — a
 * hand-edited URL must open the list on page one, not crash the screen.
 *
 * @template {string} K
 * @param {string|URLSearchParams} search
 * @param {{ filterKeys?: readonly K[], sortable?: readonly string[], defaultPageSize?: number }} [options]
 * @returns {{ page: number, pageSize: number, sort: string|null, order: string|null,
 *   filters: Record<string, string> }}
 */
export function readListQuery(
  search,
  { filterKeys = [], sortable = [], defaultPageSize = DEFAULT_PAGE_SIZE } = {},
) {
  const params = typeof search === 'string' ? new URLSearchParams(search) : new URLSearchParams(search)

  const rawPage = params.get('page')
  const page = rawPage !== null && /^\d+$/.test(rawPage) ? Math.max(1, Number(rawPage)) : 1

  const rawPageSize = params.get('pageSize')
  const pageSize =
    rawPageSize !== null && /^\d+$/.test(rawPageSize)
      ? Math.min(MAX_PAGE_SIZE, Math.max(1, Number(rawPageSize)))
      : defaultPageSize

  const rawSort = params.get('sort')
  const sort = rawSort !== null && sortable.includes(rawSort) ? rawSort : null

  const rawOrder = params.get('order')
  const order = sort === null ? null : SORT_DIRECTIONS.includes(rawOrder) ? rawOrder : 'asc'

  const filters = {}
  for (const key of filterKeys) {
    const value = params.get(key)
    if (value === null || value === '') continue
    filters[key] = value
  }

  return { page, pageSize, sort, order, filters }
}

/**
 * Write list state into a URL search string, keeping every parameter this module does not own.
 *
 * Defaults are removed rather than written, so `?page=1&pageSize=20` is not a state a link can hold
 * and a page-one list has a clean address.
 *
 * @param {string|URLSearchParams} search
 * @param {{ page?: number, pageSize?: number, sort?: string|null, order?: string|null,
 *   filters?: Record<string, unknown>, filterKeys?: readonly string[] }} patch
 * @param {{ defaultPageSize?: number }} [options]
 * @returns {string}
 */
export function writeListQuery(search, patch = {}, { defaultPageSize = DEFAULT_PAGE_SIZE } = {}) {
  const params = new URLSearchParams(typeof search === 'string' ? search : String(search))

  if (patch.filters !== undefined) {
    for (const key of patch.filterKeys ?? Object.keys(patch.filters)) params.delete(key)

    for (const [key, value] of Object.entries(patch.filters)) {
      if (value === undefined || value === null) continue
      const text = typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value).trim()
      if (text === '') continue
      params.set(key, text)
    }
  }

  if (patch.page !== undefined) {
    if (patch.page === null || patch.page <= 1) params.delete('page')
    else params.set('page', String(patch.page))
  }

  if (patch.pageSize !== undefined) {
    if (patch.pageSize === null || patch.pageSize === defaultPageSize) params.delete('pageSize')
    else params.set('pageSize', String(patch.pageSize))
  }

  if (patch.sort !== undefined) {
    if (patch.sort === null || patch.sort === '') params.delete('sort')
    else params.set('sort', patch.sort)
  }

  if (patch.order !== undefined) {
    if (patch.order === null || patch.order === '' || patch.sort === null) params.delete('order')
    else params.set('order', patch.order)
  }

  return params.toString()
}

/**
 * The identity of one list request, used as the reload key.
 *
 * Two states with the same key ask the server for the same rows; anything else — a different
 * filter, page, size or sort — is a different request.
 */
export function listKey({ page = 1, pageSize = DEFAULT_PAGE_SIZE, sort = null, order = null, filters = {} } = {}) {
  return serialiseQuery({
    ...filters,
    page: page === 1 ? null : page,
    pageSize: pageSize === DEFAULT_PAGE_SIZE ? null : pageSize,
    sort,
    order: sort === null ? null : order,
  })
}

/**
 * The identity of one list read: the resource it belongs to, and the query that produced it.
 *
 * The `:list` segment is what keeps a list inside its resource's invalidation subtree. A key of
 * `employees?page=2` would not be invalidated by a bump of `employees`, because the registry matches
 * on `:` segments (`lib/invalidation.js`); `employees:list?page=2` is.
 *
 * @param {string} base the resource name a mutation names (`employees`, `leave:requests`, …)
 * @param {object} query the parsed list state
 */
export function listResourceKey(base, query) {
  return `${base}:list?${listKey(query)}`
}

/**
 * What a pagination block means for the controls, from the server's own four numbers.
 *
 * `totalPages` is trusted when present; it is computed from a count the server made, and deriving it
 * again from a partial page would only disagree with the truth.
 *
 * @param {{ page?: number, pageSize?: number, total?: number, totalPages?: number }|null} pagination
 */
export function paginationView(pagination) {
  if (!isPlainObject(pagination)) {
    return { page: 1, pageSize: DEFAULT_PAGE_SIZE, total: 0, totalPages: 0, hasPrevious: false, hasNext: false }
  }

  const page = Number.isInteger(pagination.page) && pagination.page > 0 ? pagination.page : 1
  const pageSize =
    Number.isInteger(pagination.pageSize) && pagination.pageSize > 0
      ? pagination.pageSize
      : DEFAULT_PAGE_SIZE
  const total = Number.isInteger(pagination.total) && pagination.total >= 0 ? pagination.total : 0
  const totalPages =
    Number.isInteger(pagination.totalPages) && pagination.totalPages >= 0
      ? pagination.totalPages
      : pageSize > 0
        ? Math.ceil(total / pageSize)
        : 0

  return { page, pageSize, total, totalPages, hasPrevious: page > 1, hasNext: page < totalPages }
}

/**
 * The rows a page covers, and the sentence a pager shows.
 *
 * `from` and `to` are 1-based and inclusive; both are 0 when there is nothing to count. The text uses
 * an en dash, not a hyphen, because it is a range and a screen reader reads "1 to 20" from it either
 * way while sighted users read a range.
 *
 * The numbers come from the page the server answered, never from `page * pageSize` guessed again: a
 * deleted row between two requests would make a guessed range disagree with the table underneath it.
 *
 * @param {{ page?: number, pageSize?: number, total?: number, totalPages?: number }|null} pagination
 * @returns {{ from: number, to: number, total: number, text: string }}
 */
export function paginationRange(pagination) {
  const { page, pageSize, total } = paginationView(pagination)

  if (total === 0) return { from: 0, to: 0, total: 0, text: 'No rows' }

  const from = (page - 1) * pageSize + 1
  const to = Math.min(page * pageSize, total)

  return { from, to, total, text: `${from}\u2013${to} of ${total}` }
}

/**
 * How many filters the caller has actually set.
 *
 * A filter whose value is empty, `null` or `undefined` is not a filter: `readListQuery` never puts one
 * in the URL, so counting one would make "Clear filters" appear with nothing to clear. This is the
 * number a toolbar uses for its button and its badge.
 *
 * @param {Record<string, unknown>|null|undefined} filters
 * @returns {number}
 */
export function countActiveFilters(filters) {
  if (!isPlainObject(filters)) return 0

  let count = 0
  for (const value of Object.values(filters)) {
    if (value === undefined || value === null) continue
    if (typeof value === 'string' && value.trim() === '') continue
    count += 1
  }
  return count
}

/** A value the request cannot be made without. Throws rather than sending a request that must fail. */
export function requireValue(value, name) {
  if (value === undefined || value === null || value === '') {
    throw new QueryError(`${name} is required for this request`)
  }
  return value
}
