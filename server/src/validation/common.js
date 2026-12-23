import { ValidationError } from '../utils/AppError.js'

export const DEFAULT_PAGE_SIZE = 20
export const MAX_PAGE_SIZE = 100

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CURRENCY_PATTERN = /^[A-Z]{3}$/
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

export function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function fail(message) {
  return { ok: false, error: message }
}

function ok(value) {
  return { ok: true, value }
}

/**
 * Parse one value against one rule.
 *
 * Rule shape: `{ type, required?, nullable?, min?, max?, values?, allowEmpty? }`.
 * Types: `string`, `enum`, `uuid`, `boolean`, `integer`, `number`, `currency`, `month`, `date`,
 * `json`, `stringArray`.
 * Lengths and bounds come from the column definitions in the approved schema; no rule
 * here encodes a business policy.
 */
function parseValue(raw, rule) {
  if (raw === null || raw === undefined) {
    if (rule.nullable) return ok(null)
    return fail('must not be null')
  }

  switch (rule.type) {
    case 'string': {
      if (typeof raw !== 'string') return fail('must be a string')
      const value = rule.trim === false ? raw : raw.trim()
      if (value === '') {
        return rule.allowEmpty ? ok(value) : fail('must not be empty')
      }
      if (rule.min !== undefined && value.length < rule.min) {
        return fail(`must be at least ${rule.min} characters`)
      }
      if (rule.max !== undefined && value.length > rule.max) {
        return fail(`must be at most ${rule.max} characters`)
      }
      return ok(value)
    }

    case 'enum': {
      if (typeof raw !== 'string') return fail('must be a string')
      if (!rule.values.includes(raw)) {
        return fail(`must be one of: ${rule.values.join(', ')}`)
      }
      return ok(raw)
    }

    case 'uuid': {
      if (typeof raw !== 'string' || !UUID_PATTERN.test(raw)) return fail('must be a UUID')
      return ok(raw)
    }

    case 'boolean': {
      if (typeof raw !== 'boolean') return fail('must be a boolean')
      return ok(raw)
    }

    case 'integer': {
      if (typeof raw !== 'number' || !Number.isInteger(raw)) return fail('must be an integer')
      if (rule.min !== undefined && raw < rule.min) return fail(`must be >= ${rule.min}`)
      if (rule.max !== undefined && raw > rule.max) return fail(`must be <= ${rule.max}`)
      return ok(raw)
    }

    case 'number': {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return fail('must be a number')
      if (rule.min !== undefined && raw < rule.min) return fail(`must be >= ${rule.min}`)
      if (rule.max !== undefined && raw > rule.max) return fail(`must be <= ${rule.max}`)
      return ok(raw)
    }

    case 'currency': {
      if (typeof raw !== 'string' || !CURRENCY_PATTERN.test(raw)) {
        return fail('must be a three-letter ISO 4217 code in upper case')
      }
      return ok(raw)
    }

    /**
     * Calendar date as `YYYY-MM-DD`. Returns a `Date` at UTC midnight, which is how Prisma
     * hands a `@db.Date` column to the driver. A date that does not exist in the calendar
     * (`2026-02-30`) is rejected rather than rolled forward.
     */
    case 'date': {
      if (typeof raw !== 'string') return fail('must be a date string in YYYY-MM-DD format')
      const match = DATE_PATTERN.exec(raw)
      if (match === null) return fail('must be a date string in YYYY-MM-DD format')

      const [, year, month, day] = match.map(Number)
      const parsed = new Date(Date.UTC(year, month - 1, day))

      if (
        parsed.getUTCFullYear() !== year ||
        parsed.getUTCMonth() !== month - 1 ||
        parsed.getUTCDate() !== day
      ) {
        return fail('is not a valid calendar date')
      }

      return ok(parsed)
    }

    /**
     * A wall-clock time of day, `HH:MM`. Returned as a `Date` on 1970-01-01 UTC so it can be stored
     * in a `@db.Time` column, which carries no date and no timezone.
     */
    case 'time': {
      if (typeof raw !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) {
        return fail('must be a time of day in HH:MM format')
      }

      const [hour, minute] = raw.split(':').map(Number)

      return ok(new Date(Date.UTC(1970, 0, 1, hour, minute)))
    }

    /**
     * An absolute instant. The value must carry an explicit zone (`Z` or `±HH:MM`): a timestamp
     * without one would be interpreted in the server's local timezone, which is exactly the
     * ambiguity attendance must never inherit.
     */
    case 'datetime': {
      if (typeof raw !== 'string') return fail('must be an ISO-8601 timestamp with a timezone')
      const parsed = new Date(raw)
      if (Number.isNaN(parsed.getTime())) return fail('must be an ISO-8601 timestamp with a timezone')
      if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(raw)) {
        return fail('must include a timezone, for example 2026-12-21T09:00:00Z')
      }
      return ok(parsed)
    }

    case 'month': {
      if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 12) {
        return fail('must be an integer between 1 and 12')
      }
      return ok(raw)
    }

    /**
     * Arbitrary JSON. The value is passed through untouched: bounding depth and
     * redacting secrets is the audit writer's job, not the validator's.
     */
    case 'json': {
      return ok(raw)
    }

    case 'stringArray': {
      if (!Array.isArray(raw)) return fail('must be an array')
      if (rule.maxItems !== undefined && raw.length > rule.maxItems) {
        return fail(`must contain at most ${rule.maxItems} items`)
      }
      const items = []
      for (const item of raw) {
        if (typeof item !== 'string') return fail('must contain only strings')
        const value = item.trim()
        if (value === '') return fail('must not contain empty strings')
        if (rule.max !== undefined && value.length > rule.max) {
          return fail(`items must be at most ${rule.max} characters`)
        }
        items.push(value)
      }
      return ok(items)
    }

    default:
      throw new Error(`Unsupported validation rule type: ${rule.type}`)
  }
}

