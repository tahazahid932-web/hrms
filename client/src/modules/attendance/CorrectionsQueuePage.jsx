import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CORRECTION_SORT_FIELDS, fetchCorrectionQueue } from '../../api/attendanceAdmin.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import { nextSort } from '../../components/data/tableSort.js'
import RowActions from '../../components/data/RowActions.jsx'
import ListScreen from '../../components/records/ListScreen.jsx'
import Badge from '../../components/ui/Badge.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import { useList } from '../../hooks/useList.js'
import { usePermissions } from '../../hooks/usePermissions.js'
import { optionsFrom } from '../../hooks/useReferenceOptions.js'
import DecisionDialog from './components/DecisionDialog.jsx'
import StatusBadge from './components/StatusBadge.jsx'
import { employeeAttendancePath, recordPath } from './paths.js'
import { useEmployeeOptions } from './useAttendance.js'
import {
  CORRECTION_STATUS_VALUES,
  CORRECTION_FILTER_KEYS,
  correctionStatusLabel,
  correctionStatusOptions,
  correctionStatusTone,
  describeCorrectionRows,
} from './viewModel.js'

/**
 * The correction queue.
 *
 * Contract
 * - `GET /attendance/corrections`, **page-based**: `page`, `pageSize`, `sort` over `createdAt` and
 *   `status`, and two filters. The leave queue is cursor-based; the two must not be given the same
 *   paging control, and this screen uses the ordinary pager.
 * - reading the queue needs `attendance.read`, not `attendance.approve`: a department manager and an
 *   operations manager may both read it, and only the first of them holds the decision. The buttons are
 *   therefore gated on `attendance.approve` while the list is not — hiding the whole queue from an
 *   account that may read it would be the client inventing a rule.
 * - after a decision the row leaves a `status=PENDING` view, so the queue is reloaded rather than
 *   edited locally: `useMutation` bumps `attendance` and this list is under it.
 * - the row shows what the request asks to change next to the record's current status. The requester is
 *   never identified beyond the employee the request is about: the payload carries user ids, and this
 *   build has no user directory to name them with.
 */
function CorrectionsQueuePage() {
  const employees = useEmployeeOptions()
  const { permitted } = usePermissions()

  const [decision, setDecision] = useState(null)

  const list = useList({
    base: 'attendance:corrections',
    filterKeys: CORRECTION_FILTER_KEYS,
    sortable: CORRECTION_SORT_FIELDS,
    load: async (query, { signal }) => {
      const page = await fetchCorrectionQueue({
        filters: query.filters,
        page: query.page,
        pageSize: query.pageSize,
        sort: query.sort,
        order: query.order,
        signal,
      })

      return { ...page, data: describeCorrectionRows(page.data) }
    },
  })

  const filters = [
    {
      key: 'status',
      label: 'State',
      type: 'select',
      options: correctionStatusOptions(),
      placeholder: 'Every state',
      width: '170px',
    },
    {
      key: 'employeeId',
      label: 'Employee',
      type: 'select',
      options: optionsFrom(
        employees.rows,
        (row) => `${[row.firstName, row.lastName].filter(Boolean).join(' ')} — ${row.employeeNumber}`,
      ),
      placeholder: employees.status === 'ready' ? 'All employees' : 'Employee list unavailable',
      width: '240px',
    },
  ]

  const columns = [
    {
      key: 'createdAt',
      header: 'Requested',
      sortable: true,
      width: '170px',
      render: (row) => <span className="u-nowrap">{row.createdAt ?? '—'}</span>,
    },
    {
      key: 'employee',
      header: 'Employee',
      render: (row) => {
        const history = employeeAttendancePath(row.employeeId)
        return (
          <span className="org-cell">
            <span>{row.employeeName ?? 'Not named in your scope'}</span>
            {history === null ? (
              <span className="org-cell__meta">{row.employeeNumber ?? '—'}</span>
            ) : (
              <Link className="u-link org-cell__meta" to={history}>
                {row.employeeNumber ?? 'Attendance history'}
              </Link>
            )}
          </span>
        )
      },
    },
    {
      key: 'workDate',
      header: 'Day',
      width: '150px',
      render: (row) => {
        const path = recordPath({ id: row.recordId })
        return (
          <span className="org-cell">
            {path === null ? (
              row.date
            ) : (
              <Link className="u-link" to={path}>
                {row.date}
              </Link>
            )}
            <span className="org-cell__meta">{row.weekday ?? '—'}</span>
          </span>
        )
      },
    },
    {
      key: 'current',
      header: 'Now',
      width: '130px',
      render: (row) => <StatusBadge status={row.recordStatus} />,
    },
    {
      key: 'changes',
      header: 'Asked for',
      render: (row) =>
        row.changes.length === 0 ? (
          <span className="org-cell__meta">No change recorded</span>
        ) : (
          <span className="att-changes att-changes--inline">
            {row.changes.map((change) => (
              <span className="att-changes__inline-item" key={change.field}>
                <span className="att-changes__field">{change.field}</span> {change.from} →{' '}
                <strong>{change.to}</strong>
              </span>
            ))}
          </span>
        ),
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (row) => (
        <span className="org-cell">
          <span>{row.reason ?? '—'}</span>
          {row.reviewComment === null ? null : (
            <span className="org-cell__meta">Decision comment: {row.reviewComment}</span>
          )}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'State',
      sortable: true,
      width: '140px',
      render: (row) => (
        <span className="org-cell">
          <span>
            <Badge tone={correctionStatusTone(row.status)} dot>
              {correctionStatusLabel(row.status) ?? '—'}
            </Badge>
          </span>
          {row.decidedAt === null ? null : <span className="org-cell__meta">{row.decidedAt}</span>}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Decision',
      width: '190px',
      render: (row) => (
        <Can permission={PERMISSIONS.ATTENDANCE.APPROVE}>
          <RowActions
            actions={[
              {
                key: 'approve',
                label: 'Approve',
                tone: 'secondary',
                hidden: row.pending !== true,
                onSelect: () => setDecision({ decision: 'approve', correction: row }),
              },
              {
                key: 'reject',
                label: 'Reject',
                tone: 'quiet',
                hidden: row.pending !== true,
                onSelect: () => setDecision({ decision: 'reject', correction: row }),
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
        caption="Correction requests"
        description="Requests to change an attendance record. Reading the queue needs attendance.read; deciding needs attendance.approve, so a row without buttons is a row you may read and not decide."
        area="the correction queue"
        permission={PERMISSIONS.ATTENDANCE.READ}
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
          permitted(PERMISSIONS.ATTENDANCE.APPROVE) ? null : (
            <InlineNotice tone="info" title="You can read this queue but not decide it">
              <p>
                Deciding a request needs <code>attendance.approve</code>. Every row stays readable, and
                the row a colleague decides disappears from a pending view on its own.
              </p>
            </InlineNotice>
          )
        }
        empty={{
          icon: 'performance',
          title: 'No correction request in this view',
          description:
            'Requests arrive when an employee asks for a wrong punch to be corrected. Filter by Pending to see the ones still waiting on somebody.',
          filteredTitle: 'No request matches these filters',
          filteredDescription: `Try another state — ${CORRECTION_STATUS_VALUES.map((status) => correctionStatusLabel(status)).join(', ')} — or clear the employee.`,
        }}
      />

      {decision === null ? null : (
        <DecisionDialog
          decision={decision.decision}
          correction={decision.correction}
          onClose={() => setDecision(null)}
        />
      )}
    </div>
  )
}

export default CorrectionsQueuePage
