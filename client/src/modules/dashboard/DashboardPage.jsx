import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import Badge from '../../components/ui/Badge.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import { describeConflicts } from '../../access/capabilities.js'
import { resolveNavigation } from '../../access/navigation.js'
import { useAuth } from '../../hooks/useAuth.js'
import { useCapabilities } from '../../hooks/useCapabilities.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import DashboardPanel from './components/DashboardPanel.jsx'
import FactList from './components/FactList.jsx'
import PlannedModules from './components/PlannedModules.jsx'
import QuickAccess from './components/QuickAccess.jsx'
import SummaryPanel from './components/SummaryPanel.jsx'
import { describeDashboard, workspaceMessage } from './viewModel.js'

/**
 * The dashboard every signed-in account lands on.
 *
 * Contract
 * - props: `variant` ('admin' | 'operations') changes one sentence of framing and nothing else. The
 *   numbers below are the same for every account that reaches this page, because they come from the
 *   server's own scope rules rather than from a guess about what a role ought to see.
 * - every panel states its source, and a panel that cannot be filled says why instead of showing a
 *   zero. There are no charts, no sparklines and no invented trends: nothing on this page is drawn
 *   from data that does not exist.
 * - the quick-access list is the resolved navigation, so the page and the sidebar can never disagree.
 * - "Live totals" is the only panel that fetches on its own (`GET /dashboard/summary`); everything
 *   else comes from what the session and the self-service context already answered.
 */
function DashboardPage({ variant = 'admin' }) {
  const { user } = useAuth()
  const { capabilities, employee, hasEmployeeRecord } = useCapabilities()

  const groups = useMemo(
    () => resolveNavigation({ capabilities, hasEmployeeRecord }),
    [capabilities, hasEmployeeRecord],
  )

  const model = useMemo(
    () => describeDashboard({ user, employee, capabilities, groups }),
    [capabilities, employee, groups, user],
  )

  const identityRows = [
    { label: 'Signed in as', value: model.identity.name },
    { label: 'Email', value: model.identity.email ?? '—' },
    { label: 'Account type', value: model.identity.accountType },
    ...(model.identity.roles.length === 0
      ? [{ label: 'Roles', value: capabilities.status === 'known' ? 'None assigned' : 'Not reported' }]
      : [{ label: 'Roles', value: model.identity.roles.join(', ') }]),
    ...(model.identity.permissionsHeld === null
      ? []
      : [{ label: 'Permissions held', value: String(model.identity.permissionsHeld) }]),
    { label: 'Last sign-in', value: model.identity.lastLoginAt ?? 'Not recorded on this session' },
  ]

  const scopeRows = model.identity.scopeSummary.map((entry) => ({
    label: entry.role,
    value: entry.scopes,
  }))

  const workspaceEmpty = model.workspace.facts.length === 0

  return (
    <div className="dashboard">
      {model.notice !== null ? (
        <InlineNotice tone={model.notice.tone} title={model.notice.title}>
          <p>{model.notice.message}</p>
          <p className="notice__meta">{model.notice.reason}</p>
        </InlineNotice>
      ) : null}

      {variant === 'operations' ? (
        <InlineNotice tone="neutral" title="Operations workspace">
          <p>
            Facilities, cafeteria, assets, visitors and helpdesk are not part of this build: none of
            them has an API yet. The panels below show what this session can actually open.
          </p>
        </InlineNotice>
      ) : null}

      <div className="dashboard__grid">
        <DashboardPanel
          className="dashboard__panel--wide"
          title="Quick access"
          description="Every destination this session can reach, in the order the navigation offers them."
          source={null}
        >
          <QuickAccess links={model.links} />
        </DashboardPanel>

        <DashboardPanel
          title="Your session"
          description="What the server told us about this sign-in."
          source="GET /auth/me"
        >
          <FactList rows={identityRows} />
        </DashboardPanel>

        <DashboardPanel
          title="Live totals"
          description="Counted by the modules that own the rules, inside the part of the organisation your roles reach."
          source="GET /dashboard/summary"
        >
          <SummaryPanel groups={groups} />
        </DashboardPanel>

        <DashboardPanel
          title="Your authority"
          description="The roles the server resolved for this account, and where each applies."
          source="GET /auth/me"
          badge={
            capabilities.status === 'known'
              ? { label: `${capabilities.permissions.length} permissions`, tone: 'info' }
              : { label: 'Unknown', tone: 'neutral' }
          }
        >
          {capabilities.status === 'known' ? (
            <>
              <FactList
                rows={scopeRows}
                emptyLabel="No role is assigned to this account, so it holds no permission. Self-service still works: it depends on owning an employee record, not on a role."
              />
              {describeConflicts(capabilities) === null ? null : (
                <InlineNotice tone="warning" title="A role conflict is blocking a permission">
                  <p>{describeConflicts(capabilities)}</p>
                </InlineNotice>
              )}
            </>
          ) : (
            <EmptyState
              icon="lock"
              title="Not reported"
              description="The server did not describe this account's authority, so no permission-gated area is drawn."
            />
          )}
        </DashboardPanel>

        <DashboardPanel
          title="Your employee record"
          description="Ownership-based: an account either owns an employee record or it does not."
          source="GET /ess/context"
          badge={
            hasEmployeeRecord === true
              ? { label: 'Linked', tone: 'success' }
              : hasEmployeeRecord === false
                ? { label: 'Not linked', tone: 'neutral' }
                : { label: 'Checking', tone: 'info' }
          }
          footer={
            hasEmployeeRecord === true ? (
              <Link className="card__footer-link" to={ESS_ROUTES.DASHBOARD}>
                Open the self-service workspace
              </Link>
            ) : null
          }
        >
          {workspaceEmpty ? (
            <EmptyState
              icon="employees"
              title="No employee details to show"
              description={workspaceMessage(model.employeeStatus)}
            />
          ) : (
            <>
              <p className="dashboard__workspace-name">
                {model.workspace.name}
                {model.workspace.statusLabel !== null ? (
                  <Badge tone="neutral" size="sm">
                    {model.workspace.statusLabel}
                  </Badge>
                ) : null}
              </p>
              <FactList rows={model.workspace.facts} />
            </>
          )}
        </DashboardPanel>

        <DashboardPanel
          className="dashboard__panel--wide"
          title="Waiting on the backend"
          description="Modules with a designed interface and no API behind them yet. None of them is reachable, and none of them is faked."
          source={null}
        >
          <PlannedModules items={model.planned} />
        </DashboardPanel>
      </div>
    </div>
  )
}

export default DashboardPage
