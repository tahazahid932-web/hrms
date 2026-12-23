import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { updateWorkSchedule } from '../../api/schedule.js'
import Can from '../../access/Can.jsx'
import { PERMISSIONS } from '../../auth/permissions.js'
import DataTable from '../../components/data/DataTable.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import FactGrid from '../../components/records/FactGrid.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import StatusConfirm from './components/StatusConfirm.jsx'
import WeekGrid from './components/WeekGrid.jsx'
import WorkScheduleForm from './components/WorkScheduleForm.jsx'
import { assignmentsPath } from './paths.js'
import { labelTable, useBranches, useShifts, useWorkSchedule } from './useSchedule.js'
import { useScheduleStatus } from './useScheduleStatus.js'
import { describeScheduleFacts, describeScheduleRow } from './viewModel.js'

/**
 * One weekly pattern in full.
 *
 * Contract
 * - `GET /work-schedules/:id`, which is the only read that carries the day rows.
 * - the week is shown twice on purpose: as seven cells, which is how a pattern is compared at a
 *   glance, and as a table with each day's window and expected minutes, which is how one day is
 *   checked. The table keeps a weekday with no stored row in the list and marks it off, because the
 *   resolver treats it as an off day.
 * - the page says who is *not* shown: assignments are per employee and no endpoint lists the people
 *   on a pattern, so "who follows this" is answered from the other side, on an employee's assignments
 *   screen. A card that guessed would be a roster nobody maintains.
 * - editing replaces the whole week. Deactivating is offered here and on the list, with the same
 *   confirmation: assignments already made keep resolving from the pattern, and only new ones are
 *   refused.
 */
function WorkSchedulePage() {
  const { scheduleId } = useParams()

  const shifts = useShifts()
  const branches = useBranches()
  const branchNames = useMemo(() => labelTable(branches.rows), [branches.rows])

  const schedule = useWorkSchedule(scheduleId)
  const [editing, setEditing] = useState(false)

  const status = useScheduleStatus({
    kind: 'workSchedule',
    noun: 'work schedule',
    invalidates: ['schedule', 'attendance'],
    update: updateWorkSchedule,
    nameOf: (record) => record.code,
  })

  const dayColumns = [
    {
      key: 'day',
      header: 'Day',
      width: '150px',
      render: (row) => <span className="u-nowrap">{row.label}</span>,
    },
    {
      key: 'shift',
      header: 'Shift',
      // A day off names no shift because nothing is expected of it; "No shift" would read as a hole.
      render: (row) => {
        if (row.isWorkingDay !== true) return <span className="u-subtle">Off</span>
        return row.shiftLabel === null ? <span className="u-subtle">No shift</span> : row.shiftLabel
      },
    },
    {
      key: 'window',
      header: 'Window',
      width: '190px',
      render: (row) =>
        row.window === null ? (
          <span className="u-subtle">—</span>
        ) : (
          <span className="org-cell">
            <span className="u-mono u-nowrap">{row.window}</span>
            {row.overnight ? <span className="org-cell__meta">Ends the next day</span> : null}
          </span>
        ),
    },
    {
      key: 'expected',
      header: 'Expected',
      width: '120px',
      render: (row) => (row.isWorkingDay ? row.expectedLabel : '—'),
    },
    {
      key: 'state',
      header: 'Scheduled',
      width: '190px',
      render: (row) => {
        if (row.isWorkingDay !== true) {
          return (
            <span className="org-cell">
              <Badge tone="neutral">Off</Badge>
              {row.hasRow === false ? <span className="org-cell__meta">No row: treated as off</span> : null}
            </span>
          )
        }

        if (row.unresolved) {
          return <Badge tone="warning">No active shift</Badge>
        }

        return <Badge tone="success">Working day</Badge>
      },
    },
  ]

  return (
    <div className="org-page">
      <p className="org-page__hint">
        <Link className="u-link" to="/schedule/work-schedules">
          Back to work schedules
        </Link>
        {' · '}
        <Link className="u-link" to={assignmentsPath()}>
          Assign a pattern to somebody
        </Link>
      </p>

      <ResourceView
        resource={schedule}
        permission={PERMISSIONS.SCHEDULE.SHIFT_READ}
        area="this work schedule"
        loading={<Skeleton variant="block" height={260} />}
        empty={
          <p className="org-page__hint">
            This work schedule does not exist, or it is outside what your account can read.
          </p>
        }
      >
        {(record) => {
          const summary = describeScheduleRow(record, {
            shiftsById: shifts.table,
            branchLabel: record.branchId == null ? null : (branchNames.get(record.branchId) ?? null),
          })

          return (
            <>
              <Card
                title={record.name}
                description="One weekly pattern: the shift each weekday follows, and what that comes to."
                actions={
                  <>
                    <Badge tone={summary.status.tone} dot>
                      {summary.status.label}
                    </Badge>
                    <Can permission={PERMISSIONS.SCHEDULE.WORK_SCHEDULE_UPDATE}>
                      <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => status.request(record)}
                        disabled={status.pending}
                      >
                        {record.isActive === false ? 'Activate' : 'Deactivate'}
                      </Button>
                    </Can>
                  </>
                }
              >
                <FactGrid
                  columns={2}
                  rows={describeScheduleFacts(record, {
                    shiftsById: shifts.table,
                    branchLabel: record.branchId == null ? null : (branchNames.get(record.branchId) ?? null),
                  })}
                />

                {summary.unresolvedDays > 0 ? (
                  <InlineNotice tone="warning" title="Some working days name a shift that is not active">
                    <p>
                      {summary.unresolvedDays} of the {summary.workingDays} working days point at a shift that is
                      missing or switched off. Attendance resolves those days as unscheduled: it will not expect
                      work on them and will not record an absence. Choose an active shift for each of them.
                    </p>
                  </InlineNotice>
                ) : null}
              </Card>

              <Card
                title="The week"
                description="Seven cells, then each day's window. A weekday with no stored row is a day off, which is how attendance reads it."
              >
                <WeekGrid grid={summary.grid} label={`${record.code} weekly pattern`} />

                <DataTable
                  rows={summary.grid}
                  rowKey="dayOfWeek"
                  columns={dayColumns}
                  caption={`${record.code} — each weekday`}
                  dense
                />
              </Card>

              <Card
                title="Who follows this pattern"
                description="Assignments are held per employee, and no endpoint lists the people on a pattern."
              >
                <p className="org-page__hint">
                  To see whether somebody is on this pattern, open their assignments screen — for example from
                  the employee directory — and read the assignment in force. To put somebody on it, assign it from
                  a date; only an active pattern can be assigned.
                </p>
              </Card>

              {status.failure === null ? null : (
                <InlineNotice tone="danger" title={status.failure.title} className="org-page__note">
                  <p>{status.failure.message}</p>
                </InlineNotice>
              )}

              {editing ? (
                <WorkScheduleForm
                  record={record}
                  shifts={shifts.rows}
                  branches={branches.rows}
                  onClose={() => setEditing(false)}
                />
              ) : null}

              <StatusConfirm dialog={status.dialog} />
            </>
          )
        }}
      </ResourceView>
    </div>
  )
}
export default WorkSchedulePage