/**
 * Validate a JSON body against a rule table.
 *
 * Unknown fields are rejected: a client that sends `taxIdentifier` or a typo must not
 * believe the value was stored. `partial` relaxes only the `required` check, so PATCH
 * bodies may carry a subset of the fields.
 *
 * @returns {Record<string, unknown>} only the provided, validated fields
 * @throws {ValidationError} with a `details` entry per problem
 */
export function validatePayload(payload, rules, { partial = false } = {}) {
  if (!isPlainObject(payload)) {
    throw new ValidationError('Request body must be a JSON object')
  }

  const errors = []
  const values = {}

  for (const key of Object.keys(payload)) {
    if (!Object.hasOwn(rules, key)) {
      errors.push({ field: key, message: 'is not a writable field' })
    }
  }

  for (const [field, rule] of Object.entries(rules)) {
    const present = Object.hasOwn(payload, field)

    if (!present) {
      if (rule.required && !partial) errors.push({ field, message: 'is required' })
      continue
    }

    const parsed = parseValue(payload[field], rule)
    if (parsed.ok) {
      values[field] = parsed.value
    } else {
      errors.push({ field, message: parsed.error })
    }
  }

  if (errors.length > 0) {
    throw new ValidationError('Validation failed', errors)
  }

  return values
}

function parseQueryBoolean(value, field, errors) {
  if (value === 'true') return true
  if (value === 'false') return false
  errors.push({ field, message: 'must be "true" or "false"' })
  return undefined
}

function parseQueryInteger(value, field, errors, { min, max }) {
  if (!/^-?\d+$/.test(value)) {
    errors.push({ field, message: 'must be an integer' })
    return undefined
  }
  const parsed = Number(value)
  if ((min !== undefined && parsed < min) || (max !== undefined && parsed > max)) {
    errors.push({ field, message: `must be between ${min} and ${max}` })
    return undefined
  }
  return parsed
}

