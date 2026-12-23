import { Link } from 'react-router-dom'
import { describeConflicts } from '../../../access/capabilities.js'
import Badge from '../../../components/ui/Badge.jsx'
import EmptyState from '../../../components/ui/EmptyState.jsx'
import InlineNotice from '../../../components/ui/InlineNotice.jsx'
import { ESS_ROUTES } from '../../../ess/paths.js'
import DashboardPanel from './DashboardPanel.jsx'
import FactList from './FactList.jsx'
import { identityRows, authorityRows, workspaceMessage } from '../viewModel.js'

/**
 * The three panels every role dashboard can borrow.
 *
 * They exist so six screens can say the same true things about a session without six copies of the
 * same rows, and so the wording of "this account is not linked to an employee record" lives in one
 * place. Each page chooses which of them to draw and where — the composition is the page's.
 */

/** Who is signed in, from `GET /auth/me`. */
export function SessionPanel({ model, capabilities, className = '' }) {
  return (
    <DashboardPanel
      className={className}
      title="Your session"
      description="What the server told us about this sign-in."
      source="GET /auth/me"
    >
      <FactList rows={identityRows(model, capabilities)} />
    </DashboardPanel>
  )
}

/** The roles and the scope each applies at, from the capability payload. */
export function AuthorityPanel({ model, capabilities, className = '', description = null }) {
  const known = capabilities?.status === 'known'
  const conflicts = known ? describeConflicts(capabilities) : null

  return (
    <DashboardPanel
      className={className}
      title="Your authority"
      description={
        description ?? 'The roles the server resolved for this account, and where each applies.'
      }
      source="GET /auth/me"
      badge={
        known
          ? { label: `${capabilities.permissions.length} permissions`, tone: 'info' }
          : { label: 'Unknown', tone: 'neutral' }
      }
    >
      {known ? (
        <>
          <FactList
            rows={authorityRows(model)}
            emptyLabel="No role is assigned to this account, so it holds no permission. Self-service still works: it depends on owning an employee record, not on a role."
          />
          {conflicts === null ? null : (
            <InlineNotice tone="warning" title="A role conflict is blocking a permission">
              <p>{conflicts}</p>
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
  )
}

/** The caller's own employee record, if the account owns one. */
export function EmployeeRecordPanel({ model, hasEmployeeRecord, className = '' }) {
  const empty = model.workspace.facts.length === 0

  return (
    <DashboardPanel
      className={className}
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
      {empty ? (
        <EmptyState
          icon="employees"
          title="No employee details to show"
          description={workspaceMessage(model.employeeStatus)}
        />
      ) : (
        <>
          <p className="dashboard__workspace-name">
            {model.workspace.name}
            {model.workspace.statusLabel === null ? null : (
              <Badge tone="neutral" size="sm">
                {model.workspace.statusLabel}
              </Badge>
            )}
          </p>
          <FactList rows={model.workspace.facts} />
        </>
      )}
    </DashboardPanel>
  )
}
