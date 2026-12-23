import { useCallback, useMemo, useState } from 'react'
import { fetchOverview } from '../../api/attendance.js'
import { fetchContext } from '../../api/ess.js'
import { describeToday } from '../../ess/attendanceViewModel.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import { ESS_STATUS, describeContext } from '../../ess/viewModel.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import { DetailList, EssFailure, EssLoading } from '../ess/EssStates.jsx'
import { TodayCard } from '../ess/AttendanceUi.jsx'
import QuickAccess from './components/QuickAccess.jsx'

const LINKS = Object.freeze([
  {
    id: 'attendance',
    to: ESS_ROUTES.ATTENDANCE,
    title: 'My attendance',
    description: 'Check in or out, and read your own attendance history for any date range.',
  },
  {
    id: 'schedule',
    to: ESS_ROUTES.SCHEDULE,
    title: 'My schedule',
    description: 'Your assigned shift, working days, the days ahead, and the holidays that apply to you.',
  },
  {
    id: 'corrections',
    to: ESS_ROUTES.CORRECTIONS,
    title: 'Attendance corrections',
    description: 'Ask for a wrong punch to be corrected, and follow the requests you have sent.',
  },
  {
    id: 'requests',
    to: ESS_ROUTES.REQUESTS,
    title: 'My requests',
    description: 'Your leave applications and attendance corrections in one list, newest first.',
  },
  {
    id: 'documents',
    to: ESS_ROUTES.DOCUMENTS,
    title: 'My documents',
    description: 'The documents on file for you, with their verification state and expiry dates.',
  },
  {
    id: 'profile',
    to: ESS_ROUTES.PROFILE,
    title: 'My profile',
    description: 'Your own employee record: name, contact details, employment information and addresses.',
  },
  {
    id: 'profile-changes',
    to: ESS_ROUTES.PROFILE_CHANGES,
    title: 'Change requests',
    description: 'Ask Human Resources to correct a contact detail, your address or your emergency contact.',
  },
  {
    id: 'leave-cancellations',
    to: ESS_ROUTES.LEAVE_CANCELLATIONS,
    title: 'Cancellation requests',
    description: 'Ask Human Resources to cancel an approved leave, and follow the decision.',
  },
  {
    id: 'notifications',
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
    <div className="org-page">
      {workspace.status === ESS_STATUS.LOADING ? <EssLoading label="Loading your workspace" /> : null}

      {workspace.status === ESS_STATUS.ERROR && workspace.failure !== null ? (
        <EssFailure failure={workspace.failure} onRetry={workspace.reload} />
      ) : null}

      {workspace.status === ESS_STATUS.READY ? (
        <>
          <Card
            title={context.displayName ?? 'Your employee record'}
            description={context.employeeNumber}
            actions={
              context.statusLabel === null ? null : <Badge tone="info">{context.statusLabel}</Badge>
            }
          />

          {context.terminated ? (
            <InlineNotice tone="warning" title="Employment has ended">
              This record is read-only. Your employment details and attendance are shown for
              reference; no attendance can be recorded and no correction can be requested.
            </InlineNotice>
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

          {notice !== null ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

          <Card
            title="Where to go next"
            description="The pages your own record has. Every one of them reads and writes only your data."
          >
            <QuickAccess
              links={LINKS.map((link) => ({
                id: link.id,
                label: link.title,
                description: link.description,
                path: link.to,
              }))}
              limit={LINKS.length}
            />
          </Card>

          <Card title="Employment summary">
            <DetailList
              rows={context.rows}
              emptyLabel="No employment details are recorded for this account yet."
            />
          </Card>
        </>
      ) : null}
    </div>
  )
}

export default EmployeeDashboard
