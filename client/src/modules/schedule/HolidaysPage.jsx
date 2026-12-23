import { useCallback, useState } from 'react'
import { HOLIDAY_SORT_FIELDS, fetchHolidays, updateHoliday } from '../../api/schedule.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import RowActions from '../../components/data/RowActions.jsx'
import { nextSort } from '../../components/data/tableSort.js'
import ListScreen from '../../components/records/ListScreen.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import { useList } from '../../hooks/useList.js'
import { usePermissions } from '../../hooks/usePermissions.js'
import { optionsFrom } from '../../hooks/useReferenceOptions.js'
import HolidayForm from './components/HolidayForm.jsx'
import StatusConfirm from './components/StatusConfirm.jsx'
import { labelTable, useBranches } from './useSchedule.js'
import { useScheduleStatus } from './useScheduleStatus.js'
import {
  HOLIDAY_FILTER_KEYS,
  booleanOptions,
  describeHolidayRow,
  groupHolidaysByYear,
  holidayTypeOptions,
} from './viewModel.js'

/**
 * The holiday calendar.
 *
 * Contract
 * - `GET /holidays` with its three filters: `branchId`, `holidayType` and `isActive`. Sorting is
 *   `holidayDate` or `name`.
 * - **the branch filter is inclusive, not exclusive.** The server answers a `branchId` filter with
 *   that branch's holidays *plus* the organisation-wide ones, which is what "the calendar for this
 *   branch" means. The screen says so above the table instead of letting somebody conclude that an
 *   organisation-wide holiday belongs to the chosen branch.
 * - writes reuse the **shift** permissions: there is no `holiday.*` code. Gating this screen on
 *   anything else would gate it on something that does not exist.
 * - no delete. Cancelling is `isActive: false`, and a cancelled date stays on file, marked, because
 *   "we used to observe this" is a fact worth keeping.
 * - the year grouping below the table groups the rows in hand. There is no year filter and no year
 *   aggregate on the endpoint, so it says when it grouped one page rather than the whole calendar.
 * - `isRecurringAnnually` is displayed as stored. Attendance matches a holiday on its exact date, so
 *   the flag is a note, not a rule; the screen never claims next year is covered.
 */
