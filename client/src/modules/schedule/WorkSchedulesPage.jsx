import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { SCHEDULE_SORT_FIELDS, fetchWorkSchedules, updateWorkSchedule } from '../../api/schedule.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import RowActions from '../../components/data/RowActions.jsx'
import { nextSort } from '../../components/data/tableSort.js'
import ListScreen from '../../components/records/ListScreen.jsx'
import Badge from '../../components/ui/Badge.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import { useList } from '../../hooks/useList.js'
import { usePermissions } from '../../hooks/usePermissions.js'
import { optionsFrom } from '../../hooks/useReferenceOptions.js'
import StatusConfirm from './components/StatusConfirm.jsx'
import WeekGrid from './components/WeekGrid.jsx'
import WorkScheduleForm from './components/WorkScheduleForm.jsx'
import { assignmentsPath, workSchedulePath } from './paths.js'
import { labelTable, useBranches, useShifts } from './useSchedule.js'
import { useScheduleStatus } from './useScheduleStatus.js'
import { SCHEDULE_FILTER_KEYS, booleanOptions, describeScheduleRow } from './viewModel.js'

/**
 * The weekly patterns employees are put on.
 *
 * Contract
 * - `GET /work-schedules` returns each pattern with its seven day rows, so a list row can draw the
 *   week instead of describing it. The grid marks a working day whose shift is inactive as "No
 *   shift": that day resolves as unscheduled, and printing the code would promise work nobody
 *   expects.
 * - rows are described at render time, not when they arrive. The shift reference they need is a
 *   second read, and a row described before it landed would call every pattern unresolved. The
 *   reference is also the only place a shift's break is known — the day rows embed a shift without it
 *   — and without the break the expected week would be overstated.
 * - a pattern is created and edited in a dialog that writes all seven rows at once; the detail page is
 *   where one pattern is read in full.
 * - creating needs `work_schedule.create` and editing needs `work_schedule.update`, separate codes
 *   from the shift ones: an account can maintain shifts without maintaining patterns.
 */
