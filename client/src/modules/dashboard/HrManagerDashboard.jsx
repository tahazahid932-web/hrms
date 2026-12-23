import InlineNotice from '../../components/ui/InlineNotice.jsx'
import DashboardPanel from './components/DashboardPanel.jsx'
import QuickAccess from './components/QuickAccess.jsx'
import SummaryPanel from './components/SummaryPanel.jsx'
import { AuthorityPanel, EmployeeRecordPanel } from './components/SessionPanels.jsx'
import { useDashboardModel } from './useDashboardModel.js'

/**
 * The HR manager dashboard — `/hr-manager/dashboard`, for `HR_MANAGER`.
 *
 * A manager's day starts with the team, not with the catalogue: today's attendance and the four
 * queues that wait on a decision come first, and the population they belong to follows. The shortcut
 * list is deliberately short and operational — the directory, the review queues, the balances — and
 * carries no configuration, because this role holds none of the configuration grants. The page says
 * where its grants apply, using the scope the server resolved rather than a guess.
 *
 * Distinct from `HR_ADMIN` by composition and intent, not by data: the two roles hold the same read
 * grants in this build, so they read the same numbers. This dashboard is a working queue; that one is
 * an administration surface.
 */
const MANAGER_SECTIONS = Object.freeze([
  'attendanceToday',
  'leave',
  'attendanceCorrections',
  'profileChanges',
  'leaveCancellations',
  'workforce',
  'leaveBalances',
])

const DECISION_AREAS = Object.freeze([
  'leave-queue',
  'attendance-corrections',
  'profile-changes',
  'leave-cancellations',
])

const TEAM_AREAS = Object.freeze(['employees', 'attendance-records', 'leave-balances', 'leave-requests'])

function HrManagerDashboard() {
  const { capabilities, groups, model, links, hasEmployeeRecord } = useDashboardModel()

  const scopes = model.identity.scopeSummary.map((entry) => `${entry.role}: ${entry.scopes}`).join(' · ')

  return (
    <div className="dashboard dashboard--hr-manager">
      {model.notice === null ? null : (
        <InlineNotice tone={model.notice.tone} title={model.notice.title}>
          <p>{model.notice.message}</p>
          <p className="notice__meta">{model.notice.reason}</p>
        </InlineNotice>
      )}

      <InlineNotice tone="neutral" title="Your team, today">
        <p>
          Every count on this page is limited to the part of the organisation your grant covers
          {scopes === '' ? '' : ` — ${scopes}`}. A team outside it is not missing data: it is outside
          what the server will answer for this account.
        </p>
      </InlineNotice>

      <div className="dashboard__grid">
        <DashboardPanel
          className="dashboard__panel--wide"
          title="Today, and what waits on you"
          description="The day first, then the four queues this role decides, then the population behind them."
          source="GET /dashboard/summary"
        >
          <SummaryPanel groups={groups} selection={MANAGER_SECTIONS} view="tiles" />
        </DashboardPanel>

        <DashboardPanel
          title="Decide"
          description="The queues counted above, in the order a manager usually works them."
          source={null}
        >
          <QuickAccess links={links(DECISION_AREAS)} limit={DECISION_AREAS.length} />
        </DashboardPanel>

        <DashboardPanel
          title="Your people"
          description="The records this role maintains. Editing an employee record is HR administration; here the work is reviewing what employees ask for."
          source={null}
        >
          <QuickAccess links={links(TEAM_AREAS)} limit={TEAM_AREAS.length} />
        </DashboardPanel>

        <AuthorityPanel
          model={model}
          capabilities={capabilities}
          description="The roles resolved for this account and the scope each applies at. The counts above are limited to the same scope."
        />

        <EmployeeRecordPanel model={model} hasEmployeeRecord={hasEmployeeRecord} />
      </div>
    </div>
  )
}

export default HrManagerDashboard
