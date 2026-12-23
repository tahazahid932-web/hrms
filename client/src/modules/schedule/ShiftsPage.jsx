import { useState } from 'react'
import { Link } from 'react-router-dom'
import { SCHEDULE_SORT_FIELDS, fetchShifts, updateShift } from '../../api/schedule.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import RowActions from '../../components/data/RowActions.jsx'
import { nextSort } from '../../components/data/tableSort.js'
import ListScreen from '../../components/records/ListScreen.jsx'
import Badge from '../../components/ui/Badge.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import { useList } from '../../hooks/useList.js'
import { usePermissions } from '../../hooks/usePermissions.js'
import ShiftForm from './components/ShiftForm.jsx'
import StatusConfirm from './components/StatusConfirm.jsx'
import { useScheduleStatus } from './useScheduleStatus.js'
import { SHIFT_FILTER_KEYS, booleanOptions, describeShiftRow } from './viewModel.js'

/**
 * The shifts attendance is measured against.
 *
 * Contract
 * - `GET /shifts` with the endpoint's two filters (`code`, `isActive`) and its sortable columns. Each
 *   row carries the raw record beside its described form, because the edit dialog needs the times the
 *   row was built from — a described row has already turned them into a sentence.
 * - the window column prints the stored wall clocks and adds "next day" when the shift crosses
 *   midnight. It never converts a time into the reader's zone: a shift is a wall clock, and the same
 *   shift reads `22:00` in every office.
 * - "Expected" is the window minus the unpaid break — the server's own formula for a day's
 *   expectation, shown here so a break typed wrongly is visible before attendance applies it.
 * - there is no Delete. A shift that is no longer used is deactivated, and the confirmation says what
 *   that does to the days that name it: they stop being scheduled, which is neither work nor absence.
 * - editing is offered only with `shift.update`, creating only with `shift.create`. The API checks
 *   both again; this is what is drawn.
 */
function ShiftsPage() {
  const { permitted } = usePermissions()
  const canUpdate = permitted(PERMISSIONS.SCHEDULE.SHIFT_UPDATE)

  const [editor, setEditor] = useState(null)
  const status = useScheduleStatus({
    kind: 'shift',
    noun: 'shift',
    invalidates: ['schedule', 'attendance'],
    update: updateShift,
    nameOf: (record) => record.code,
  })

  const list = useList({
    base: 'schedule',
    filterKeys: SHIFT_FILTER_KEYS,
    sortable: SCHEDULE_SORT_FIELDS,
    load: async (query, { signal }) => {
      const page = await fetchShifts({
        filters: query.filters,
        page: query.page,
        pageSize: query.pageSize,
        sort: query.sort,
        order: query.order,
        signal,
      })

      return { ...page, data: page.data.map((row) => ({ ...describeShiftRow(row), record: row })) }
    },
  })

  const filters = [
    { key: 'code', label: 'Code', type: 'text', placeholder: 'Any code', width: '160px' },
    {
      key: 'isActive',
      label: 'Status',
      type: 'select',
      options: booleanOptions('Active'),
      placeholder: 'Any status',
      width: '160px',
    },
  ]

  const columns = [
    {
      key: 'code',
      header: 'Code',
      sortable: true,
      width: '130px',
      render: (row) => <span className="u-mono u-nowrap">{row.code}</span>,
    },
    { key: 'name', header: 'Shift', sortable: true, render: (row) => row.name },
    {
      key: 'window',
      header: 'Window',
      width: '190px',
      render: (row) => (
        <span className="org-cell">
          <span className="u-mono u-nowrap">{row.window}</span>
          {row.overnight ? <span className="org-cell__meta">Ends the next day</span> : null}
        </span>
      ),
    },
    {
      key: 'expected',
      header: 'Expected',
      width: '110px',
      render: (row) => (
        <span className="org-cell">
          <span>{row.expected}</span>
          {row.breakMinutes > 0 ? <span className="org-cell__meta">after {row.breakLabel} break</span> : null}
        </span>
      ),
    },
    {
      key: 'grace',
      header: 'Grace',
      width: '100px',
      render: (row) => <span className="u-mono u-nowrap">{row.graceLabel}</span>,
    },
    {
      key: 'isActive',
      header: 'Status',
      width: '120px',
      render: (row) => (
        <Badge tone={row.status.tone} dot>
          {row.status.label}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      width: '200px',
      render: (row) => (
        <RowActions
          actions={[
            {
              key: 'edit',
              label: 'Edit',
              onSelect: () => setEditor({ record: row.record }),
              hidden: !canUpdate,
            },
            {
              key: 'status',
              label: row.isActive ? 'Deactivate' : 'Activate',
              tone: 'secondary',
              onSelect: () => status.request(row.record),
              hidden: !canUpdate,
              disabled: status.pending,
            },
          ]}
        />
      ),
    },
  ]

  return (
    <div className="org-page">
      <ListScreen
        resource={list}
        caption="Shifts, ordered by code"
        description="A shift is a window of the day. Attendance measures lateness, an early departure and a half day against it, so a change here reaches back to every day that used it."
        area="shifts"
        permission={PERMISSIONS.SCHEDULE.SHIFT_READ}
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
          status.failure === null ? null : (
            <InlineNotice tone="danger" title={status.failure.title} className="org-page__note">
              <p>{status.failure.message}</p>
            </InlineNotice>
          )
        }
        create={{
          label: 'Add shift',
          icon: 'attendance',
          permission: PERMISSIONS.SCHEDULE.SHIFT_CREATE,
          onClick: () => setEditor({ record: null }),
        }}
        empty={{
          icon: 'attendance',
          title: 'No shift exists yet',
          description:
            'A weekly pattern names shifts, and attendance expects work only on days a shift covers. Define a day shift first.',
          filteredTitle: 'No shift matches these filters',
          filteredDescription: 'Clear the code or choose another status. Shifts are ordered by code.',
        }}
      />

      <p className="org-page__hint">
        Shifts are put to work by a weekly pattern — see{' '}
        <Link className="u-link" to="/schedule/work-schedules">
          work schedules
        </Link>
        . A shift cannot be deleted; deactivating one stops the days that name it from being scheduled.
      </p>

      {editor === null ? null : (
        <ShiftForm
          record={editor.record}
          onClose={() => setEditor(null)}
        />
      )}

      <StatusConfirm dialog={status.dialog} />
    </div>
  )
}

export default ShiftsPage
