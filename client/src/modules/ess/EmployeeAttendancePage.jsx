import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchOverview } from '../../api/attendance.js'
import { describeHistory, describeToday } from '../../ess/attendanceViewModel.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import { ESS_STATUS, formatDate } from '../../ess/viewModel.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { useSelfEmployment } from '../../hooks/useSelfEmployment.js'
import { EssFailure, EssLoading } from './EssStates.jsx'
import { RangeFilter, StatusPill, TodayCard } from './AttendanceUi.jsx'

function HistoryTable({ rows }) {
  if (rows.length === 0) {
    return (
      <p className="ess-empty">
        No attendance records were returned for this range. A day with no record is not an
        absence — it means no attendance was recorded for it.
      </p>
    )
  }

  return (
    <div className="att-table-wrap">
      <table className="att-table">
        <caption className="att-table__caption">
          Your own attendance, newest first. Times are shown in your device&apos;s timezone.
        </caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Shift</th>
            <th scope="col">Check in</th>
            <th scope="col">Check out</th>
            <th scope="col">Worked</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">
                <span className="att-table__date">{row.date ?? '—'}</span>
                {row.weekday !== null ? <span className="att-table__weekday">{row.weekday}</span> : null}
                {row.isCorrected ? <span className="att-table__flag">Corrected</span> : null}
              </th>
              <td>{row.shiftName ?? '—'}</td>
              <td>{row.checkIn ?? '—'}</td>
              <td>{row.checkOut ?? '—'}</td>
              <td>{row.duration ?? '—'}</td>
              <td>
                <StatusPill status={row.status} label={row.statusLabel} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * My attendance: today's state and the employee's own history.
 *
 * The range is the filter and the bound: the API returns a range, not a page, and refuses one
 * longer than it allows, so the screen asks for a window and renders what comes back.
 */
function EmployeeAttendancePage() {
  const [range, setRange] = useState({ from: '', to: '' })
  const [notice, setNotice] = useState(null)
  const loader = useCallback(() => fetchOverview(range), [range])
  const { status, data, failure, reload } = useEssResource(loader)
  const employment = useSelfEmployment()

  const today = useMemo(() => describeToday(data), [data])
  const rows = useMemo(() => describeHistory(data?.data), [data])

  const afterPunch = useCallback(
    (message) => {
      setNotice(message)
      reload()
    },
    [reload],
  )

  return (
    <div className="ess-page">
      <p className="ess-back">
        <Link to={ESS_ROUTES.DASHBOARD}>Back to dashboard</Link>
      </p>

      {status === ESS_STATUS.LOADING ? <EssLoading label="Loading your attendance" /> : null}

      {status === ESS_STATUS.ERROR && failure !== null ? (
        <EssFailure failure={failure} onRetry={reload} />
      ) : null}

      {status === ESS_STATUS.READY ? (
        <>
          <TodayCard today={today} onDone={afterPunch} readOnly={employment.terminated} />

          {notice !== null ? (
            <p className="att-message att-message--ok" role="status">
              {notice}
            </p>
          ) : null}

          <section className="panel ess-section">
            <h2 className="panel__title">History</h2>
            <p className="panel__text">
              Records the server holds for the range you choose. Leave both ends empty to see the
              default window.
            </p>
            <RangeFilter
              from={range.from}
              to={range.to}
              onApply={({ from, to }) => setRange({ from, to })}
            />
            {data?.from !== null && data?.to !== null ? (
              <p className="att-range-note">
                Showing {rows.length} {rows.length === 1 ? 'record' : 'records'} from{' '}
                {formatDate(data.from)} to {formatDate(data.to)}.
              </p>
            ) : null}
            <HistoryTable rows={rows} />
          </section>

          {employment.terminated ? (
            <section className="panel ess-notice" role="status">
              <h2 className="panel__title">Employment has ended</h2>
              <p className="panel__text">
                Your attendance stays visible for reference, but no punch can be recorded and no
                correction can be requested.
              </p>
            </section>
          ) : (
            <section className="panel ess-link-card">
              <div>
                <h2 className="panel__title">Need a record corrected?</h2>
                <p className="panel__text">
                  A wrong punch is fixed by asking for a correction, not by editing the record.
                </p>
              </div>
              <Link className="ess-action" to={ESS_ROUTES.CORRECTIONS}>
                Attendance corrections
              </Link>
            </section>
          )}
        </>
      ) : null}
    </div>
  )
}

export default EmployeeAttendancePage
