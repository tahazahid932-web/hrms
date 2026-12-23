import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchOverview } from '../../api/attendance.js'
import { fetchContext } from '../../api/ess.js'
import { describeToday } from '../../ess/attendanceViewModel.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import { ESS_STATUS, describeContext } from '../../ess/viewModel.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { DetailList, EssFailure, EssLoading } from '../ess/EssStates.jsx'
import { TodayCard } from '../ess/AttendanceUi.jsx'

const LINKS = Object.freeze([
  {
    to: ESS_ROUTES.ATTENDANCE,
    title: 'My attendance',
    description: 'Check in or out, and read your own attendance history for any date range.',
  },
  {
    to: ESS_ROUTES.SCHEDULE,
    title: 'My schedule',
    description: 'Your assigned shift, working days, the days ahead, and the holidays that apply to you.',
  },
  {
    to: ESS_ROUTES.CORRECTIONS,
    title: 'Attendance corrections',
    description: 'Ask for a wrong punch to be corrected, and follow the requests you have sent.',
  },
  {
    to: ESS_ROUTES.REQUESTS,
    title: 'My requests',
    description: 'Your leave applications and attendance corrections in one list, newest first.',
  },
  {
    to: ESS_ROUTES.DOCUMENTS,
    title: 'My documents',
    description: 'The documents on file for you, with their verification state and expiry dates.',
  },
  {
    to: ESS_ROUTES.PROFILE,
    title: 'My profile',
    description: 'Your own employee record: name, contact details, employment information and addresses.',
  },
  {
    to: ESS_ROUTES.PROFILE_CHANGES,
    title: 'Change requests',
    description: 'Ask Human Resources to correct a contact detail, your address or your emergency contact.',
  },
  {
    to: ESS_ROUTES.LEAVE_CANCELLATIONS,
    title: 'Cancellation requests',
    description: 'Ask Human Resources to cancel an approved leave, and follow the decision.',
  },
  {
    to: ESS_ROUTES.NOTIFICATIONS,
    title: 'My notifications',
    description: 'Decisions on your requests, and changes made to your own record.',
  },
])

/**
 * The employee dashboard.
 *
 * Two reads, both about the signed-in account only: the self-service context (`GET /ess/context`)
 * and today's attendance (`GET /attendance/me`, whose `today` member is the card below). Nothing
 * is hardcoded and nothing is inferred from the account type — an account without an employee
 * record is told so, because the server refuses it.
 */
function EmployeeDashboard() {
  const workspace = useEssResource(fetchContext)
  const attendance = useEssResource(fetchOverview)
  const [notice, setNotice] = useState(null)
  const reloadAttendance = attendance.reload

  const context = useMemo(() => describeContext(workspace.data), [workspace.data])
  const today = useMemo(() => describeToday(attendance.data), [attendance.data])

  const afterPunch = useCallback(
    (message) => {
      setNotice(message)
      reloadAttendance()
    },
    [reloadAttendance],
  )

  return (
    <div className="ess-page">
      {workspace.status === ESS_STATUS.LOADING ? <EssLoading label="Loading your workspace" /> : null}

      {workspace.status === ESS_STATUS.ERROR && workspace.failure !== null ? (
        <EssFailure failure={workspace.failure} onRetry={workspace.reload} />
      ) : null}

      {workspace.status === ESS_STATUS.READY ? (
        <>
          <section className="panel ess-hero">
            <div>
              <p className="ess-hero__eyebrow">Signed in as</p>
              <h2 className="ess-hero__name">{context.displayName ?? 'Your employee record'}</h2>
              {context.employeeNumber !== null ? (
                <p className="ess-hero__meta">{context.employeeNumber}</p>
              ) : null}
            </div>
            {context.statusLabel !== null ? (
              <span className="badge">{context.statusLabel}</span>
            ) : null}
          </section>

          {context.terminated ? (
            <section className="panel ess-notice" role="status">
              <h2 className="panel__title">Employment has ended</h2>
              <p className="panel__text">
                This record is read-only. Your employment details and attendance are shown for
                reference; no attendance can be recorded and no correction can be requested.
              </p>
            </section>
          ) : null}

          {attendance.status === ESS_STATUS.LOADING ? (
            <EssLoading label="Loading today's attendance" />
          ) : null}

          {attendance.status === ESS_STATUS.ERROR && attendance.failure !== null ? (
            <EssFailure failure={attendance.failure} onRetry={attendance.reload} />
          ) : null}

          {attendance.status === ESS_STATUS.READY ? (
            <TodayCard today={today} onDone={afterPunch} readOnly={context.terminated} />
          ) : null}

          {notice !== null ? (
            <p className="att-message att-message--ok" role="status">
              {notice}
            </p>
          ) : null}

          <section className="ess-records">
            {LINKS.map((link) => (
              <article className="ess-record" key={link.to}>
                <h2 className="ess-record__heading">{link.title}</h2>
                <p className="ess-record__meta">{link.description}</p>
                <p className="ess-record__action">
                  <Link className="ess-action" to={link.to}>
                    Open
                  </Link>
                </p>
              </article>
            ))}
          </section>

          <section className="panel">
            <h2 className="panel__title">Employment summary</h2>
            <DetailList
              rows={context.rows}
              emptyLabel="No employment details are recorded for this account yet."
            />
          </section>
        </>
      ) : null}
    </div>
  )
}

export default EmployeeDashboard
