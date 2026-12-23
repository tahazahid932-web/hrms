import { Navigate } from 'react-router-dom'
import Card from '../../components/ui/Card.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import FactList from './components/FactList.jsx'
import QuickAccess from './components/QuickAccess.jsx'
import { RESOLUTION_STATUS, resolutionExplanation, resolveDashboard } from '../../access/dashboards.js'
import { DASHBOARD_ROUTES } from './paths.js'
import { roleLabel } from './viewModel.js'
import { useDashboardModel } from './useDashboardModel.js'

/**
 * `/dashboard` — the page for an account no dashboard belongs to.
 *
 * Six dashboards cover five roles and employee self-service. This is the seventh case, and it is not
 * a placeholder: an account can genuinely have no home screen — no system role and no employee record,
 * a role this build has no dashboard for, or two roles assigned at the same priority so that the
 * server refuses to rank them. Failing closed needs somewhere to land that is neither a 404 nor
 * somebody else's screen, and that says what happened in plain words.
 *
 * It is also the link target every error and not-found screen offers, so a signed-in account that
 * follows "go home" arrives where it belongs: an account with a dashboard is forwarded to it, an
 * account without one is told why and shown everything it *can* reach.
 */
function DashboardAccessPage() {
  const { capabilities, model, groups, links, hasEmployeeRecord } = useDashboardModel()
  const resolution = resolveDashboard({ capabilities, hasEmployeeRecord })

  if (resolution.status === RESOLUTION_STATUS.RESOLVED) {
    return <Navigate to={resolution.path} replace />
  }

  if (resolution.status === RESOLUTION_STATUS.PENDING) {
    return (
      <div className="dashboard dashboard--access">
        <Card title="Your dashboard" description="Working out which dashboard belongs to this account.">
          <p className="fact-list__empty" role="status">
            {resolutionExplanation(resolution)}
          </p>
        </Card>
      </div>
    )
  }

  const roles = model.identity.roles

  // This page is itself the dashboard destination, so listing it would be a link to where the reader
  // already is. Everything else the session can open is offered.
  const reachable = groups
    .flatMap((group) => group.items)
    .filter((item) => item.path !== DASHBOARD_ROUTES.NEUTRAL)
    .map((item) => item.id)
  const destinations = links(reachable)

  return (
    <div className="dashboard dashboard--access">
      <InlineNotice tone="info" title="No role dashboard for this account">
        <p>{resolutionExplanation(resolution)}</p>
        <p className="notice__meta">
          Nothing is hidden that this account could otherwise open: the destinations below are exactly
          what the session may reach.
        </p>
      </InlineNotice>

      <div className="dashboard__grid">
        <Card
          title="What this account is"
          description="The roles the server resolved, and where each applies."
        >
          <FactList
            rows={[
              { label: 'Signed in as', value: model.identity.name },
              { label: 'Account type', value: model.identity.accountType },
              { label: 'Roles', value: roles.length === 0 ? 'None assigned' : roles.join(', ') },
              ...model.identity.scopeSummary.map((entry) => ({
                label: entry.role,
                value: entry.scopes,
              })),
            ]}
            emptyLabel="No roles are assigned to this account."
          />
          {resolution.roles.length === 0 ? null : (
            <p className="fact-list__empty">
              Reported as {resolution.roles.map((code) => roleLabel(code)).join(', ')}.
            </p>
          )}
        </Card>

        <Card
          title="Where you can go"
          description="Every destination this session can reach, in the order the navigation offers them."
        >
          {destinations.length === 0 ? (
            <EmptyState
              icon="lock"
              title="No destinations"
              description="This account reaches no screen in this build. An administrator can assign a role, or link an employee record."
            />
          ) : (
            <QuickAccess links={destinations} limit={100} />
          )}
        </Card>
      </div>
    </div>
  )
}

export default DashboardAccessPage
