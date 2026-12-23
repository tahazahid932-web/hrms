import { useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchSummary } from '../../api/attendanceAdmin.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import DataTable from '../../components/data/DataTable.jsx'
import FilterBar from '../../components/data/FilterBar.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useList } from '../../hooks/useList.js'
import { optionsFrom } from '../../hooks/useReferenceOptions.js'
import FinalizationDialog from './components/FinalizationDialog.jsx'
import { recordsPath } from './paths.js'
import { labelTable, useBranches, useDepartments } from './useAttendance.js'
import {
  SUMMARY_FILTER_KEYS,
  SUMMARY_GROUP_BY,
  defaultReportWindow,
  describeSummary,
  groupByLabel,
} from './viewModel.js'

/**
 * The attendance report.
 *
 * Contract
 * - `GET /attendance/summary`, which requires a range and returns `totals`, `byStatus`, `groups[]` and
 *   `daily[]`. An empty scope comes back as zeros and empty arrays, and it is rendered as zeros: a
 *   supervisor reading "0 records" is being told the truth, and a page that said "nothing to show"
 *   would be hiding the number.
 * - the range lives in the URL; a cleared date falls back to the default week rather than sending the
 *   request the server refuses. The inputs show the effective range, so what is being reported is
 *   always on screen.
 * - `groupBy` is the endpoint's own three values. The groups arrive as ids, so branch and department
 *   names are resolved from the organisation lists this account may read and a group whose name is
 *   not readable says so instead of printing an id.
 * - the exceptions card is a reading of `byStatus`, not a second query: the counts are the report's,
 *   and each row links to the record list filtered to that status and the same range.
 * - the absence run is here because this is the screen that shows its effect. It needs
 *   `attendance.update`; the record screens never write absences.
 */
