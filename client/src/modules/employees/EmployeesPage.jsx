import { useState } from 'react'
import { Link } from 'react-router-dom'
import { EMPLOYEE_SORT_FIELDS, fetchEmployees } from '../../api/employees.js'
import { fetchBranches, fetchDepartments, fetchPositions } from '../../api/organisation.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Badge from '../../components/ui/Badge.jsx'
import { nextSort } from '../../components/data/tableSort.js'
import ListScreen from '../../components/records/ListScreen.jsx'
import { useList } from '../../hooks/useList.js'
import { optionsFrom, useReferenceOptions } from '../../hooks/useReferenceOptions.js'
import EmployeeForm from './components/EmployeeForm.jsx'
import { employeePath } from './paths.js'
import { useEmploymentReferences } from './useEmployees.js'
import {
  DIRECTORY_FILTER_KEYS,
  displayName,
  employeeCategoryOptions,
  employmentStatusBadge,
  keepSelectedOption,
  statusOptions,
} from './viewModel.js'

/**
 * The employee directory.
 *
 * Contract
 * - `GET /employees`, filtered by search, branch, department, position, employment status and
 *   category. Every one of those is a filter the endpoint reads; nothing is filtered in the browser.
 * - the list is paged, sorted and filtered on the server. `sort` and `order` are the endpoint's own
 *   parameter names, and only its six sortable columns are offered, because a header that sends an
 *   unsupported field makes the server answer `400`.
 * - a row is a *scope* decision by the server, not by this screen: an employee in another branch or
 *   department is not in the response at all, and a direct link to one answers `404`. The page says
 *   so once, because "the person I created is missing" is the wrong conclusion to draw from a scope
 *   rule.
 * - there is no delete, and no row action: the API has no delete route, and editing needs the whole
 *   profile that this list does not carry. A row opens the record, and the record edits.
 */
function EmployeesPage() {
  const [creating, setCreating] = useState(false)

  const branches = useReferenceOptions({
    key: 'branches:ref',
    load: ({ signal }) => fetchBranches({ pageSize: 100, signal }),
  })
  const departments = useReferenceOptions({
    key: 'departments:ref',
    load: ({ signal }) => fetchDepartments({ pageSize: 100, signal }),
  })
  const positions = useReferenceOptions({
    key: 'positions:ref',
    load: ({ signal }) => fetchPositions({ pageSize: 100, signal }),
  })
  const references = useEmploymentReferences()

  const list = useList({
    base: 'employees',
    filterKeys: DIRECTORY_FILTER_KEYS,
    sortable: EMPLOYEE_SORT_FIELDS,
    load: (query, { signal }) =>
      fetchEmployees({
        filters: query.filters,
        page: query.page,
        pageSize: query.pageSize,
        sort: query.sort,
        order: query.order,
        signal,
      }),
  })

  const branchOptions = optionsFrom(branches.rows, (row) => `${row.code} — ${row.name}`)
  const departmentOptions = optionsFrom(departments.rows, (row) => `${row.code} — ${row.name}`)
  const positionOptions = optionsFrom(positions.rows, (row) =>
    row.titleOverride === null ? row.code : `${row.code} — ${row.titleOverride}`,
  )
  const statusChoices = keepSelectedOption(statusOptions(references.statuses), list.filters.employmentStatusId)

  const filters = [
    { key: 'q', label: 'Search', placeholder: 'Search by name, number or work email' },
    {
      key: 'branchId',
      label: 'Branch',
      type: 'select',
      options: branchOptions,
      placeholder: branches.status === 'ready' ? 'All branches' : 'Branch list unavailable',
      width: '200px',
    },
    {
      key: 'departmentId',
      label: 'Department',
      type: 'select',
      options: departmentOptions,
      placeholder: departments.status === 'ready' ? 'All departments' : 'Department list unavailable',
      width: '200px',
    },
    {
      key: 'positionId',
      label: 'Position',
      type: 'select',
      options: positionOptions,
      placeholder: positions.status === 'ready' ? 'All positions' : 'Position list unavailable',
      width: '200px',
    },
    {
      key: 'employmentStatusId',
      label: 'Employment status',
      type: 'select',
      options: statusChoices,
      placeholder: references.status === 'ready' ? 'Any status' : 'Status list unavailable',
      width: '200px',
    },
    {
      key: 'employeeCategory',
      label: 'Category',
      type: 'select',
      options: employeeCategoryOptions(),
      placeholder: 'Any category',
      width: '170px',
    },
  ]

  const columns = [
    {
      key: 'lastName',
      header: 'Employee',
      sortable: true,
      render: (row) => (
        <span className="org-cell">
          <Link className="u-link" to={employeePath(row)}>
            {displayName(row.name, row.employeeNumber)}
          </Link>
          {row.name?.preferredName === null || row.name?.preferredName === undefined ? null : (
            <span className="org-cell__meta">Known as {row.name.preferredName}</span>
          )}
        </span>
      ),
    },
    {
      key: 'employeeNumber',
      header: 'Number',
      sortable: true,
      width: '130px',
      render: (row) => <span className="u-mono u-nowrap">{row.employeeNumber}</span>,
    },
    {
      key: 'position',
      header: 'Position',
      render: (row) => (
        <span className="org-cell">
          <span>{labelOfReference(row.organisationalAssignment?.position)}</span>
          <span className="org-cell__meta">{labelOfReference(row.organisationalAssignment?.department)}</span>
        </span>
      ),
    },
    {
      key: 'branch',
      header: 'Branch',
      width: '170px',
      render: (row) => labelOfReference(row.organisationalAssignment?.branch),
    },
    {
      key: 'employmentStatus',
      header: 'Status',
      width: '150px',
      render: (row) => {
        const badge = employmentStatusBadge(row)
        return (
          <Badge tone={badge.tone} dot>
            {badge.label}
          </Badge>
        )
      },
    },
  ]

  return (
    <div className="org-page">
      <ListScreen
        resource={list}
        description="One row per employee record in your scope. Branch, department and position come from the position the person holds, and the status is the employment status, not a flag."
        area="the employee directory"
        permission={PERMISSIONS.EMPLOYEE.READ}
        caption="Employees"
        columns={columns}
        filterDefinitions={filters}
        values={list.filters}
        onFilterChange={(patch) => list.setFilters({ ...list.filters, ...patch })}
        onClearFilters={list.clearFilters}
        sort={{ key: list.sort, direction: list.order }}
        onSortChange={(key) => {
          const next = nextSort({ key: list.sort, direction: list.order }, key)
          list.setSort(next.key, next.direction)
        }}
        create={{
          label: 'Add employee',
          icon: 'employees',
          permission: PERMISSIONS.EMPLOYEE.CREATE,
          onClick: () => setCreating(true),
        }}
        empty={{
          icon: 'employees',
          title: 'No employees yet',
          description:
            'An employee needs a position. Create the organisation structure first, then add the person to a position.',
          filteredTitle: 'No employee matches these filters',
          filteredDescription: 'Widen the search, choose another department or clear the filters.',
        }}
      />

      {creating ? <EmployeeForm record={null} onClose={() => setCreating(false)} /> : null}
    </div>
  )
}

/**
 * A reference as its label.
 *
 * The directory sends `{ id }` alone for a branch, department or position the caller may not read.
 * Printing the identifier would be noise dressed as data, so the cell says what it is.
 */
function labelOfReference(reference) {
  if (reference === null || reference === undefined) return '—'
  return reference.name ?? reference.title ?? reference.code ?? 'Not visible to your account'
}

export default EmployeesPage
