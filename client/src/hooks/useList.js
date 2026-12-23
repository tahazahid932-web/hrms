import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useResource } from './useResource.js'
import { DEFAULT_PAGE_SIZE, listResourceKey, readListQuery, writeListQuery } from '../lib/query.js'

/**
 * A paginated, filtered list whose state lives in the URL.
 *
 * The URL is the source of truth for what is on screen: a reload keeps the page, a link shares the
 * filter, the back button undoes a filter change, and nothing about it is stored on the device. The
 * hook itself holds no query state, so two tabs cannot disagree and a stale state cannot survive a
 * navigation.
 *
 * Changing a filter returns to page one. Keeping the page number after narrowing a filter is the
 * classic way to land on an empty table and conclude the data is gone.
 *
 * `load(query, { signal })` receives the parsed list state and must use the signal. Its identity may
 * change on every render: the resource key (`listResourceKey`) is what decides when a reload happens.
 * The key sits inside `base`'s invalidation subtree, so a write that bumps `base` reloads every page
 * and filter of this list, and a write that bumps a sibling does not.
 *
 * @param {{
 *   load: (query: { page: number, pageSize: number, sort: string|null, order: string|null,
 *     filters: Record<string, string> }, options: { signal: AbortSignal }) => Promise<unknown>,
 *   base: string,
 *   filterKeys?: readonly string[],
 *   sortable?: readonly string[],
 *   defaultPageSize?: number,
 * }} options `base` names the resource for invalidation (`employees`, `leave:requests`, …)
 */
export function useList({ load, base, filterKeys = [], sortable = [], defaultPageSize = DEFAULT_PAGE_SIZE }) {
  const [searchParams, setSearchParams] = useSearchParams()

  const query = readListQuery(searchParams, { filterKeys, sortable, defaultPageSize })
  const resource = useResource(listResourceKey(base, query), (options) => load(query, options))

  const update = useCallback(
    (patch) => {
      setSearchParams(
        (current) =>
          writeListQuery(current, { ...patch, filterKeys }, { defaultPageSize }),
        { replace: false },
      )
    },
    [filterKeys, defaultPageSize, setSearchParams],
  )

  const setFilters = useCallback(
    (filters) => update({ filters, page: 1 }),
    [update],
  )

  const setPage = useCallback((page) => update({ page }), [update])

  const setPageSize = useCallback((pageSize) => update({ pageSize, page: 1 }), [update])

  const setSort = useCallback(
    (sort, order) => update({ sort, order: sort === null ? null : (order ?? 'asc'), page: 1 }),
    [update],
  )

  const clearFilters = useCallback(() => {
    const empty = {}
    for (const filterKey of filterKeys) empty[filterKey] = null
    update({ filters: empty, sort: null, order: null, page: 1 })
  }, [filterKeys, update])

  return {
    ...resource,
    query,
    filters: query.filters,
    page: query.page,
    pageSize: query.pageSize,
    sort: query.sort,
    order: query.order,
    setFilters,
    setPage,
    setPageSize,
    setSort,
    clearFilters,
  }
}

export default useList
