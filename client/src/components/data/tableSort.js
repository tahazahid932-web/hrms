/**
 * Sorting a table, as a state machine.
 *
 * Three states per column, in the order a reader expects: ascending, descending, unsorted. Sorting a
 * different column starts again at ascending, because carrying the previous direction across is how
 * a table ends up showing "descending by name" when the reader asked about dates.
 */

const DIRECTIONS = Object.freeze(['asc', 'desc'])

export const UNSORTED = Object.freeze({ key: null, direction: null })

/**
 * @param {{ key: string|null, direction: 'asc'|'desc'|null }} current
 * @param {string} key
 * @returns {{ key: string|null, direction: 'asc'|'desc'|null }}
 */
export function nextSort(current, key) {
  if (typeof key !== 'string' || key === '') return UNSORTED
  if (current?.key !== key) return { key, direction: 'asc' }
  if (current.direction === 'asc') return { key, direction: 'desc' }
  return UNSORTED
}

/** The `aria-sort` value a column header must carry. */
export function ariaSortFor(sort, key) {
  if (sort?.key !== key || DIRECTIONS.includes(sort?.direction) !== true) return 'none'
  return sort.direction === 'asc' ? 'ascending' : 'descending'
}

function compareValues(left, right) {
  if (left === right) return 0
  if (left === null || left === undefined) return 1
  if (right === null || right === undefined) return -1
  if (typeof left === 'number' && typeof right === 'number') return left < right ? -1 : 1
  return String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: 'base' })
}

/**
 * Sort a copy of the rows. Missing values sort last in both directions, so an empty column does not
 * fill the top of the table.
 *
 * @param {Array<object>} rows
 * @param {{ key: string|null, direction: 'asc'|'desc'|null }} sort
 * @param {(row: object, key: string) => unknown} [accessor]
 */
export function sortRows(rows, sort, accessor = (row, key) => row?.[key]) {
  if (!Array.isArray(rows)) return []
  if (sort?.key === null || sort?.key === undefined) return [...rows]

  const factor = sort.direction === 'desc' ? -1 : 1
  const key = sort.key

  return [...rows].sort((left, right) => {
    const a = accessor(left, key)
    const b = accessor(right, key)
    const aMissing = a === null || a === undefined
    const bMissing = b === null || b === undefined

    if (aMissing && bMissing) return 0
    if (aMissing) return 1
    if (bMissing) return -1

    return compareValues(a, b) * factor
  })
}

/**
 * The sort key and direction as query parameters, or an empty object when unsorted.
 *
 * The names are the server's: `parseSortQuery` reads `sort` and `order`, and ignores `orderBy`. A
 * query built with the wrong name is not an error the server reports — it returns the default order,
 * which looks like a table that ignores its own header.
 */
export function sortToQuery(sort) {
  if (sort?.key === null || sort?.key === undefined) return {}
  return { sort: sort.key, order: sort.direction === 'desc' ? 'desc' : 'asc' }
}
