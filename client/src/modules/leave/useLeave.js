import { useMemo } from 'react'
import { fetchEmployees } from '../../api/employees.js'
import {
  fetchLeavePolicies,
  fetchLeaveTypes,
} from '../../api/leaveAdmin.js'
import { fetchMyLeaveBalances } from '../../api/leave.js'
import { useResource } from '../../hooks/useResource.js'

/**
 * The reads the leave screens share.
 *
 * The two catalogues unpack their own payload: `/leave/types` and `/leave/policies` answer with a
 * bare array under `data`, not with a paged envelope, so the rows are taken from `data` itself. Both
 * keep the status, because a picker that was refused must say so rather than look empty.
 *
 * The employee list is a directory read that the queue uses to name a row: it is loaded once per
 * screen and turned into a map, because the queue payload carries employee ids and no names.
 */

function rowsOf(resource) {
  if (resource.status !== 'ready') return []
  return Array.isArray(resource.data) ? resource.data : []
}

/** The leave types. `activeOnly` is the flag the API reads as the literal string `true`. */
export function useLeaveTypes({ activeOnly = false } = {}) {
  const resource = useResource(`leave:types:${activeOnly === true ? 'active' : 'all'}`, ({ signal }) =>
    fetchLeaveTypes({ activeOnly, signal }),
  )

  return { status: resource.status, rows: rowsOf(resource), failure: resource.failure, reload: resource.reload }
}

/** The policies, optionally for one type. */
export function useLeavePolicies({ leaveTypeId } = {}) {
  const resource = useResource(`leave:policies:${leaveTypeId ?? 'all'}`, ({ signal }) =>
    fetchLeavePolicies({ leaveTypeId, signal }),
  )

  return { status: resource.status, rows: rowsOf(resource), failure: resource.failure, reload: resource.reload }
}

/** The employee directory, for the pickers and for naming a queue row. */
export function useLeaveEmployeeOptions() {
  const resource = useResource('employees:ref', ({ signal }) =>
    fetchEmployees({ pageSize: 100, sort: 'employeeNumber', order: 'asc', signal }),
  )

  const page = resource.status === 'ready' || resource.status === 'empty' ? resource.data : null
  const rows = page?.data ?? []
  const total = typeof page?.pagination?.total === 'number' ? page.pagination.total : rows.length

  const byId = useMemo(() => new Map((page?.data ?? []).map((row) => [row.id, row])), [page])

  return { status: resource.status, rows, total, byId, failure: resource.failure, reload: resource.reload }
}

/** The caller's own balance statement for one year. */
export function useMyBalances(periodYear) {
  return useResource(`leave:mine:balances:${periodYear}`, ({ signal }) =>
    fetchMyLeaveBalances({ periodYear, signal }),
  )
}

export default {
  useLeaveEmployeeOptions,
  useLeavePolicies,
  useLeaveTypes,
  useMyBalances,
}
