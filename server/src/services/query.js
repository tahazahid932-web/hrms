/** Small helpers shared by the reference-data services. */

export function buildPagination({ page, pageSize }, total) {
  return {
    page,
    pageSize,
    total,
    totalPages: pageSize > 0 ? Math.ceil(total / pageSize) : 0,
  }
}

/** Case-insensitive `contains` across the given columns, for the `q` filter. */
export function searchFilter(term, fields) {
  if (!term) return null
  return { OR: fields.map((field) => ({ [field]: { contains: term, mode: 'insensitive' } })) }
}

/** Prisma returns `Decimal` for numeric columns; JSON needs a plain number. */
export function toNumberOrNull(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return value
  if (typeof value === 'object' && typeof value.toNumber === 'function') return value.toNumber()
  const parsed = Number(value)
  return Number.isNaN(parsed) ? null : parsed
}
