import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchOverview } from '../../api/attendance.js'
import { describeHistory, describeToday } from '../../ess/attendanceViewModel.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import { ESS_STATUS, formatDate } from '../../ess/viewModel.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { useSelfEmployment } from '../../hooks/useSelfEmployment.js'
import DataTable from '../../components/data/DataTable.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import { RangeFilter, StatusPill, TodayCard } from './AttendanceUi.jsx'
import { EssEmpty, EssFailure, EssLoading } from './EssStates.jsx'

const HISTORY_CAPTION =
  'Your own attendance, newest first. Times are shown in your device’s timezone.'

function historyColumns() {
  return [
    {
      key: 'date',
      header: 'Date',
      width: '170px',
      render: (row) => (
        <span className="org-cell">
          {row.date ?? '—'}
          <span className="org-cell__meta">{row.weekday ?? '—'}</span>
        </span>
      ),
    },
    { key: 'shiftName', header: 'Shift', render: (row) => row.shiftName ?? '—' },
    { key: 'checkIn', header: 'Check in', width: '120px', render: (row) => row.checkIn ?? '—' },
    { key: 'checkOut', header: 'Check out', width: '120px', render: (row) => row.checkOut ?? '—' },
    { key: 'duration', header: 'Worked', width: '110px', render: (row) => row.duration ?? '—' },
    {
      key: 'status',
      header: 'Status',
      width: '140px',
      render: (row) => (
        <span className="ess-status-cell">
          <StatusPill status={row.status} label={row.statusLabel} />
          {row.isCorrected ? <Badge tone="info">Corrected</Badge> : null}
        </span>
      ),
    },
  ]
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
    <div className="org-page">
      {status === ESS_STATUS.LOADING ? <EssLoading label="Loading your attendance" /> : null}

      {status === ESS_STATUS.ERROR && failure !== null ? (
        <EssFailure failure={failure} onRetry={reload} />
      ) : null}

      {status === ESS_STATUS.READY ? (
        <>
          <TodayCard today={today} onDone={afterPunch} readOnly={employment.terminated} />

          {notice !== null ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

          <Card
            title="History"
            description="Records the server holds for the range you choose. Leave both ends empty to see the default window."
          >
            <RangeFilter
              from={range.from}
              to={range.to}
              onApply={({ from, to }) => setRange({ from, to })}
            />

            {data?.from !== null && data?.to !== null ? (
              <p className="org-page__hint">
                Showing {rows.length} {rows.length === 1 ? 'record' : 'records'} from{' '}
                {formatDate(data.from)} to {formatDate(data.to)}.
              </p>
            ) : null}

            <DataTable
              columns={historyColumns()}
              rows={rows}
              rowKey="key"
              caption={HISTORY_CAPTION}
              dense
              emptyState={
                <EssEmpty
                  variant="filtered"
                  title="No attendance records in this range"
                  description="A day with no record is not an absence — it means no attendance was recorded for it."
                />
              }
            />
          </Card>

          {employment.terminated ? (
            <InlineNotice tone="warning" title="Employment has ended">
              Your attendance stays visible for reference, but no punch can be recorded and no
              correction can be requested.
            </InlineNotice>
          ) : (
            <Card
              title="Need a record corrected?"
              description="A wrong punch is fixed by asking for a correction, not by editing the record."
              actions={
                <Link className="button button--secondary button--sm" to={ESS_ROUTES.CORRECTIONS}>
                  Attendance corrections
                </Link>
              }
            />
          )}
        </>
      ) : null}
    </div>
  )
}

export default EmployeeAttendancePage
