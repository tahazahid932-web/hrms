import { fetchEmployees } from '../../api/employees.js'
import { fetchBranches, fetchDepartments } from '../../api/organisation.js'
import { fetchRecord } from '../../api/attendanceAdmin.js'
import { useReferenceOptions } from '../../hooks/useReferenceOptions.js'
import { useResource } from '../../hooks/useResource.js'

/**
 * The reads the attendance screens share.
 *
 * Every key sits under `attendance`, so one write — a direct correction, a decision, an absence run —
 * refreshes the record, the lists, the report and the queue together, and a write in another module
 * refreshes none of them. The reference reads keep the keys the rest of the product uses
 * (`branches:ref`, `departments:ref`, `employees:ref`), so one branch rename does not leave two copies
 * of the name on screen.
 *
 * The list screens are not here: they read through `useList`, because their filters belong in the
 * URL. Only the single-record read and the reference lists are hooks of their own.
 */

/** One record: `GET /attendance/:id`. A record outside the caller's scope is a `404`. */
export function useRecord(recordId) {
  return useResource(`attendance:record:${recordId}`, ({ signal }) => fetchRecord(recordId, { signal }))
}

/**
 * The people a picker can offer, with the size of the directory behind them.
 *
 * One page of the directory — the maximum any endpoint serves — is the whole list this client can
 * obtain, because there is no lightweight employee lookup. `total` is the server's own count, so a
 * screen can say when it offers a subset instead of implying that a colleague has no attendance. A
 * caller without `employee.read` (an operations manager reads attendance but not the directory) gets a
 * picker that says so rather than an empty one, which is the difference between "you cannot" and
 * "there are none".
 */
export function useEmployeeOptions() {
  const resource = useResource('employees:ref', ({ signal }) =>
    fetchEmployees({ pageSize: 100, sort: 'employeeNumber', order: 'asc', signal }),
  )

  const rows = resource.status === 'ready' || resource.status === 'empty' ? (resource.data?.data ?? []) : []
  const total =
    typeof resource.data?.pagination?.total === 'number' ? resource.data.pagination.total : rows.length

  return { status: resource.status, rows, total, failure: resource.failure, reload: resource.reload }
}

/** Branches: the branch filter, and the name of a branch a payload only identifies. */
export function useBranches() {
  return useReferenceOptions({
    key: 'branches:ref',
    load: ({ signal }) => fetchBranches({ pageSize: 100, signal }),
  })
}

/** Departments: the department filter, and the report's department grouping. */
export function useDepartments() {
  return useReferenceOptions({
    key: 'departments:ref',
    load: ({ signal }) => fetchDepartments({ pageSize: 100, signal }),
  })
}

/**
 * An id → name table from reference rows.
 *
 * Used for payloads that carry an organisation id and no name — a record's employee, a report's group.
 * A row without a usable label is left out of the table, so the caller falls back to "not in the lists
 * your account can read" instead of printing `undefined`.
 */
export function labelTable(rows) {
  const table = new Map()

  for (const row of Array.isArray(rows) ? rows : []) {
    if (typeof row?.id !== 'string') continue
    const label = row.name ?? row.title ?? row.code
    if (typeof label === 'string' && label !== '') table.set(row.id, label)
  }

  return table
}

export default useRecord
