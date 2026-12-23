import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchHolidays } from '../../api/schedule.js'
import DataTable from '../../components/data/DataTable.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useResource } from '../../hooks/useResource.js'
import WeekGrid from './components/WeekGrid.jsx'
import { SCHEDULE_ROUTES, assignmentsPath, workSchedulePath } from './paths.js'
import { labelTable, useBranches, useShifts, useWorkSchedules } from './useSchedule.js'
import {
  WEEK,
  dayView,
  describeScheduleRow,
  describeShiftRow,
  todayWeekday,
  upcomingHolidays,
} from './viewModel.js'

/**
 * What the schedule configuration currently says, at a glance.
 *
 * Contract
 * - four independent reads (shifts, patterns, branches, the holiday calendar) and no server-side
 *   aggregation: the API publishes lists, so this page summarises lists and says how much of each it
 *   saw. A count that silently ignored page two would be a lie about the configuration.
 * - **the day view is a view of configuration, not a roster.** The API has no assignment-by-date read,
 *   so the only true statement about a weekday is which patterns have it as a working day and on which
 *   shift. The card says exactly that, and it is the honest half of "who works Thursday".
 * - the holiday card lists the soonest dates still ahead, from the calendar that applies to everybody
 *   plus every branch. A cancelled holiday is not listed: the resolver ignores it, so it is not a day
 *   off.
 * - nothing here writes. Every card links to the screen that owns the record.
 */
