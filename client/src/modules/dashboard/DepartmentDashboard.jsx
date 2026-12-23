import InlineNotice from '../../components/ui/InlineNotice.jsx'
import DashboardPanel from './components/DashboardPanel.jsx'
import QuickAccess from './components/QuickAccess.jsx'
import SummaryPanel from './components/SummaryPanel.jsx'
import { AuthorityPanel, EmployeeRecordPanel } from './components/SessionPanels.jsx'
import { useDashboardModel } from './useDashboardModel.js'

/**
 * The department dashboard — `/department/dashboard`, for `DEPARTMENT_MANAGER`.
 *
 * The narrowest of the five role dashboards, and the only one whose whole reading is a team: the
 * department's workforce, its day, the two queues it decides (leave and attendance corrections) and
 * the balances it may see. It holds no write grant, so nothing here pretends to offer one — the
 * shortcuts are reads and the two decision queues.
 *
 * The scope sentence is the important line on this page. A department manager's grants apply inside
 * one department, and the counts follow the server's scope rule rather than this screen's opinion:
 * saying so is what keeps a small number from looking like thin data.
 */
const DEPARTMENT_SECTIONS = Object.freeze([
  'workforce',
  'attendanceToday',
  'leave',
  'attendanceCorrections',
  'leaveBalances',
])

const DECISION_AREAS = Object.freeze(['leave-queue', 'attendance-corrections'])

const TEAM_AREAS = Object.freeze([
  'employees',
  'attendance-records',
  'attendance-report',
  'leave-balances',
  'departments',
])

function DepartmentDashboard() {
  const { capabilities, groups, model, links, hasEmployeeRecord } = useDashboardModel()

  // `scopeSummary` holds the sentence already: describing it again would turn "everywhere" into
  // "No scope recorded", which is the opposite of what the line is for.
  const scopes = model.identity.scopeSummary.map((entry) => `${entry.role}: ${entry.scopes}`).join(' · ')

  return (
    <div className="dashboard dashboard--department">
      {model.notice === null ? null : (
        <InlineNotice tone={model.notice.tone} title={model.notice.title}>
          <p>{model.notice.message}</p>
          <p className="notice__meta">{model.notice.reason}</p>
        </InlineNotice>
      )}

      <InlineNotice tone="neutral" title="Your department">
        <p>
          This dashboard reads one department: its people, its day, and the leave and corrections it
          decides
          {scopes === '' ? '' : ` (${scopes})`}. The server applies that scope to every number below,
          so a team of three is a complete answer, not a truncated one.
        </p>
      </InlineNotice>

      <div className="dashboard__grid">
        <DashboardPanel
          className="dashboard__panel--wide"
          title="Your team"
          description="The department's workforce, its attendance today, what it is waiting on, and the leave it has left."
          source="GET /dashboard/summary"
        >
          <SummaryPanel groups={groups} selection={DEPARTMENT_SECTIONS} />
        </DashboardPanel>

        <DashboardPanel
          title="Waiting on you"
          description="Two queues reach this role: leave applications, and the attendance corrections the team has asked for."
          source={null}
        >
          <QuickAccess links={links(DECISION_AREAS)} limit={DECISION_AREAS.length} />
        </DashboardPanel>

        <DashboardPanel
          title="Team records"
          description="Read-only access to the department: the directory, the day's records and the report over a window."
          source={null}
        >
          <QuickAccess links={links(TEAM_AREAS)} limit={TEAM_AREAS.length} />
        </DashboardPanel>

        <AuthorityPanel
          model={model}
          capabilities={capabilities}
          description="A department manager's grants apply inside one department. The counts above are limited to it."
          className="dashboard__panel--wide"
        />

        <EmployeeRecordPanel
          model={model}
          hasEmployeeRecord={hasEmployeeRecord}
          className="dashboard__panel--wide"
        />
      </div>
    </div>
  )
}

export default DepartmentDashboard
