import InlineNotice from '../../components/ui/InlineNotice.jsx'
import DashboardPanel from './components/DashboardPanel.jsx'
import QuickAccess from './components/QuickAccess.jsx'
import SummaryPanel from './components/SummaryPanel.jsx'
import { AuthorityPanel, EmployeeRecordPanel } from './components/SessionPanels.jsx'
import { useDashboardModel } from './useDashboardModel.js'

/**
 * The HR administration dashboard — `/hr/dashboard`, for `HR_ADMIN`.
 *
 * HR administration is a *reviewing* job: requests arrive from employees and have to be decided, and
 * the records behind them belong to this role. So the page leads with the reading order an HR officer
 * works in — the workforce, what is waiting on a decision, then today — and its shortcuts are the
 * configuration surfaces only an HR administrator holds: departments, designations, positions, leave
 * types, balances and accrual runs.
 *
 * This role and `HR_MANAGER` hold much the same read access, so the two dashboards carry the same
 * numbers. Their difference is real and is where it should be: this page is organised around
 * administration (configuration and the whole workforce), the manager's around a department's day and
 * its queues. Inventing a different figure to tell them apart would be the thing this product refuses
 * to do.
 */
const HR_SECTIONS = Object.freeze([
  'workforce',
  'leave',
  'profileChanges',
  'attendanceCorrections',
  'attendanceToday',
  'leaveCancellations',
  'leaveBalances',
])

const REVIEW_AREAS = Object.freeze([
  'leave-queue',
  'profile-changes',
  'attendance-corrections',
  'leave-cancellations',
])

const ADMINISTRATION_AREAS = Object.freeze([
  'employees',
  'departments',
  'designations',
  'positions',
  'leave-configuration',
  'leave-balances',
  'leave-accrual',
])

function HrAdminDashboard() {
  const { capabilities, groups, model, links, hasEmployeeRecord } = useDashboardModel()

  return (
    <div className="dashboard dashboard--hr-admin">
      {model.notice === null ? null : (
        <InlineNotice tone={model.notice.tone} title={model.notice.title}>
          <p>{model.notice.message}</p>
          <p className="notice__meta">{model.notice.reason}</p>
        </InlineNotice>
      )}

      <div className="dashboard__grid">
        <DashboardPanel
          className="dashboard__panel--wide"
          title="What HR owns today"
          description="The workforce in scope, the decisions waiting on this office, and the day it is all happening in — each read from the module that owns the rule."
          source="GET /dashboard/summary"
        >
          <SummaryPanel groups={groups} selection={HR_SECTIONS} />
        </DashboardPanel>

        <DashboardPanel
          title="Reviews waiting"
          description="Each queue below is counted in the panel above; the links go to the screens where the decisions are made."
          source={null}
        >
          <QuickAccess links={links(REVIEW_AREAS)} limit={REVIEW_AREAS.length} />
        </DashboardPanel>

        <DashboardPanel
          title="HR administration"
          description="Configuration and records only this office holds: the structure, the leave catalogue and the balances behind it."
          source={null}
        >
          <QuickAccess links={links(ADMINISTRATION_AREAS)} limit={ADMINISTRATION_AREAS.length} />
        </DashboardPanel>

        <AuthorityPanel
          model={model}
          capabilities={capabilities}
          description="The roles resolved for this account and their scope. HR administration is normally granted everywhere, which is why the counts above are organisation-wide."
        />

        <EmployeeRecordPanel model={model} hasEmployeeRecord={hasEmployeeRecord} />
      </div>
    </div>
  )
}

export default HrAdminDashboard
