import { fetchEmployee, fetchEmployees } from '../../api/employees.js'
import { useReferenceOptions } from '../../hooks/useReferenceOptions.js'
import { useResource } from '../../hooks/useResource.js'
import { observedReferences } from './viewModel.js'

/**
 * Reads the employee screens share.
 *
 * Every key sits under `employees`, so a write that bumps that key refreshes the directory, the
 * profile and the reference lists together, and a write to another module refreshes none of them.
 */

/** One employee's profile: `GET /employees/:id`. A record outside the caller's scope is a `404`. */
export function useEmployee(employeeId) {
  return useResource(`employees:detail:${employeeId}`, ({ signal }) => fetchEmployee(employeeId, { signal }))
}

/**
 * The employment statuses and types that are in use.
 *
 * There is no dictionary endpoint for either table, so the only identifiers the client can obtain are
 * the ones attached to employees it is allowed to read. One page of the directory (the maximum the
 * endpoint serves) is folded into the option lists a picker can offer. A deployment with no employees
 * yet has no observed values, which is why the forms accept an identifier typed by hand as a last
 * resort — see `AGENTS.md`.
 *
 * The read is a normal `useResource`, so a caller without `employee.read` learns that the picker is
 * refused rather than being told there are no statuses.
 */
export function useEmploymentReferences() {
  const resource = useReferenceOptions({
    key: 'employees:references',
    load: ({ signal }) => fetchEmployees({ pageSize: 100, sort: 'employeeNumber', order: 'asc', signal }),
  })

  const { statuses, types } = observedReferences(resource.rows)

  return { ...resource, statuses, types }
}

export default useEmployee