/**
 * Validate pagination and filters from a query string.
 *
 * Unknown query parameters are ignored so clients can send cache-busting or sorting
 * hints; unlike a request body, a query string carries no write intent.
 *
 * @returns {{ page: number, pageSize: number, skip: number, take: number, filters: Record<string, unknown> }}
 */
export function parseListQuery(
  query = {},
  { filters = {}, defaultPageSize = DEFAULT_PAGE_SIZE } = {},
) {
  const errors = []
  const source = isPlainObject(query) ? query : {}

  const page =
    source.page === undefined
      ? 1
      : parseQueryInteger(source.page, 'page', errors, { min: 1, max: 100_000 })

  const pageSize =
    source.pageSize === undefined
      ? defaultPageSize
      : parseQueryInteger(source.pageSize, 'pageSize', errors, { min: 1, max: MAX_PAGE_SIZE })

  const parsedFilters = {}

  for (const [field, rule] of Object.entries(filters)) {
    const raw = source[field]
    if (raw === undefined) continue
    if (typeof raw !== 'string') {
      errors.push({ field, message: 'must be a single value' })
      continue
    }

    switch (rule.type) {
      case 'boolean':
        parsedFilters[field] = parseQueryBoolean(raw, field, errors)
        break
      case 'integer':
        parsedFilters[field] = parseQueryInteger(raw, field, errors, rule)
        break
      case 'enum':
        if (!rule.values.includes(raw)) {
          errors.push({ field, message: `must be one of: ${rule.values.join(', ')}` })
        } else {
          parsedFilters[field] = raw
        }
        break
      case 'uuid':
        if (!UUID_PATTERN.test(raw)) {
          errors.push({ field, message: 'must be a UUID' })
        } else {
          parsedFilters[field] = raw
        }
        break
      case 'string': {
        const value = raw.trim()
        if (value === '') {
          errors.push({ field, message: 'must not be empty' })
        } else if (rule.max !== undefined && value.length > rule.max) {
          errors.push({ field, message: `must be at most ${rule.max} characters` })
        } else {
          parsedFilters[field] = value
        }
        break
      }
      default:
        throw new Error(`Unsupported filter rule type: ${rule.type}`)
    }
  }

  if (errors.length > 0) {
    throw new ValidationError('Invalid query parameters', errors)
  }

  return {
    page,
    pageSize,
    skip: (page - 1) * pageSize,
    take: pageSize,
    filters: parsedFilters,
  }
}

/**
 * Validate an explicit sort instruction against an allowlist.
 *
 * `orderBy` is handed to Prisma, so the field name may never come from the query string
 * unchecked. An unknown field or direction is a validation error rather than a silent default,
 * because a client that asked for an unsupported sort should not believe it was applied.
 *
 * @param {{ sort?: string, order?: string }} query
 * @param {{ fields: string[], defaultField: string, defaultOrder?: 'asc'|'desc' }} options
 * @returns {Record<string, 'asc'|'desc'>}
 */
export function parseSortQuery(query, { fields, defaultField, defaultOrder = 'asc' }) {
  const source = isPlainObject(query) ? query : {}
  const errors = []

  let field = defaultField
  let order = defaultOrder

  if (source.sort !== undefined) {
    if (typeof source.sort !== 'string' || !fields.includes(source.sort)) {
      errors.push({ field: 'sort', message: `must be one of: ${fields.join(', ')}` })
    } else {
      field = source.sort
    }
  }

  if (source.order !== undefined) {
    if (source.order !== 'asc' && source.order !== 'desc') {
      errors.push({ field: 'order', message: 'must be "asc" or "desc"' })
    } else {
      order = source.order
    }
  }

  if (errors.length > 0) throw new ValidationError('Invalid query parameters', errors)

  return { [field]: order }
}

/** Validate a path identifier. */
export function parseIdParam(value, field = 'id') {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new ValidationError('Validation failed', [{ field, message: 'must be a UUID' }])
  }
  return value
}
