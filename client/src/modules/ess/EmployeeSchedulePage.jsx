import { useCallback, useMemo } from 'react'
import { fetchSchedule } from '../../api/attendance.js'
import { describeSchedule } from '../../ess/attendanceViewModel.js'
import { ESS_STATUS } from '../../ess/viewModel.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import FactGrid from '../../components/records/FactGrid.jsx'
import DataTable from '../../components/data/DataTable.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import { StatusPill } from './AttendanceUi.jsx'
import { EssEmpty, EssFailure, EssLoading } from './EssStates.jsx'

const DAY_NAMES = Object.freeze({
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
  7: 'Sunday',
})

function Pattern({ days }) {
  if (days.length === 0) {
    return <EssEmpty title="Your schedule pattern has no weekdays recorded." />
  }

  return (
    <ul className="ess-pattern">
      {days.map((day) => (
        <li className="ess-pattern__day" key={day.dayOfWeek ?? 'unknown'}>
          <span className="ess-pattern__name">{DAY_NAMES[day.dayOfWeek] ?? 'Day'}</span>
          <span className="ess-pattern__shift">
            {day.isWorkingDay ? (day.shiftWindow ?? day.shiftName ?? 'Working day') : 'Off'}
          </span>
        </li>
      ))}
    </ul>
  )
}

function dayState(day) {
  if (day.isHoliday) return { status: 'HOLIDAY', label: 'Holiday' }
  if (day.isWeeklyOff) return { status: 'WEEKLY_OFF', label: 'Weekly off' }
  if (day.scheduled) return { status: 'SCHEDULED', label: 'Working day' }
  return { status: 'UNSCHEDULED', label: 'Not scheduled' }
}

const DAY_COLUMNS = Object.freeze([
  {
    key: 'date',
    header: 'Date',
    width: '170px',
    render: (day) => (
      <span className="org-cell">
        {day.date ?? '—'}
        <span className="org-cell__meta">{day.weekday ?? '—'}</span>
      </span>
    ),
  },
  {
    key: 'shift',
    header: 'Shift',
    render: (day) => day.shiftWindow ?? day.shiftName ?? '—',
  },
  { key: 'expected', header: 'Expected', width: '120px', render: (day) => day.expected ?? '—' },
  {
    key: 'state',
    header: 'Day',
    width: '150px',
    render: (day) => {
      const state = dayState(day)
      return <StatusPill status={state.status} label={state.label} />
    },
  },
])

const HOLIDAY_COLUMNS = Object.freeze([
  {
    key: 'date',
    header: 'Date',
    width: '200px',
    render: (holiday) => (
      <span className="org-cell">
        {holiday.date ?? '—'}
        <span className="org-cell__meta">{holiday.weekday ?? '—'}</span>
      </span>
    ),
  },
  { key: 'name', header: 'Holiday', render: (holiday) => holiday.name ?? 'Holiday' },
  {
    key: 'type',
    header: 'Type',
    width: '150px',
    render: (holiday) => (holiday.type === null ? '—' : <Badge>{holiday.type}</Badge>),
  },
])

/**
 * My schedule: the assignment in force, its weekly pattern, the resolved days and the holidays
 * that apply to this employee's branch.
 *
 * Read-only throughout. There is no control that assigns a shift, changes a working day or adds a
 * holiday, because there is no self-service route for any of them.
 */
function EmployeeSchedulePage() {
  const loader = useCallback(() => fetchSchedule(), [])
  const { status, data, failure, reload } = useEssResource(loader)
  const schedule = useMemo(() => describeSchedule(data), [data])

  const assignment = schedule.hasAssignment
    ? [
        { label: 'Schedule', value: schedule.scheduleName },
        { label: 'Effective from', value: schedule.effectiveFrom },
        {
          label: 'Effective to',
          value: schedule.isOpenEnded ? 'No end date' : schedule.effectiveTo,
        },
      ].filter((row) => row.value !== null && row.value !== undefined && row.value !== '')
    : []

  return (
    <div className="org-page">
      {status === ESS_STATUS.LOADING ? <EssLoading label="Loading your schedule" /> : null}

      {status === ESS_STATUS.ERROR && failure !== null ? (
        <EssFailure failure={failure} onRetry={reload} />
      ) : null}

      {status === ESS_STATUS.READY ? (
        <>
          <Card
            title={schedule.scheduleName ?? 'No schedule assigned'}
            description={schedule.scheduleCode}
            actions={<Badge>Read-only</Badge>}
          />

          <Card title="Assignment">
            {schedule.hasAssignment ? (
              <FactGrid rows={assignment} columns={2} />
            ) : (
              <EssEmpty
                title="No schedule is assigned to you yet"
                description="Your administrator assigns shifts; an unscheduled day is not an absence."
              />
            )}
          </Card>

          {schedule.hasAssignment ? (
            <Card title="Weekly pattern">
              <Pattern days={schedule.pattern} />
            </Card>
          ) : null}

          <Card
            title="Upcoming days"
            description={
              schedule.from !== null && schedule.to !== null
                ? `${schedule.from} to ${schedule.to}.`
                : 'The window is set by the server.'
            }
          >
            <DataTable
              columns={DAY_COLUMNS}
              rows={schedule.days}
              rowKey="key"
              caption="How each day in the window resolves, including weekly offs and holidays."
              dense
              emptyState={<EssEmpty title="No days were resolved for this window." />}
            />
          </Card>

          <Card
            title="Holidays"
            description="Public holidays for your branch, and holidays that apply to everyone."
          >
            <DataTable
              columns={HOLIDAY_COLUMNS}
              rows={schedule.holidays}
              rowKey="key"
              caption="The holidays that apply to you in this window."
              dense
              emptyState={
                <EssEmpty title="No holidays fall in this window for your branch." />
              }
            />
          </Card>
        </>
      ) : null}
    </div>
  )
}

export default EmployeeSchedulePage
