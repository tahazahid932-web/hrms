import { useState } from 'react'
import { Link } from 'react-router-dom'
import { LEAVE_SORT_FIELDS, fetchLeaveRequests } from '../../api/leaveAdmin.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import RowActions from '../../components/data/RowActions.jsx'
import { nextSort } from '../../components/data/tableSort.js'
import ListScreen from '../../components/records/ListScreen.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import useList from '../../hooks/useList.js'
import { optionsFrom } from '../../hooks/useReferenceOptions.js'
import { usePermissions } from '../../hooks/usePermissions.js'
import {
  APPLICATION_STATUSES,
  describeApplicationRow,
  employeeName,
  employeeOptionLabel,
  statusOptions,
} from './viewModel.js'
import { leaveRequestPath } from './paths.js'
import { useLeaveEmployeeOptions, useLeaveTypes } from './useLeave.js'
import DecisionDialog from './components/DecisionDialog.jsx'
import { ApplicationStatusBadge } from './components/StatusBadge.jsx'

/**
 * Every leave application in the caller's scope.
 *
 * Contract
 * - `GET /leave/requests` is **page-based**: `page`, `pageSize`, `sort` over four columns and five
 *   filters. It is not the approval queue, which is cursor-based and lives on its own screen; giving
 *   the two the same pager would misdescribe one of them.
 * - reading needs `leave.read`. The decision buttons need `leave.approve`, so a row without them is a
 *   row this account may read and not decide — the list is not hidden from it.
 * - `from` and `to` are business dates (`YYYY-MM-DD`) over the leave window, not over the submission
 *   date. The screen says which, because "leave in March" and "requests submitted in March" are
 *   different questions with the same two inputs.
 * - a decision reloads the list through the `leave` invalidation key rather than editing the row: the
 *   row's status, its days and the employee's balance all moved.
 */

const FILTER_KEYS = ['status', 'leaveTypeId', 'employeeId', 'from', 'to']

function LeaveRequestsPage() {
  const types = useLeaveTypes()
  const employees = useLeaveEmployeeOptions()
  const { permitted } = usePermissions()

  const [decision, setDecision] = useState(null)

  const list = useList({
    base: 'leave:requests',
    filterKeys: FILTER_KEYS,
    sortable: LEAVE_SORT_FIELDS,
    load: async (query, { signal }) => {
      const page = await fetchLeaveRequests({
        filters: query.filters,
        from: query.filters.from,
        to: query.filters.to,
        page: query.page,
        pageSize: query.pageSize,
        sort: query.sort,
        order: query.order,
        signal,
      })

      return { ...page, data: page.data.map(describeApplicationRow) }
    },
  })

  const filters = [
    {
      key: 'status',
      label: 'State',
      type: 'select',
      options: statusOptions(),
      placeholder: 'Every state',
      width: '180px',
    },
    {
      key: 'leaveTypeId',
      label: 'Type',
      type: 'select',
      options: optionsFrom(types.rows, (row) => row.name),
      placeholder: types.status === 'ready' ? 'All types' : 'Type list unavailable',
      width: '190px',
    },
    {
      key: 'employeeId',
      label: 'Employee',
      type: 'select',
      options: optionsFrom(employees.rows, employeeOptionLabel),
      placeholder: employees.status === 'ready' ? 'All employees' : 'Directory unavailable',
      width: '240px',
    },
    {
      key: 'from',
      label: 'Leave from',
      type: 'date',
      width: '150px',
    },
    {
      key: 'to',
      label: 'Leave to',
      type: 'date',
      width: '150px',
    },
  ]

  const columns = [
    {
      key: 'number',
      header: 'Application',
      width: '150px',
      render: (row) => {
        const path = leaveRequestPath(row)
        return path === null ? (
          <span className="u-mono">{row.number}</span>
        ) : (
          <Link className="u-link u-mono" to={path}>
            {row.number}
          </Link>
        )
      },
    },
    {
      key: 'employee',
      header: 'Employee',
      // The name comes from the directory read rather than from the list payload, which carries an
      // id only. It is resolved at render so a directory that settles after the page still names the
      // row: resolving it inside the loader would freeze whatever the directory held at that moment.
      render: (row) => {
        const employee = employees.byId.get(row.employeeId) ?? null

        return (
          <span className="org-cell">
            <span>{employeeName(employee) ?? 'Name not in your scope'}</span>
            <span className="org-cell__meta">{employee?.employeeNumber ?? '—'}</span>
          </span>
        )
      },
    },
    {
      key: 'leaveType',
      header: 'Type',
      width: '150px',
      render: (row) => <span>{row.typeName}</span>,
    },
    {
      key: 'startDate',
      header: 'Leave',
      sortable: true,
      width: '230px',
      render: (row) => (
        <span className="org-cell">
          <span className="u-nowrap">{row.range}</span>
          <span className="org-cell__meta">{row.days}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'State',
      sortable: true,
      width: '160px',
      render: (row) => (
        <span className="org-cell">
          <span>
            <ApplicationStatusBadge status={row.status} />
          </span>
          {row.decided === null || row.decided === undefined ? null : (
            <span className="org-cell__meta">Decided {row.decided}</span>
          )}
        </span>
      ),
    },
    {
      key: 'submittedAt',
      header: 'Submitted',
      sortable: true,
      width: '160px',
      render: (row) => <span className="u-nowrap">{row.submitted}</span>,
    },
    {
      key: 'actions',
      header: 'Decision',
      width: '200px',
      render: (row) => (
        <Can permission={PERMISSIONS.LEAVE.APPROVE}>
          <RowActions
            actions={[
              {
                key: 'approve',
                label: 'Approve',
                tone: 'secondary',
                hidden: row.status !== 'PENDING_APPROVAL',
                onSelect: () => setDecision({ decision: 'approve', application: row }),
              },
              {
                key: 'reject',
                label: 'Reject',
                hidden: row.status !== 'PENDING_APPROVAL',
                onSelect: () => setDecision({ decision: 'reject', application: row }),
              },
            ]}
          />
        </Can>
      ),
    },
  ]

  return (
    <div className="org-page">
      <ListScreen
        resource={list}
        caption="Leave applications"
        description="Every application in your scope, with the window it covers and the days it costs. The date filters bound the leave itself, not the day it was submitted."
        area="the leave applications"
        permission={PERMISSIONS.LEAVE.READ}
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
        notice={
          permitted(PERMISSIONS.LEAVE.APPROVE) ? null : (
            <InlineNotice tone="info" title="You can read this list but not decide it">
              <p>
                Deciding an application needs <code>leave.approve</code>. Every row stays readable here,
                and the approval queue is the screen built for a decision.
              </p>
            </InlineNotice>
          )
        }
        empty={{
          icon: 'leave',
          title: 'No leave application in this view',
          description:
            'Applications appear when an employee submits one. Filter by Awaiting approval to see what is waiting on somebody.',
          filteredTitle: 'No application matches these filters',
          filteredDescription: `Try another state — ${APPLICATION_STATUSES.length} of them exist — or widen the leave dates.`,
        }}
      />

      {decision === null ? null : (
        <DecisionDialog
          decision={decision.decision}
          application={decision.application}
          onClose={() => setDecision(null)}
        />
      )}
    </div>
  )
}

export default LeaveRequestsPage
