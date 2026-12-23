import { fetchEmployees } from '../../api/employees.js'
import { fetchBranches } from '../../api/organisation.js'
import {
  fetchScheduleAssignments,
  fetchShifts,
  fetchWorkSchedule,
  fetchWorkSchedules,
} from '../../api/schedule.js'
import { useReferenceOptions } from '../../hooks/useReferenceOptions.js'
import { useResource } from '../../hooks/useResource.js'
import { schedulesById, shiftsById } from './viewModel.js'

/**
 * The reads the schedule screens share.
 *
 * Every key sits under `schedule`, so one write — a shift saved, a pattern replaced, an assignment
 * closed — refreshes the lists, the pickers and the assignments panel together. The branch and
 * employee pickers keep the keys the rest of the product uses (`branches:ref`, `employees:ref`), so a
 * branch rename does not leave two copies of the name on screen.
 *
 * The reference reads are one page of a hundred, which is the largest page any endpoint serves. The
 * total travels with the rows, so a screen can say when it is offering a subset instead of implying
 * that a shift beyond the hundredth does not exist.
 */

/** Every shift, active or not: a pattern may name one that has since been switched off. */
export function useShifts() {
  const resource = useResource('schedule:shifts:ref', ({ signal }) =>
    fetchShifts({ pageSize: 100, sort: 'code', order: 'asc', signal }),
  )

  const rows = rowsOf(resource)

  return {
    status: resource.status,
    rows,
    total: totalOf(resource, rows),
    failure: resource.failure,
    reload: resource.reload,
    table: shiftsById(rows),
  }
}

/** Every work schedule, for the pattern picker and for naming a schedule a row only identifies. */
export function useWorkSchedules() {
  const resource = useResource('schedule:workSchedules:ref', ({ signal }) =>
    fetchWorkSchedules({ pageSize: 100, sort: 'code', order: 'asc', signal }),
  )

  const rows = rowsOf(resource)

  return {
    status: resource.status,
    rows,
    total: totalOf(resource, rows),
    failure: resource.failure,
    reload: resource.reload,
    table: schedulesById(rows),
  }
}

/** One work schedule with its seven day rows: `GET /work-schedules/:id`. */
export function useWorkSchedule(scheduleId) {
  return useResource(`schedule:workSchedule:${scheduleId}`, ({ signal }) =>
    fetchWorkSchedule(scheduleId, { signal }),
  )
}

/**
 * One employee's assignments: `GET /schedule-assignments?employeeId`.
 *
 * Not paginated — the endpoint returns every assignment the person has ever had — and not usable
 * without an employee, so a caller with no employee gets a key of its own rather than a request that
 * would answer `400` about a UUID.
 */
export function useAssignments(employeeId) {
  const chosen = typeof employeeId === 'string' && employeeId !== ''

  return useResource(`schedule:assignments:${chosen ? employeeId : 'none'}`, ({ signal }) =>
    chosen ? fetchScheduleAssignments(employeeId, { signal }) : Promise.resolve([]),
  )
}

/**
 * The people a picker can offer, with the size of the directory behind them.
 *
 * One page of the directory is the whole list this client can obtain, because there is no
 * lightweight employee lookup. A caller without `employee.read` gets a picker that says so rather
 * than an empty one.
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

/**
 * Branches, for the pattern's branch and the holiday calendar's scope.
 *
 * `branches:ref` is the key the organisation and attendance modules use, so one branch write
 * refreshes every picker in the product.
 */
export function useBranches() {
  return useReferenceOptions({
    key: 'branches:ref',
    load: ({ signal }) => fetchBranches({ pageSize: 100, signal }),
  })
}

/** The directory row behind an employee id, or `null`. */
export function employeeFrom(rows, employeeId) {
  if (typeof employeeId !== 'string') return null
  return (Array.isArray(rows) ? rows : []).find((row) => row?.id === employeeId) ?? null
}

/** An id → label table from reference rows, skipping a row that carries no usable label. */
export function labelTable(rows) {
  const table = new Map()

  for (const row of Array.isArray(rows) ? rows : []) {
    if (typeof row?.id !== 'string') continue
    const label = row.name ?? row.title ?? row.code
    if (typeof label === 'string' && label !== '') table.set(row.id, label)
  }

  return table
}

function rowsOf(resource) {
  const rows = resource?.data?.data
  return Array.isArray(rows) ? rows : []
}

function totalOf(resource, rows) {
  const total = resource?.data?.pagination?.total
  return typeof total === 'number' ? total : rows.length
}

export default useShifts
