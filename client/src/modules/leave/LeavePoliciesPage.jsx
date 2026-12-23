import { useMemo, useState } from 'react'
import { fetchLeavePolicies } from '../../api/leaveAdmin.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import DataTable from '../../components/data/DataTable.jsx'
import RowActions from '../../components/data/RowActions.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Select from '../../components/ui/Select.jsx'
import { SkeletonTable } from '../../components/ui/Skeleton.jsx'
import useResource from '../../hooks/useResource.js'
import { usePermissions } from '../../hooks/usePermissions.js'
import { accrualFrequencyLabel, describePolicyRow, unitLabel } from './viewModel.js'
import { useLeaveTypes } from './useLeave.js'
import { AssessmentDialog, OverrideDialog, PolicyDialog, VerifyPolicyDialog } from './components/PolicyDialogs.jsx'
import { VerificationBadge } from './components/StatusBadge.jsx'
import { useLeaveEmployeeOptions } from './useLeave.js'

/**
 * Leave policies: the versioned entitlement behind each leave type.
 *
 * Contract
 * - `GET /leave/policies` returns every version, active or not, ordered by code and version. The screen
 *   shows them together because a policy's history is the point: "what did annual leave grant in
 *   March" is answered by the version, not by the current row alone.
 * - a create is a **new version**. Reusing a code closes the previous active version the day before
 *   the new one starts, which is why the form asks only for a start date.
 * - three writes attach to one policy and they are not interchangeable: verification confirms a
 *   statutory figure against evidence, an assessment states whether a floor applies at all, and an
 *   assignment puts one employee under one policy. Each has its own permission.
 * - `leave_type.update` is the permission for policy writes, which is deliberate: a policy without a
 *   type is meaningless, and both are catalogue configuration rather than day-to-day administration.
 */

