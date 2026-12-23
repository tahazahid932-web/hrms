import InlineNotice from '../../components/ui/InlineNotice.jsx'
import DashboardPanel from './components/DashboardPanel.jsx'
import QuickAccess from './components/QuickAccess.jsx'
import SummaryPanel from './components/SummaryPanel.jsx'
import { AuthorityPanel, EmployeeRecordPanel } from './components/SessionPanels.jsx'
import { useDashboardModel } from './useDashboardModel.js'

/**
 * The operations dashboard — `/operations/dashboard`, for `OPERATIONS_MANAGER`.
 *
 * Operations runs the day: who is in, who is missing a punch, which branch is short. It holds exactly
 * one of the seven summary sections — today's attendance, limited to its branches — so this page
 * promotes that reading to the whole point of the screen instead of padding it with sections the role
 * cannot see. The attendance breakdown is the dashboard: records, then each status the day produced.
 *
 * What is *not* here is stated once, plainly, rather than drawn as five empty cards: approvals and
 * employee records belong to roles that hold those permissions, and a count nobody can act on is not
 * a feature. The areas this role does own — records, the report, locations, and the structure it reads
 * — are the shortcuts.
 */
const OPERATIONS_AREAS = Object.freeze([
  'attendance-records',
  'attendance-report',
  'locations',
  'branches',
  'departments',
  'designations',
  'positions',
])

function OperationsDashboard() {
  const { capabilities, groups, model, links, hasEmployeeRecord } = useDashboardModel()

  return (
    <div className="dashboard dashboard--operations">
      {model.notice === null ? null : (
        <InlineNotice tone={model.notice.tone} title={model.notice.title}>
          <p>{model.notice.message}</p>
          <p className="notice__meta">{model.notice.reason}</p>
        </InlineNotice>
      )}

      <div className="dashboard__grid">
        <DashboardPanel
          className="dashboard__panel--wide"
          title="Today across your branches"
          description="Every attendance record in the branches your grant reaches, for the business day the server counted. The status breakdown is what the day actually produced — a status with no records is not listed rather than shown as zero."
          source="GET /dashboard/summary"
        >
          <SummaryPanel groups={groups} selection={['attendanceToday']} view="tiles" />
        </DashboardPanel>

        <DashboardPanel
          title="Operations areas"
          description="The screens this role works in: the day's records, the report over a window, and the locations the records belong to."
          source={null}
        >
          <QuickAccess links={links(OPERATIONS_AREAS)} limit={OPERATIONS_AREAS.length} />
        </DashboardPanel>

        <AuthorityPanel
          model={model}
          capabilities={capabilities}
          description="Operations is granted at branch scope, which is why the count above covers your branches and not the organisation."
        />

        <InlineNotice tone="neutral" title="Why the rest is not here">
          <p>
            Leave approvals, profile-change reviews and employee records belong to the roles that may
            decide them. This dashboard does not draw those panels as empty or as zero: a queue nobody
            here can act on is not information, it is noise. Attendance remains the operational view,
            and it is complete for the branches this account covers.
          </p>
          <p className="notice__meta">
            Facilities, cafeteria, assets, visitors and helpdesk are not part of this build: none of
            them has an API yet.
          </p>
        </InlineNotice>

        <EmployeeRecordPanel model={model} hasEmployeeRecord={hasEmployeeRecord} />
      </div>
    </div>
  )
}

export default OperationsDashboard