function ScheduleOverviewPage() {
  const shifts = useShifts()
  const schedules = useWorkSchedules()
  const branches = useBranches()
  const branchNames = useMemo(() => labelTable(branches.rows), [branches.rows])

  const [weekday, setWeekday] = useState(() => todayWeekday())

  const holidays = useResource('schedule:holidays:upcoming', ({ signal }) =>
    fetchHolidays({
      filters: { isActive: true },
      sort: 'holidayDate',
      order: 'desc',
      pageSize: 100,
      signal,
    }),
  )

  const shiftRows = shifts.rows.map((shift) => describeShiftRow(shift))
  const activeShifts = shiftRows.filter((row) => row.isActive)
  const futureHolidays = upcomingHolidays(
    holidays.status === 'ready' || holidays.status === 'empty' ? (holidays.data?.data ?? []) : [],
  )
  const nextHolidays = futureHolidays.slice(0, 4)
  const day = dayView(schedules.rows, weekday, { shiftsById: shifts.table })

  const shiftColumns = [
    {
      key: 'code',
      header: 'Code',
      width: '110px',
      render: (row) => <span className="u-mono u-nowrap">{row.code}</span>,
    },
    { key: 'name', header: 'Shift', render: (row) => <span className="u-nowrap">{row.name}</span> },
    {
      key: 'window',
      header: 'Window',
      render: (row) => (
        <span className="org-cell">
          <span className="u-mono u-nowrap">{row.window}</span>
          {row.overnight ? <span className="org-cell__meta">Next day</span> : null}
        </span>
      ),
    },
    { key: 'expected', header: 'Expected', width: '90px', render: (row) => row.expected },
  ]

  return (
    <div className="org-page">
      <div className="sch-overview">
        <Card
          title="Shifts"
          description="The windows attendance measures a day against."
          actions={
            <Link className="u-link" to={SCHEDULE_ROUTES.SHIFTS}>
              All shifts
            </Link>
          }
        >
          {shifts.status === 'loading' ? <Skeleton variant="block" height={120} /> : null}

          {shifts.status === 'forbidden' ? (
            <p className="org-page__hint">Your account cannot read shifts, so attendance has no windows it can show.</p>
          ) : null}

          {shifts.status === 'error' ? (
            <p className="org-page__hint">
              The shift list could not be loaded. {shifts.failure?.message ?? ''}
            </p>
          ) : null}

          {shifts.status === 'ready' || shifts.status === 'empty' ? (
            shiftRows.length === 0 ? (
              <EmptyState
                icon="attendance"
                title="No shift is defined"
                description="Without a shift, a weekly pattern has nothing to name and attendance expects no work. Define a day shift to start."
              />
            ) : (
              <>
                <p className="sch-note">
                  {activeShifts.length} active of {shiftRows.length} shown
                  {shifts.total > shiftRows.length ? ` (${shifts.total} in total)` : ''}. A pattern can only
                  name an active shift.
                </p>
                <DataTable
                  rows={shiftRows.slice(0, 5)}
                  columns={shiftColumns}
                  caption="The first five shifts by code"
                  dense
                />
              </>
            )
          ) : null}
        </Card>

        <Card
          title="Weekly patterns"
          description="The seven-day week each employee follows."
          actions={
            <Link className="u-link" to={SCHEDULE_ROUTES.WORK_SCHEDULES}>
              All patterns
            </Link>
          }
        >
          {schedules.status === 'loading' ? <Skeleton variant="block" height={160} /> : null}

          {schedules.status === 'forbidden' ? (
            <p className="org-page__hint">Your account cannot read work schedules.</p>
          ) : null}

          {schedules.status === 'error' ? (
            <p className="org-page__hint">
              The pattern list could not be loaded. {schedules.failure?.message ?? ''}
            </p>
          ) : null}

          {schedules.status === 'ready' || schedules.status === 'empty' ? (
            schedules.rows.length === 0 ? (
              <EmptyState
                icon="meetings"
                title="No pattern is defined"
                description="A pattern puts shifts into a week. Build one, then assign it to somebody from a date."
              />
            ) : (
              <ul className="sch-overview__patterns">
                {schedules.rows.slice(0, 4).map((row) => {
                  const summary = describeScheduleRow(row, {
                    shiftsById: shifts.table,
                    branchLabel: row.branchId === null ? null : (branchNames.get(row.branchId) ?? null),
                  })

                  return (
                    <li className="sch-overview__pattern" key={row.id}>
                      <div className="sch-overview__pattern-head">
                        <Link className="u-link u-mono" to={workSchedulePath(row)}>
                          {row.code}
                        </Link>
                        <span className="sch-overview__pattern-name">{row.name}</span>
                        <Badge tone={summary.status.tone}>{summary.status.label}</Badge>
                      </div>
                      <WeekGrid grid={summary.grid} label={`${row.code} weekly pattern`} />
                      <span className="sch-note">{summary.workingLabel}</span>
                    </li>
                  )
                })}
              </ul>
            )
          ) : null}
        </Card>

        <Card
          title="A day in the week"
          description="Which patterns work on a weekday, and on which shift. A view of configuration, not of who is rostered."
        >
          <div className="sch-dayview__controls">
            <Select
              label="Weekday"
              labelHidden
              options={WEEK.map((entry) => ({ value: String(entry.dayOfWeek), label: entry.label }))}
              value={String(weekday)}
              onChange={(event) => setWeekday(Number(event.target.value))}
            />
          </div>

          {schedules.status === 'ready' || schedules.status === 'empty' ? (
            <>
              <p className="sch-note">
                {day.workingCount === 0
                  ? `No pattern in view works on a ${day.label}.`
                  : `${day.workingCount} of ${day.workingCount + day.offCount} patterns in view work on a ${day.label}.`}
              </p>

              {day.rows.length === 0 ? (
                <EmptyState
                  icon="meetings"
                  title={`Nothing is scheduled for a ${day.label}`}
                  description="Either no pattern treats this weekday as a working day, or no pattern is defined yet."
                />
              ) : (
                <ul className="sch-dayview">
                  {day.rows.map((row) => (
                    <li className="sch-dayview__row" key={row.scheduleId}>
                      <span className="sch-dayview__head">
                        <Link
                          className="u-link u-mono"
                          to={
                            row.scheduleId === null
                              ? SCHEDULE_ROUTES.WORK_SCHEDULES
                              : workSchedulePath(row.scheduleId)
                          }
                        >
                          {row.code}
                        </Link>
                        <span className="sch-dayview__shift">{row.shiftLabel}</span>
                      </span>
                      <span className="sch-dayview__meta">
                        <span className="u-mono u-nowrap">{row.window ?? '—'}</span>
                        <span className="sch-dayview__expected">{row.expected}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              <InlineNotice tone="info" title="What this card does not say">
                <p>
                  Assignments are per employee and the API has no read for “who works on a date”, so this is
                  the set of patterns that treat {day.label} as a working day — not a roster. To see one
                  person&rsquo;s week, open their assignments.
                </p>
              </InlineNotice>

              {schedules.total > schedules.rows.length ? (
                <p className="sch-note">
                  Only the first {schedules.rows.length} of {schedules.total} patterns were read, so the count
                  above covers those.
                </p>
              ) : null}
            </>
          ) : null}
        </Card>

        <Card
          title="Next holidays"
          description="The soonest dates still ahead that attendance will treat as a holiday."
          actions={
            <Link className="u-link" to={SCHEDULE_ROUTES.HOLIDAYS}>
              Holiday calendar
            </Link>
          }
        >
          {holidays.status === 'loading' ? <Skeleton variant="block" height={120} /> : null}

          {holidays.status === 'forbidden' ? (
            <p className="org-page__hint">Your account cannot read the holiday calendar.</p>
          ) : null}

          {holidays.status === 'error' ? (
            <p className="org-page__hint">
              The holiday calendar could not be loaded. {holidays.failure?.message ?? ''}
            </p>
          ) : null}

          {holidays.status === 'ready' || holidays.status === 'empty' ? (
            nextHolidays.length === 0 ? (
              <EmptyState
                icon="announcements"
                title="No holiday lies ahead"
                description="Every date ahead is an ordinary working day as far as attendance is concerned. Add the public holidays for the year."
              />
            ) : (
              <ul className="sch-holidays">
                {nextHolidays.map((holiday) => (
                  <li className="sch-holidays__item" key={holiday.id ?? `${holiday.name}-${holiday.date}`}>
                    <span className="sch-holidays__date">
                      {holiday.dateLabel}
                      {holiday.weekday === null ? '' : ` · ${holiday.weekday}`}
                    </span>
                    <span className="sch-holidays__name">{holiday.name}</span>
                    <Badge tone={holiday.typeTone}>{holiday.typeLabel}</Badge>
                  </li>
                ))}
              </ul>
            )
          ) : null}

          {futureHolidays.length > nextHolidays.length ? (
            <p className="sch-note">
              {futureHolidays.length - nextHolidays.length} more holidays are ahead; the calendar lists them all.
            </p>
          ) : null}
        </Card>

        <Card
          title="Per-employee assignments"
          description="Which pattern each person follows, and from which day."
        >
          <p className="sch-note">
            An assignment is the only way a pattern reaches a person. It is effective-dated, one at a time,
            and closed by setting its last day — there is no bulk write and no roster grid.
          </p>
          <p className="org-page__hint">
            <Link className="u-link" to={assignmentsPath()}>
              Open assignments
            </Link>{' '}
            to choose an employee, read the pattern in force and put a new one in place.
          </p>
        </Card>
      </div>

      <p className="org-page__hint">
        Attendance expectations come from this configuration: a shift gives a day its window, a pattern
        decides whether the day is worked at all, and an assignment decides whose week it is.
      </p>
    </div>
  )
}
export default ScheduleOverviewPage
