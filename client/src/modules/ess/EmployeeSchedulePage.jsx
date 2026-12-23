import { useCallback, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { fetchSchedule } from '../../api/attendance.js'
import { describeSchedule } from '../../ess/attendanceViewModel.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import { ESS_STATUS } from '../../ess/viewModel.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { EssFailure, EssLoading } from './EssStates.jsx'
import { Fact, StatusPill } from './AttendanceUi.jsx'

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
    return <p className="ess-empty">Your schedule pattern has no weekdays recorded.</p>
  }

  return (
    <ul className="att-pattern">
      {days.map((day) => (
        <li className="att-pattern__day" key={day.dayOfWeek ?? 'unknown'}>
          <span className="att-pattern__name">{DAY_NAMES[day.dayOfWeek] ?? 'Day'}</span>
          <span className="att-pattern__shift">
            {day.isWorkingDay ? (day.shiftWindow ?? day.shiftName ?? 'Working day') : 'Off'}
          </span>
        </li>
      ))}
    </ul>
  )
}

function DayList({ days }) {
  if (days.length === 0) {
    return <p className="ess-empty">No days were resolved for this window.</p>
  }

  return (
    <div className="att-table-wrap">
      <table className="att-table">
        <caption className="att-table__caption">
          How each day in the window resolves, including weekly offs and holidays.
        </caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Shift</th>
            <th scope="col">Expected</th>
            <th scope="col">Day</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.key}>
              <th scope="row">
                <span className="att-table__date">{day.date ?? '—'}</span>
                {day.weekday !== null ? <span className="att-table__weekday">{day.weekday}</span> : null}
              </th>
              <td>{day.shiftWindow ?? day.shiftName ?? '—'}</td>
              <td>{day.expected ?? '—'}</td>
              <td>
                {day.isHoliday ? (
                  <StatusPill status="HOLIDAY" label="Holiday" />
                ) : day.isWeeklyOff ? (
                  <StatusPill status="WEEKLY_OFF" label="Weekly off" />
                ) : day.scheduled ? (
                  <StatusPill status="SCHEDULED" label="Working day" />
                ) : (
                  <StatusPill status="UNSCHEDULED" label="Not scheduled" />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function HolidayList({ holidays }) {
  if (holidays.length === 0) {
    return <p className="ess-empty">No holidays fall in this window for your branch.</p>
  }

  return (
    <ul className="att-holidays">
      {holidays.map((holiday) => (
        <li className="att-holidays__item" key={holiday.key}>
          <span className="att-holidays__date">
            {holiday.date ?? '—'}
            {holiday.weekday !== null ? ` · ${holiday.weekday}` : ''}
          </span>
          <span className="att-holidays__name">{holiday.name ?? 'Holiday'}</span>
          {holiday.type !== null ? <span className="badge">{holiday.type}</span> : null}
        </li>
      ))}
    </ul>
  )
}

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

  return (
    <div className="ess-page">
      <p className="ess-back">
        <Link to={ESS_ROUTES.DASHBOARD}>Back to dashboard</Link>
      </p>

      {status === ESS_STATUS.LOADING ? <EssLoading label="Loading your schedule" /> : null}

      {status === ESS_STATUS.ERROR && failure !== null ? (
        <EssFailure failure={failure} onRetry={reload} />
      ) : null}

      {status === ESS_STATUS.READY ? (
        <>
          <section className="panel ess-hero">
            <div>
              <p className="ess-hero__eyebrow">My schedule</p>
              <h2 className="ess-hero__name">{schedule.scheduleName ?? 'No schedule assigned'}</h2>
              {schedule.scheduleCode !== null ? (
                <p className="ess-hero__meta">{schedule.scheduleCode}</p>
              ) : null}
            </div>
            <span className="badge">Read-only</span>
          </section>

          <section className="panel ess-section">
            <h2 className="panel__title">Assignment</h2>
            {schedule.hasAssignment ? (
              <div className="att-facts">
                <Fact label="Schedule" value={schedule.scheduleName} />
                <Fact label="Effective from" value={schedule.effectiveFrom} />
                <Fact label="Effective to" value={schedule.isOpenEnded ? 'No end date' : schedule.effectiveTo} />
              </div>
            ) : (
              <p className="ess-empty">
                No schedule is assigned to you yet. Your administrator assigns shifts; an
                unscheduled day is not an absence.
              </p>
            )}
          </section>

          {schedule.hasAssignment ? (
            <section className="panel ess-section">
              <h2 className="panel__title">Weekly pattern</h2>
              <Pattern days={schedule.pattern} />
            </section>
          ) : null}

          <section className="panel ess-section">
            <h2 className="panel__title">Upcoming days</h2>
            <p className="panel__text">
              {schedule.from !== null && schedule.to !== null
                ? `${schedule.from} to ${schedule.to}.`
                : 'The window is set by the server.'}
            </p>
            <DayList days={schedule.days} />
          </section>

          <section className="panel ess-section">
            <h2 className="panel__title">Holidays</h2>
            <p className="panel__text">
              Public holidays for your branch, and holidays that apply to everyone.
            </p>
            <HolidayList holidays={schedule.holidays} />
          </section>
        </>
      ) : null}
    </div>
  )
}

export default EmployeeSchedulePage
