import { Link } from 'react-router-dom'
import { ATTENDANCE_SORT_FIELDS, fetchRecords } from '../../api/attendanceAdmin.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import { nextSort } from '../../components/data/tableSort.js'
import ListScreen from '../../components/records/ListScreen.jsx'
import Badge from '../../components/ui/Badge.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import { useList } from '../../hooks/useList.js'
import { optionsFrom } from '../../hooks/useReferenceOptions.js'
import { correctionsPath, recordPath } from './paths.js'
import { useBranches, useDepartments, useEmployeeOptions } from './useAttendance.js'
import { RECORD_FILTER_KEYS, describeRecordRows, statusOptions } from './viewModel.js'

/**
 * Attendance records in the caller's scope.
 *
 * Contract
 * - `GET /attendance` with the endpoint's own filters — employee, branch, department, status — and its
 *   own `from`/`to` range. Every one of those is read by the server; nothing is filtered in the
 *   browser, and the six columns offered are the endpoint's three sortable fields plus the ones that
 *   are not sortable at all.
 * - **no range is applied by default.** The endpoint applies none either: the list starts at the
 *   newest record in scope and the range is a filter the supervisor chooses. A default window here
 *   would be the client inventing a report period, and "my records from last month are missing" is
 *   the conclusion it invites.
 * - a punch is an instant and is printed in the reader's zone; `scheduledStart`/`scheduledEnd` are the
 *   shift's wall clocks and are printed as sent. A record with no punch shows a dash, never `00:00`.
 * - "Corrected" marks a record whose punches or status were changed after the fact — a direct edit or
 *   an approved correction. It is a flag on the row rather than an action.
 * - the employee column links to the person's attendance history, not to the employee profile: this
 *   screen is readable by accounts that hold `attendance.read` without `employee.read`, and a link to
 *   a page they cannot open would be a dead end.
 */
function AttendanceRecordsPage() {
  const employees = useEmployeeOptions()
  const branches = useBranches()
  const departments = useDepartments()

  const list = useList({
    base: 'attendance',
    filterKeys: RECORD_FILTER_KEYS,
    sortable: ATTENDANCE_SORT_FIELDS,
    load: async (query, { signal }) => {
      const page = await fetchRecords({
        filters: query.filters,
        from: query.filters.from ?? null,
        to: query.filters.to ?? null,
        page: query.page,
        pageSize: query.pageSize,
        sort: query.sort,
        order: query.order,
        signal,
      })

      return { ...page, data: describeRecordRows(page.data) }
    },
  })

  const employeeOptions = optionsFrom(
    employees.rows,
    (row) => `${[row.firstName, row.lastName].filter(Boolean).join(' ')} — ${row.employeeNumber}`,
  )

  const filters = [
    {
      key: 'employeeId',
      label: 'Employee',
      type: 'select',
      options: employeeOptions,
      placeholder: employees.status === 'ready' ? 'All employees' : 'Employee list unavailable',
      width: '240px',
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
    {
      key: 'status',
      label: 'Status',
      type: 'select',
      options: statusOptions(),
      placeholder: 'Any status',
      width: '170px',
    },
    { key: 'from', label: 'From', type: 'date', width: '160px' },
    { key: 'to', label: 'To', type: 'date', width: '160px' },
  ]

  const columns = [
    {
      key: 'workDate',
      header: 'Date',
      sortable: true,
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
      key: 'employee',
      header: 'Employee',
      render: (row) => (
        <span className="org-cell">
          <span>{row.employeeName ?? 'Not named in your scope'}</span>
          <span className="org-cell__meta">{row.employeeNumber ?? '—'}</span>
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
      sortable: true,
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
      <ListScreen
        resource={list}
        caption="Attendance records"
        description="One row per employee per working day. A dash is a punch nobody recorded; an absence appears only after an absence run wrote it."
        area="the attendance records"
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
          employees.total > employees.rows.length ? (
            <InlineNotice tone="info" title="The employee filter lists part of the directory">
              <p>
                It offers the first {employees.rows.length} employees by number, out of {employees.total} in
                your scope, because the API serves no lookup narrower than a page. The directory itself is
                the place to find somebody beyond that page.
              </p>
            </InlineNotice>
          ) : null
        }
        empty={{
          icon: 'attendance',
          title: 'No attendance records yet',
          description:
            'Records appear when somebody punches in, when an administrator corrects a day, or when an absence run covers a working day. The report screen runs one.',
          filteredTitle: 'No record matches these filters',
          filteredDescription:
            'Widen the date range, choose another employee or clear the status filter. The list applies no default range, so a date filter is always the one you set.',
        }}
      />

      <p className="org-page__hint">
        Corrections waiting for a decision live in their own queue — open{' '}
        <Link className="u-link" to={correctionsPath({ status: 'PENDING' })}>
          corrections
        </Link>
        .
      </p>
    </div>
  )
}

export default AttendanceRecordsPage
