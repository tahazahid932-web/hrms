import InlineNotice from '../../components/ui/InlineNotice.jsx'
import DashboardPanel from './components/DashboardPanel.jsx'
import QuickAccess from './components/QuickAccess.jsx'
import SummaryPanel from './components/SummaryPanel.jsx'
import { AuthorityPanel, EmployeeRecordPanel, SessionPanel } from './components/SessionPanels.jsx'
import { useDashboardModel } from './useDashboardModel.js'

/**
 * The administrator dashboard — `/admin/dashboard`, for `SYSTEM_ADMIN`.
 *
 * The one audience whose grants are global, so this is the only dashboard that reads all seven
 * sections *and* every administrative area on one page. Its hierarchy is organisation before person:
 * the whole workforce, then where the platform is administered.
 *
 * Quick access is ordered the way platform administration is actually done — people and structure
 * first, then the day's attendance, then leave configuration — rather than alphabetically. Every link
 * comes from the resolved navigation, so this page cannot offer a screen the session will be refused,
 * and the list shrinks by itself if a grant is ever removed from the role.
 */
const ADMIN_AREAS = Object.freeze([
  'employees',
  'departments',
  'designations',
  'positions',
  'branches',
  'locations',
  'attendance-records',
  'attendance-report',
  'schedule-setup',
  'leave-configuration',
  'leave-balances',
  'leave-accrual',
])

function AdminDashboard() {
  const { capabilities, groups, model, links, hasEmployeeRecord } = useDashboardModel()

  return (
    <div className="dashboard dashboard--admin">
      {model.notice === null ? null : (
        <InlineNotice tone={model.notice.tone} title={model.notice.title}>
          <p>{model.notice.message}</p>
          <p className="notice__meta">{model.notice.reason}</p>
        </InlineNotice>
      )}

      <div className="dashboard__grid">
        <DashboardPanel
          className="dashboard__panel--wide"
          title="Organisation at a glance"
          description="Every count the platform keeps, read from the module that owns the rule: the workforce, today's attendance, the queues holding work, and the balance behind it."
          source="GET /dashboard/summary"
        >
          <SummaryPanel groups={groups} view="tiles" />
        </DashboardPanel>

        <DashboardPanel
          title="Platform administration"
          description="Every administrative area your account can open, in the order this dashboard works: people, structure, then the day."
          source={null}
        >
          <QuickAccess links={links(ADMIN_AREAS)} limit={ADMIN_AREAS.length} />
        </DashboardPanel>

        <AuthorityPanel model={model} capabilities={capabilities} />

        <SessionPanel model={model} capabilities={capabilities} />

        <EmployeeRecordPanel model={model} hasEmployeeRecord={hasEmployeeRecord} />
      </div>
    </div>
  )
}

export default AdminDashboard