function LeavePoliciesPage() {
  const types = useLeaveTypes()
  const employees = useLeaveEmployeeOptions()
  const { permitted } = usePermissions()

  const [typeFilter, setTypeFilter] = useState('')
  const [dialog, setDialog] = useState(null)

  const policies = useResource(`leave:policies:${typeFilter}`, ({ signal }) =>
    fetchLeavePolicies({ leaveTypeId: typeFilter === '' ? undefined : typeFilter, signal }),
  )

  const typesById = useMemo(() => new Map(types.rows.map((type) => [type.id, type])), [types.rows])

  const rows = useMemo(() => {
    if (policies.status !== 'ready') return []
    return policies.data.map((policy) => describePolicyRow(policy, typesById))
  }, [policies.status, policies.data, typesById])

  const canConfigure = permitted(PERMISSIONS.LEAVE.TYPE_UPDATE)
  const canAssign = permitted(PERMISSIONS.LEAVE.UPDATE)

  const columns = [
    {
      key: 'code',
      header: 'Policy',
      render: (row) => (
        <span className="org-cell">
          <span>{row.name}</span>
          <span className="org-cell__meta">
            {row.code} · v{row.version}
          </span>
        </span>
      ),
    },
    { key: 'leaveType', header: 'Leave type', width: '150px', render: (row) => row.leaveTypeName },
    {
      key: 'entitlement',
      header: 'Grant',
      width: '190px',
      render: (row) => (
        <span className="org-cell">
          <span>{row.entitlement}</span>
          <span className="org-cell__meta">
            {accrualFrequencyLabel(row.accrualFrequency) ?? '—'} · {row.accrualAmount}
          </span>
        </span>
      ),
    },
    { key: 'unit', header: 'Counted in', width: '140px', render: (row) => unitLabel(row.entitlementUnit) ?? '—' },
    {
      key: 'statutory',
      header: 'Statutory',
      width: '190px',
      render: (row) => (
        <span className="org-cell">
          <span>
            <VerificationBadge status={row.statutoryStatus} />
          </span>
          <span className="org-cell__meta">{row.statutoryMinimum}</span>
        </span>
      ),
    },
    {
      key: 'effective',
      header: 'In force',
      width: '190px',
      render: (row) => (
        <span className="org-cell">
          <span className="u-nowrap">{row.effective}</span>
          <span className="org-cell__meta">{row.active ? 'Active' : 'Closed'}</span>
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      width: '190px',
      render: (row) =>
        canConfigure || canAssign ? (
          <RowActions
            actions={[
              {
                key: 'verify',
                label: 'Verify',
                hidden: !canConfigure,
                onSelect: () => setDialog({ kind: 'verify', policy: row }),
              },
              {
                key: 'assess',
                label: 'Assess',
                hidden: !canConfigure,
                onSelect: () => setDialog({ kind: 'assess', policy: row }),
              },
              {
                key: 'assign',
                label: 'Assign',
                hidden: !canAssign,
                onSelect: () => setDialog({ kind: 'assign', policy: row }),
              },
            ]}
          />
        ) : null,
    },
  ]

  return (
    <div className="org-page">
      <Card
        description="The entitlement behind each leave type, one row per version. A policy that is closed still explains the months it was in force."
        actions={
          <Can permission={PERMISSIONS.LEAVE.TYPE_UPDATE}>
            <Button size="sm" onClick={() => setDialog({ kind: 'create' })}>
              Add a policy
            </Button>
          </Can>
        }
      >
        <div className="leave-policies__controls">
          <Select
            label="Leave type"
            options={types.rows.map((type) => ({ value: type.id, label: `${type.name} (${type.code})` }))}
            placeholder="Every leave type"
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value)}
            disabled={types.status !== 'ready'}
          />
        </div>

        <InlineNotice tone="info" title="Verification and assessment are not the same thing">
          <p>
            An <strong>assessment</strong> says whether a statutory floor applies at all. <strong>Verification</strong>{' '}
            confirms the figure against evidence and needs a reference. A policy cannot be created as
            verified, because nobody has looked at the evidence yet.
          </p>
        </InlineNotice>

        <ResourceView
          resource={policies}
          permission={PERMISSIONS.LEAVE.READ}
          area="leave policies"
          loading={<SkeletonTable rows={5} columns={5} />}
          empty={
            <EmptyState
              title="No policy is configured"
              description="A leave type without a policy grants nothing. Add a policy to say how much the type gives and how it accrues."
            />
          }
        >
          {() =>
            rows.length === 0 ? (
              <EmptyState
                title="No policy for this leave type"
                description="Clear the filter, or add a policy for the type you selected."
              />
            ) : (
              <DataTable caption="Leave policies" columns={columns} rows={rows} rowKey={(row) => row.id} dense />
            )
          }
        </ResourceView>
      </Card>

      <p className="org-page__hint">
        {rows.length === 0
          ? 'Reading policies needs leave.read.'
          : `${rows.length} ${rows.length === 1 ? 'version' : 'versions'} shown.`}{' '}
        Writing a policy needs <code>leave_type.update</code>; assigning one to an employee needs{' '}
        <code>leave.update</code>.
      </p>

      {dialog === null ? null : <PolicyDialogFor dialog={dialog} types={types.rows} employees={employees.rows} onClose={() => setDialog(null)} />}
    </div>
  )
}

/**
 * The dialog the action asked for. The create form takes `[]` defaults, the others take the row, which
 * carries what the dialog needs to name the policy it is about.
 */
function PolicyDialogFor({ dialog, types, employees, onClose }) {
  if (dialog.kind === 'create') return <PolicyDialog leaveTypes={types} onClose={onClose} />
  if (dialog.kind === 'verify') return <VerifyPolicyDialog policy={dialog.policy} onClose={onClose} />
  if (dialog.kind === 'assess') return <AssessmentDialog policy={dialog.policy} onClose={onClose} />
  return <OverrideDialog employees={employees} policies={[dialog.policy]} onClose={onClose} />
}

export default LeavePoliciesPage