function HolidaysPage() {
  const { permitted } = usePermissions()
  const canWrite = permitted(PERMISSIONS.SCHEDULE.SHIFT_UPDATE)

  const branches = useBranches()
  const branchNames = labelTable(branches.rows)

  const [editor, setEditor] = useState(null)
  const status = useScheduleStatus({
    kind: 'holiday',
    noun: 'holiday',
    invalidates: ['schedule', 'attendance'],
    update: updateHoliday,
    nameOf: (record) => record.name,
  })

  const list = useList({
    base: 'schedule',
    filterKeys: HOLIDAY_FILTER_KEYS,
    sortable: HOLIDAY_SORT_FIELDS,
    load: async (query, { signal }) =>
      fetchHolidays({
        filters: query.filters,
        page: query.page,
        pageSize: query.pageSize,
        sort: query.sort,
        order: query.order,
        signal,
      }),
  })

  const rows = Array.isArray(list.data?.data) ? list.data.data : []
  const labelOf = useCallback((branchId) => branchNames.get(branchId) ?? null, [branchNames])
  const describeRow = (row) => describeHolidayRow(row, { labelOf })
  const byYear = groupHolidaysByYear(rows, { labelOf })

  const total = list.data?.pagination?.total ?? null
  const groupedOnePage = total !== null && total > rows.length

  const filters = [
    {
      key: 'branchId',
      label: 'Branch',
      type: 'select',
      options: optionsFrom(branches.rows, (row) => `${row.code} — ${row.name}`),
      placeholder: branches.status === 'ready' ? 'Any branch' : 'Branch list unavailable',
      width: '220px',
    },
    {
      key: 'holidayType',
      label: 'Type',
      type: 'select',
      options: holidayTypeOptions(),
      placeholder: 'Any type',
      width: '170px',
    },
    {
      key: 'isActive',
      label: 'Status',
      type: 'select',
      options: booleanOptions('Observed'),
      placeholder: 'Any status',
      width: '160px',
    },
  ]

  const columns = [
    {
      key: 'holidayDate',
      header: 'Date',
      sortable: true,
      width: '180px',
      render: (row) => {
        const holiday = describeRow(row)
        return (
          <span className="org-cell">
            <span>{holiday.dateLabel}</span>
            <span className="org-cell__meta">{holiday.weekday ?? '—'}</span>
          </span>
        )
      },
    },
    { key: 'name', header: 'Holiday', sortable: true, render: (row) => row.name },
    {
      key: 'holidayType',
      header: 'Type',
      width: '130px',
      render: (row) => {
        const holiday = describeRow(row)
        return <Badge tone={holiday.typeTone}>{holiday.typeLabel}</Badge>
      },
    },
    { key: 'scope', header: 'Applies to', width: '190px', render: (row) => describeRow(row).scope },
    {
      key: 'recurring',
      header: 'Repeats',
      width: '140px',
      render: (row) => {
        const holiday = describeRow(row)
        return holiday.recurring ? (
          <span className="org-cell">
            <span>Every year</span>
            <span className="org-cell__meta">Stored, not applied</span>
          </span>
        ) : (
          <span className="u-subtle">One year</span>
        )
      },
    },
    {
      key: 'isActive',
      header: 'Status',
      width: '130px',
      render: (row) => {
        const holiday = describeRow(row)
        return (
          <Badge tone={holiday.isActive ? 'success' : 'neutral'} dot>
            {holiday.isActive ? 'Observed' : 'Cancelled'}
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
              hidden: !canWrite,
            },
            {
              key: 'status',
              label: row.isActive === false ? 'Restore' : 'Cancel',
              tone: 'secondary',
              onSelect: () => status.request(row),
              hidden: !canWrite,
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
        caption="Holidays, in date order by default"
        description="Dates the organisation does not work. Attendance treats a holiday as a holiday, not as an absence, and only for the branches it applies to."
        area="holidays"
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
            {list.filters.branchId === undefined ? null : (
              <InlineNotice tone="info" title="A branch filter includes the organisation-wide calendar" className="org-page__note">
                <p>
                  Choosing a branch answers with that branch&rsquo;s holidays plus the ones that apply to
                  everybody. That is the calendar the branch actually observes, not a list of holidays owned by
                  the branch.
                </p>
              </InlineNotice>
            )}
          </>
        }
        create={{
          label: 'Add holiday',
          icon: 'announcements',
          permission: PERMISSIONS.SCHEDULE.SHIFT_CREATE,
          onClick: () => setEditor({ record: null }),
        }}
        empty={{
          icon: 'announcements',
          title: 'No holiday is recorded',
          description:
            'Without a holiday, attendance treats the date as an ordinary working day: a missing punch can become an absence. Add the public holidays for each year.',
          filteredTitle: 'No holiday matches these filters',
          filteredDescription: 'Clear the branch, type or status filter. Holidays are ordered by date.',
        }}
      />

      <Card
        title="By year"
        description={
          groupedOnePage
            ? 'The page on screen, grouped by calendar year. The endpoint has no year filter, so this is not the whole calendar.'
            : 'The rows in the table, grouped by calendar year.'
        }
      >
        {byYear.length === 0 ? (
          <p className="org-page__hint">No holiday is loaded, so there is nothing to group.</p>
        ) : (
          <div className="sch-years">
            {byYear.map((group) => (
              <section className="sch-year" key={group.year}>
                <h3 className="sch-year__title">
                  {group.year} <span className="u-subtle">· {group.count}</span>
                </h3>
                <ul className="sch-year__list">
                  {group.rows.map((holiday) => (
                    <li className="sch-year__item" key={holiday.id ?? `${holiday.name}-${holiday.date}`}>
                      <span className="sch-year__date">{holiday.dateLabel}</span>
                      <span className="sch-year__name">{holiday.name}</span>
                      <Badge tone={holiday.typeTone}>{holiday.typeLabel}</Badge>
                      {holiday.isActive ? null : <Badge tone="neutral">Cancelled</Badge>}
                      {holiday.isBranchSpecific ? (
                        <span className="u-subtle">{holiday.scope}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Card>

      <p className="org-page__hint">
        Holidays are written with the shift permissions, because the catalogue defines no holiday right of its
        own. A cancelled holiday is kept on file; nothing here deletes one.
      </p>

      {editor === null ? null : (
        <HolidayForm
          record={editor.record}
          branches={branches.rows}
          defaultBranchId={list.filters.branchId ?? ''}
          onClose={() => setEditor(null)}
        />
      )}

      <StatusConfirm dialog={status.dialog} />
    </div>
  )
}

export default HolidaysPage