function AttendanceSummaryPage() {
  const defaults = defaultReportWindow()

  const list = useList({
    base: 'attendance:report',
    filterKeys: SUMMARY_FILTER_KEYS,
    load: (query, { signal }) =>
      fetchSummary({
        from: query.filters.from ?? defaults.from,
        to: query.filters.to ?? defaults.to,
        groupBy: query.filters.groupBy ?? null,
        branchId: query.filters.branchId ?? null,
        departmentId: query.filters.departmentId ?? null,
        signal,
      }),
  })

  const branches = useBranches()
  const departments = useDepartments()

  const [running, setRunning] = useState(false)

  const effective = {
    from: list.filters.from ?? defaults.from,
    to: list.filters.to ?? defaults.to,
    groupBy: SUMMARY_GROUP_BY.includes(list.filters.groupBy) ? list.filters.groupBy : 'status',
    branchId: list.filters.branchId ?? '',
    departmentId: list.filters.departmentId ?? '',
  }

  const filters = [
    { key: 'from', label: 'From', type: 'date', width: '160px' },
    { key: 'to', label: 'To', type: 'date', width: '160px' },
    {
      key: 'groupBy',
      label: 'Group by',
      type: 'select',
      options: [
        { value: 'status', label: 'Status' },
        { value: 'department', label: 'Department' },
        { value: 'branch', label: 'Branch' },
      ],
      placeholder: 'Status',
      width: '170px',
    },
    {
      key: 'branchId',
      label: 'Branch',
      type: 'select',
      options: optionsFrom(branches.rows, (row) => `${row.code} — ${row.name}`),
      placeholder: branches.status === 'ready' ? 'All branches' : 'Branch list unavailable',
      width: '200px',
    },
    {
      key: 'departmentId',
      label: 'Department',
      type: 'select',
      options: optionsFrom(departments.rows, (row) => `${row.code} — ${row.name}`),
      placeholder: departments.status === 'ready' ? 'All departments' : 'Department list unavailable',
      width: '200px',
    },
  ]

  return (
    <div className="org-page">
      <Card
        title="Report"
        description="Attendance in your scope over a window, grouped the way you choose. The report reads records; it never writes one."
        actions={
          <Can permission={PERMISSIONS.ATTENDANCE.UPDATE}>
            <Button size="sm" onClick={() => setRunning(true)}>
              Run an absence report
            </Button>
          </Can>
        }
      >
        <FilterBar
          filters={filters}
          values={{ ...list.filters, from: effective.from, to: effective.to }}
          onChange={(patch) => list.setFilters({ ...list.filters, ...patch })}
          onClear={() => list.setFilters({ from: null, to: null, groupBy: null, branchId: null, departmentId: null })}
          disabled={list.status === 'loading'}
          actions={
            <Button
              size="sm"
              variant="quiet"
              leadingIcon="refresh"
              onClick={list.reload}
              disabled={list.status === 'loading'}
            >
              Refresh
            </Button>
          }
        />

        <p className="org-page__hint">
          The report always covers a range: a cleared date falls back to the default week ending today
          ({defaults.from} to {defaults.to}). Records link to the main list with the same range applied.
        </p>

        <ResourceView
          resource={list}
          permission={PERMISSIONS.ATTENDANCE.READ}
          area="the attendance report"
          loading={<Skeleton variant="block" height={260} />}
          empty={
            <EmptyState
              icon="reports"
              title="Nothing in this window"
              description="The server answered with an empty result for this range, which is a real answer: no employee in your scope has a record on any day it covers."
            />
          }
        >
          {(payload) => {
            const summary = describeSummary(payload, {
              labels: {
                branch: labelTable(branches.rows),
                department: labelTable(departments.rows),
              },
            })

            if (summary === null) {
              return (
                <EmptyState
                  icon="reports"
                  title="The report could not be read"
                  description="The answer did not carry the shape this screen expects. Reload, and report it if it happens again."
                />
              )
            }

            return (
            <>
              <div className="att-totals">
                <div className="att-total">
                  <span className="att-total__label">Records</span>
                  <span className="att-total__value">{summary.totals.records}</span>
                </div>
                <div className="att-total">
                  <span className="att-total__label">Worked</span>
                  <span className="att-total__value">{summary.totals.worked}</span>
                </div>
                <div className="att-total">
                  <span className="att-total__label">Window</span>
                  <span className="att-total__value att-total__value--small">{summary.range}</span>
                </div>
                <div className="att-total">
                  <span className="att-total__label">Grouped by</span>
                  <span className="att-total__value att-total__value--small">
                    {groupByLabel(summary.groupBy)}
                  </span>
                </div>
              </div>

              <h3 className="att-section__title">Needs attention</h3>
              {summary.attention.length === 0 ? (
                <InlineNotice tone="success" title="Nothing in this window needs a decision">
                  <p>
                    No missing punch, no absence and no late arrival in these days. A day with no record
                    at all is not an absence until an absence run writes one, so the two are different
                    promises.
                  </p>
                </InlineNotice>
              ) : (
                <ul className="att-attention">
                  {summary.attention.map((entry) => (
                    <li className="att-attention__item" key={entry.status}>
                      <Badge tone={entry.tone} dot>
                        {entry.label}
                      </Badge>
                      <span className="att-attention__count">{entry.count}</span>
                      <Link
                        className="u-link"
                        to={recordsPath({ from: summary.from, to: summary.to, status: entry.status })}
                      >
                        Open these records
                      </Link>
                    </li>
                  ))}
                </ul>
              )}

              <h3 className="att-section__title">By status</h3>
              {summary.breakdown.length === 0 ? (
                <p className="org-page__hint">No record in this window, so there is no status to break down.</p>
              ) : (
                <ul className="att-breakdown att-breakdown--column">
                  {summary.breakdown.map((entry) => (
                    <li className="att-breakdown__item" key={entry.status}>
                      <Badge tone={entry.tone} dot>
                        {entry.label}
                      </Badge>
                      <span className="att-breakdown__bar" aria-hidden="true">
                        <span className="att-breakdown__fill" style={{ width: `${entry.share}%` }} />
                      </span>
                      <span className="att-breakdown__count">{entry.count}</span>
                      <span className="att-breakdown__share">{entry.share}%</span>
                    </li>
                  ))}
                </ul>
              )}

              {summary.groupBy === 'status' ? null : (
                <>
                  <h3 className="att-section__title">By {groupByLabel(summary.groupBy).toLowerCase()}</h3>
                  <DataTable
                    caption={`Attendance by ${summary.groupBy}`}
                    dense
                    rows={summary.groups}
                    rowKey="key"
                    columns={[
                      { key: 'label', header: groupByLabel(summary.groupBy) },
                      { key: 'records', header: 'Records', width: '110px' },
                      { key: 'worked', header: 'Worked', width: '120px' },
                      {
                        key: 'breakdown',
                        header: 'Statuses',
                        render: (row) => (
                          <span className="att-inline-badges">
                            {row.breakdown.map((entry) => (
                              <Badge key={entry.status} tone={entry.tone} size="sm">
                                {entry.label} {entry.count}
                              </Badge>
                            ))}
                          </span>
                        ),
                      },
                    ]}
                  />
                  <p className="org-page__hint">
                    A row counts as unassigned when the employee has no{' '}
                    {groupByLabel(summary.groupBy).toLowerCase()} on their record.
                  </p>
                </>
              )}

              <h3 className="att-section__title">Daily</h3>
              {summary.daily.length === 0 ? (
                <p className="org-page__hint">No day in this window has a record.</p>
              ) : (
                <>
                  <ul className="att-daily">
                    {summary.daily.map((day) => (
                      <li className="att-daily__row" key={day.date}>
                        <span className="att-daily__date">{day.label}</span>
                        <span className="att-daily__weekday">{day.weekday ?? ''}</span>
                        <span className="att-daily__bar" aria-hidden="true">
                          <span className="att-daily__fill" style={{ width: `${day.width}%` }} />
                        </span>
                        <span className="att-daily__count">{day.total}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="org-page__hint">
                    Oldest day first. A day with no record is drawn with an empty bar, which is a gap in
                    the series rather than a zero nobody measured.
                  </p>
                </>
              )}
            </>
            )
          }}
        </ResourceView>
      </Card>

      {running ? (
        <FinalizationDialog from={effective.from} to={effective.to} onClose={() => setRunning(false)} />
      ) : null}
    </div>
  )
}

export default AttendanceSummaryPage
