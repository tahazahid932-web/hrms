import { Link, useParams } from 'react-router-dom'
import { fetchEmployeeAttendance } from '../../api/attendanceAdmin.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import DataTable from '../../components/data/DataTable.jsx'
import FilterBar from '../../components/data/FilterBar.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import { SkeletonTable } from '../../components/ui/Skeleton.jsx'
import { useList } from '../../hooks/useList.js'
import { employeePath } from '../employees/paths.js'
import { recordPath, recordsPath } from './paths.js'
import { describeEmployeeHistory } from './viewModel.js'

/**
 * One employee's attendance, over a window.
 *
 * Contract
 * - `GET /attendance/employees/:employeeId?from&to`. The endpoint publishes no pagination and no
 *   summary block, so the counts on this page are counts of the rows it returned, over the window it
 *   returned — and the card says so, because "40 records" that silently meant "40 records in the
 *   server's default 30-day window" is a report nobody asked for.
 * - the window is a filter in the URL, so a link to "this person's last fortnight" is a link.
 * - the name is read from the rows, not from a profile: `attendance.read` does not imply
 *   `employee.read`, and an operations manager holds the first without the second. The profile is
 *   linked only when the account can actually open it.
 */
function EmployeeAttendancePage() {
  const { employeeId } = useParams()

  const history = useList({
    base: 'attendance:history',
    filterKeys: ['from', 'to'],
    load: async (query, { signal }) => {
      const result = await fetchEmployeeAttendance(employeeId, {
        from: query.filters.from ?? null,
        to: query.filters.to ?? null,
        signal,
      })

      const history = describeEmployeeHistory(result)
      if (history === null) return { data: [] }

      // `ResourceView` hands the whole result to this screen, not the result's `data`, so the described
      // history is the result and `data` is the row array the resource hook reads for emptiness.
      return { ...history, data: history.rows }
    },
  })

  const filters = [
    { key: 'from', label: 'From', type: 'date', width: '160px' },
    { key: 'to', label: 'To', type: 'date', width: '160px' },
  ]

  const columns = [
    {
      key: 'date',
      header: 'Date',
      width: '150px',
      render: (row) => (
        <span className="org-cell">
          {recordPath(row) === null ? (
            row.date
          ) : (
            <Link className="u-link" to={recordPath(row)}>
              {row.date}
            </Link>
          )}
          <span className="org-cell__meta">{row.weekday ?? '—'}</span>
        </span>
      ),
    },
    {
      key: 'scheduled',
      header: 'Scheduled',
      width: '130px',
      render: (row) => <span className="u-mono u-nowrap">{row.scheduled ?? '—'}</span>,
    },
    {
      key: 'punches',
      header: 'In / out',
      width: '130px',
      render: (row) => (
        <span className="u-mono u-nowrap">
          {row.hasPunch ? `${row.checkIn ?? '—'} / ${row.checkOut ?? '—'}` : 'No punch'}
        </span>
      ),
    },
    { key: 'worked', header: 'Worked', width: '110px', render: (row) => row.worked ?? '—' },
    { key: 'late', header: 'Late', width: '90px', render: (row) => row.late ?? '—' },
    {
      key: 'status',
      header: 'Status',
      width: '150px',
      render: (row) => (
        <span className="org-cell">
          <span>
            <Badge tone={row.statusTone} dot>
              {row.statusLabel ?? '—'}
            </Badge>
          </span>
          {row.isCorrected ? <span className="org-cell__meta">Corrected</span> : null}
        </span>
      ),
    },
    { key: 'source', header: 'Source', width: '150px', render: (row) => row.source ?? '—' },
  ]

  return (
    <div className="org-page">
      <ResourceView
        resource={history}
        permission={PERMISSIONS.ATTENDANCE.READ}
        area="this employee's attendance"
        loading={<SkeletonTable rows={8} columns={columns.length} />}
        empty={
          <EmptyState
            icon="attendance"
            title="No attendance record for this employee in this window"
            description="Either the window holds no record, or the employee is outside the part of the organisation your account can reach."
            action={
              <Button variant="secondary" size="sm" onClick={history.reload}>
                Reload
              </Button>
            }
          />
        }
      >
        {(data) => (
          <Card
            title={data.employeeName ?? 'Attendance history'}
            description={
              data.employeeNumber === null
                ? `Records between ${data.range}. The employee is not named in this answer.`
                : `${data.employeeNumber} · records between ${data.range}.`
            }
            actions={
              <>
                <Badge tone="neutral">{data.counts.records} records</Badge>
                <Badge tone="neutral">{data.counts.worked} worked</Badge>
                <Can permission={PERMISSIONS.EMPLOYEE.READ}>
                  <Link className="u-link" to={employeePath({ id: employeeId })}>
                    Open the profile
                  </Link>
                </Can>
              </>
            }
          >
            <FilterBar
              filters={filters}
              values={history.filters}
              onChange={(patch) => history.setFilters({ ...history.filters, ...patch })}
              onClear={history.clearFilters}
              disabled={history.status === 'loading'}
              actions={
                <Button
                  size="sm"
                  variant="quiet"
                  leadingIcon="refresh"
                  onClick={history.reload}
                  disabled={history.status === 'loading'}
                >
                  Refresh
                </Button>
              }
            />

            <div className="att-breakdown">
              {data.breakdown.length === 0 ? (
                <p className="org-page__hint">No status to break down in this window.</p>
              ) : (
                data.breakdown.map((entry) => (
                  <span className="att-breakdown__item" key={entry.status}>
                    <Badge tone={entry.tone} dot>
                      {entry.label}
                    </Badge>
                    <span className="att-breakdown__count">{entry.count}</span>
                    <span className="att-breakdown__share">{entry.share}%</span>
                  </span>
                ))
              )}
            </div>

            {data.rows.length === 0 ? (
              <EmptyState
                icon="attendance"
                variant={history.filters.from === null && history.filters.to === null ? 'empty' : 'filtered'}
                title={
                  history.filters.from === null && history.filters.to === null
                    ? 'No attendance record for this employee at all'
                    : 'No attendance record in these dates'
                }
                description="Widen the dates. A day with no record is not an absence until an absence run writes one, so an empty window means nobody wrote a row for it."
                action={
                  history.filters.from === null && history.filters.to === null ? null : (
                    <Button variant="secondary" size="sm" onClick={history.clearFilters}>
                      Clear dates
                    </Button>
                  )
                }
              />
            ) : (
              <DataTable columns={columns} rows={data.rows} caption="Attendance history" />
            )}

            <p className="org-page__hint">
              These counts describe the {data.counts.records} records this window returned; the endpoint
              publishes no total of its own.{' '}
              <Link className="u-link" to={recordsPath({ employeeId })}>
                The same person in the main list
              </Link>{' '}
              is the paged view.
            </p>
          </Card>
        )}
      </ResourceView>
    </div>
  )
}

export default EmployeeAttendancePage