function WorkSchedulesPage() {
  const { permitted } = usePermissions()
  const canUpdate = permitted(PERMISSIONS.SCHEDULE.WORK_SCHEDULE_UPDATE)

  const shifts = useShifts()
  const branches = useBranches()
  const branchNames = useMemo(() => labelTable(branches.rows), [branches.rows])

  const [editor, setEditor] = useState(null)
  const status = useScheduleStatus({
    kind: 'workSchedule',
    noun: 'work schedule',
    invalidates: ['schedule', 'attendance'],
    update: updateWorkSchedule,
    nameOf: (record) => record.code,
  })

  const list = useList({
    base: 'schedule',
    filterKeys: SCHEDULE_FILTER_KEYS,
    sortable: SCHEDULE_SORT_FIELDS,
    load: async (query, { signal }) =>
      fetchWorkSchedules({
        filters: query.filters,
        page: query.page,
        pageSize: query.pageSize,
        sort: query.sort,
        order: query.order,
        signal,
      }),
  })

  const described = useMemo(() => {
    const rows = Array.isArray(list.data?.data) ? list.data.data : []
    const map = new Map()

    for (const row of rows) {
      map.set(
        row.id,
        describeScheduleRow(row, {
          shiftsById: shifts.table,
          branchLabel: row.branchId === null ? null : (branchNames.get(row.branchId) ?? null),
        }),
      )
    }

    return map
  }, [list.data, shifts.table, branchNames])

  const describeRow = (row) => described.get(row.id) ?? describeScheduleRow(row, { shiftsById: shifts.table })

  const filters = [
    { key: 'code', label: 'Code', type: 'text', placeholder: 'Any code', width: '160px' },
    {
      key: 'branchId',
      label: 'Branch',
      type: 'select',
      options: optionsFrom(branches.rows, (row) => `${row.code} — ${row.name}`),
      placeholder: branches.status === 'ready' ? 'Any branch' : 'Branch list unavailable',
      width: '220px',
    },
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
      width: '120px',
      render: (row) => (
        <Link className="u-link u-mono" to={workSchedulePath(row)}>
          {row.code}
        </Link>
      ),
    },
    { key: 'name', header: 'Pattern', sortable: true, render: (row) => row.name },
    {
      key: 'week',
      header: 'Week',
      width: '310px',
      render: (row) => <WeekGrid grid={describeRow(row).grid} label={`${row.code} weekly pattern`} />,
    },
    {
      key: 'weekly',
      header: 'Expected week',
      width: '130px',
      render: (row) => {
        const summary = describeRow(row)
        return (
          <span className="org-cell">
            <span>{summary.weeklyLabel}</span>
            {summary.unresolvedDays > 0 ? (
              <span className="org-cell__meta">{summary.unresolvedDays} day(s) without an active shift</span>
            ) : null}
          </span>
        )
      },
    },
    {
      key: 'branch',
      header: 'Applies to',
      width: '150px',
      render: (row) => describeRow(row).branchLabel,
    },
    {
      key: 'isActive',
      header: 'Status',
      width: '110px',
      render: (row) => {
        const summary = describeRow(row)
        return (
          <Badge tone={summary.status.tone} dot>
            {summary.status.label}
          </Badge>
        )
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      width: '190px',
      render: (row) => (
        <RowActions
          actions={[
            {
              key: 'edit',
              label: 'Edit',
              onSelect: () => setEditor({ record: row }),
              hidden: !canUpdate,
            },
            {
              key: 'status',
              label: row.isActive === false ? 'Activate' : 'Deactivate',
              tone: 'secondary',
              onSelect: () => status.request(row),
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
        caption="Work schedules, ordered by code"
        description="A weekly pattern: which shift each weekday follows, or nothing for a day off. Assigning one to a person is done from a date on their assignments screen."
        area="work schedules"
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
          <>
            {status.failure === null ? null : (
              <InlineNotice tone="danger" title={status.failure.title} className="org-page__note">
                <p>{status.failure.message}</p>
              </InlineNotice>
            )}
            {shifts.status === 'ready' && shifts.total > shifts.rows.length ? (
              <InlineNotice
                tone="info"
                title="The pattern editor offers part of the shift list"
                className="org-page__note"
              >
                <p>
                  It lists {shifts.rows.length} of {shifts.total} shifts, which is one page. A pattern that
                  names a shift beyond that page still shows its code, but the shift cannot be chosen again
                  from the editor.
                </p>
              </InlineNotice>
            ) : null}
          </>
        }
        create={{
          label: 'Add work schedule',
          icon: 'meetings',
          permission: PERMISSIONS.SCHEDULE.WORK_SCHEDULE_CREATE,
          onClick: () => setEditor({ record: null }),
          disabled: shifts.status === 'forbidden',
          disabledReason:
            shifts.status === 'forbidden'
              ? 'A pattern is made of shifts, and your account cannot read them.'
              : undefined,
        }}
        empty={{
          icon: 'meetings',
          title: 'No work schedule exists yet',
          description:
            'A pattern is what an employee is assigned from a date. Build one from the shifts you defined, then assign it to somebody.',
          filteredTitle: 'No pattern matches these filters',
          filteredDescription: 'Clear the code, branch or status filter to see the rest.',
        }}
      />

      <p className="org-page__hint">
        Patterns are assigned per employee — open{' '}
        <Link className="u-link" to={assignmentsPath()}>
          assignments
        </Link>{' '}
        to put one in force from a date.
      </p>

      {editor === null ? null : (
        <WorkScheduleForm
          record={editor.record}
          shifts={shifts.rows}
          branches={branches.rows}
          onClose={() => setEditor(null)}
        />
      )}

      <StatusConfirm dialog={status.dialog} />
    </div>
  )
}

export default WorkSchedulesPage
