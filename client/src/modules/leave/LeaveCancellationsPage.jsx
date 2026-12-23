import { useState } from 'react'
import { Link } from 'react-router-dom'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import ListScreen from '../../components/records/ListScreen.jsx'
import RowActions from '../../components/data/RowActions.jsx'
import useList from '../../hooks/useList.js'
import { usePermissions } from '../../hooks/usePermissions.js'
import { fetchCancellationRequests } from '../../api/leaveAdmin.js'
import { CANCELLATION_STATUS_OPTIONS, describeCancellationRow, employeeName } from './viewModel.js'
import { leaveRequestPath } from './paths.js'
import { CancellationStatusBadge } from './components/StatusBadge.jsx'
import CancellationDecisionDialog from './components/CancellationDecisionDialog.jsx'
import { useLeaveEmployeeOptions } from './useLeave.js'

/**
 * Approved-leave cancellation requests: an employee asks HR to cancel leave that is already approved.
 *
 * Contract
 * - the list is page-based and filtered by `status` only, so the pager is a pager and no column is
 *   sortable: `sort` is not an endpoint parameter here, and a sortable header that changes nothing
 *   reads as a broken table.
 * - the array key is `requests`, not `data`, which is the one place this endpoint parts company with
 *   the other leave lists.
 * - approving cancels the leave; rejecting leaves it standing. Both are `leave.update`, the grant the
 *   direct administrative cancellation already needs, so anybody who can decide here could also have
 *   cancelled without asking — which is what makes this queue reviewable rather than decorative.
 * - a reviewer cannot decide their own request; the server refuses that with a `409`/`403` and the
 *   dialog shows the refusal rather than hiding the row.
 */

const FILTER_KEYS = ['status']

function LeaveCancellationsPage() {
  const employees = useLeaveEmployeeOptions()
  const { permitted } = usePermissions()
  const [decision, setDecision] = useState(null)

  const list = useList({
    base: 'leave:cancellations',
    filterKeys: FILTER_KEYS,
    load: async (query, { signal }) => {
      const page = await fetchCancellationRequests({
        status: query.filters.status,
        page: query.page,
        pageSize: query.pageSize,
        signal,
      })

      return {
        ...page,
        data: (page.requests ?? []).map(describeCancellationRow),
      }
    },
  })

  const filters = [
    {
      key: 'status',
      label: 'State',
      type: 'select',
      options: CANCELLATION_STATUS_OPTIONS,
      placeholder: 'Every state',
      width: '180px',
    },
  ]

  const columns = [
    {
      key: 'applicationNumber',
      header: 'Application',
      width: '150px',
      render: (row) => {
        const path = row.applicationId === null ? null : leaveRequestPath({ id: row.applicationId })

        return path === null ? (
          <span className="u-mono">{row.applicationNumber}</span>
        ) : (
          <Link className="u-link u-mono" to={path}>
            {row.applicationNumber}
          </Link>
        )
      },
    },
    {
      key: 'employee',
      header: 'Employee',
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
      key: 'leave',
      header: 'Leave',
      width: '230px',
      render: (row) => (
        <span className="org-cell">
          <span className="u-nowrap">{row.range}</span>
          <span className="org-cell__meta">
            {row.leaveTypeName} · {row.days}
          </span>
        </span>
      ),
    },
    {
      key: 'reason',
      header: 'Why they asked',
      render: (row) => <span className="org-cell">{row.reason}</span>,
    },
    {
      key: 'status',
      header: 'State',
      width: '150px',
      render: (row) => (
        <span className="org-cell">
          <span>
            <CancellationStatusBadge status={row.status} />
          </span>
          {row.decided === null || row.decided === undefined ? null : (
            <span className="org-cell__meta">Decided {row.decided}</span>
          )}
        </span>
      ),
    },
    {
      key: 'submittedAt',
      header: 'Asked',
      width: '150px',
      render: (row) => <span className="u-nowrap">{row.submitted}</span>,
    },
    {
      key: 'actions',
      header: 'Decision',
      width: '200px',
      render: (row) => (
        <Can permission={PERMISSIONS.LEAVE.UPDATE}>
          <RowActions
            actions={[
              {
                key: 'approve',
                label: 'Cancel the leave',
                tone: 'secondary',
                hidden: row.isOpen !== true,
                onSelect: () => setDecision({ decision: 'approve', request: row }),
              },
              {
                key: 'reject',
                label: 'Keep the leave',
                hidden: row.isOpen !== true,
                onSelect: () => setDecision({ decision: 'reject', request: row }),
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
        caption="Leave cancellation requests"
        description="Employees ask here to cancel leave that is already approved. Approving cancels the leave and releases the days; rejecting keeps the leave and closes the request."
        area="the cancellation requests"
        permission={PERMISSIONS.LEAVE.UPDATE}
        columns={columns}
        filterDefinitions={filters}
        values={list.filters}
        onFilterChange={(patch) => list.setFilters({ ...list.filters, ...patch })}
        onClearFilters={list.clearFilters}
        notice={
          permitted(PERMISSIONS.LEAVE.UPDATE) ? null : (
            <InlineNotice tone="info" title="You can see this queue but not decide it">
              <p>
                Reviewing a cancellation needs <code>leave.update</code>. A department manager
                approves leave with <code>leave.approve</code> and still sees nothing here — the two
                grants are separate on purpose.
              </p>
            </InlineNotice>
          )
        }
        empty={{
          icon: 'leave',
          title: 'No cancellation request matches this filter',
          description:
            'An employee files one from their own leave when an approved absence no longer applies. Nothing is waiting for a decision here.',
        }}
      />

      <p className="org-page__hint">
        Approving cancels the leave itself, so the days go back to the balance. A reviewer cannot
        decide a request they filed themselves.
      </p>

      {decision === null ? null : (
        <CancellationDecisionDialog
          decision={decision.decision}
          request={decision.request}
          description={`${decision.request.applicationNumber} · ${decision.request.leaveTypeName}`}
          onClose={() => setDecision(null)}
        />
      )}
    </div>
  )
}

export default LeaveCancellationsPage
