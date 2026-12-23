import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { seedLeaveConfiguration } from '../../api/leaveAdmin.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import DataTable from '../../components/data/DataTable.jsx'
import RowActions from '../../components/data/RowActions.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import ConfirmDialog from '../../components/records/ConfirmDialog.jsx'
import { SkeletonTable } from '../../components/ui/Skeleton.jsx'
import useMutation from '../../hooks/useMutation.js'
import { describeLeaveTypeRow } from './viewModel.js'
import { LEAVE_ROUTES } from './paths.js'
import LeaveTypeDialog from './components/LeaveTypeDialog.jsx'
import { useLeaveTypes } from './useLeave.js'

/**
 * The leave type catalogue: what an application can be for.
 *
 * Contract
 * - `GET /leave/types` is a small, unpaged catalogue read with `useResource`; `?activeOnly=true` is
 *   the only filter the endpoint offers, and the screen exposes exactly that one.
 * - a type is edited, never deleted. Withdrawing one is `isActive: false`, and the applications that
 *   already name it keep naming it, which is why a closed type stays on the screen rather than
 *   disappearing from the two places that reference it.
 * - `leave_type.update` is the write permission. Reading is `leave.read`, the same permission the
 *   rest of leave administration uses.
 * - seeding writes the baseline catalogue the API ships with. The call is idempotent, so the dialog
 *   says what it will do rather than warning about damage, and it is offered here because this is
 *   the screen where a missing catalogue is the visible problem.
 */

const GENDER_LABELS = Object.freeze({
  FEMALE: 'Women only',
  MALE: 'Men only',
  OTHER: 'Other',
  UNDISCLOSED: 'Undisclosed only',
})

function LeaveTypesPage() {
  const [activeOnly, setActiveOnly] = useState(false)
  const [dialog, setDialog] = useState(null)
  const [seeding, setSeeding] = useState(false)

  const types = useLeaveTypes({ activeOnly })
  const seed = useMutation(seedLeaveConfiguration, { invalidates: ['leave'], onSuccess: () => setSeeding(false) })

  const rows = useMemo(() => types.rows.map(describeLeaveTypeRow), [types.rows])

  const columns = [
    {
      key: 'name',
      header: 'Leave type',
      render: (row) => (
        <span className="org-cell">
          <span>{row.name}</span>
          <span className="org-cell__meta u-mono">{row.code}</span>
        </span>
      ),
    },
    { key: 'paid', header: 'Paid', width: '110px', render: (row) => row.paid },
    { key: 'approval', header: 'Approval', width: '150px', render: (row) => row.approval },
    { key: 'document', header: 'Evidence', width: '160px', render: (row) => row.document },
    { key: 'halfDay', header: 'Portions', width: '170px', render: (row) => row.halfDay },
    {
      key: 'genderRestriction',
      header: 'Applies to',
      width: '150px',
      render: (row) => GENDER_LABELS[row.genderRestriction] ?? 'Everybody',
    },
    {
      key: 'maxConsecutiveDays',
      header: 'Longest request',
      width: '150px',
      render: (row) => (row.maxConsecutiveDays === null ? <span className="u-subtle">No limit</span> : `${row.maxConsecutiveDays} days`),
    },
    {
      key: 'active',
      header: 'Offered',
      width: '120px',
      render: (row) => (
        <Badge tone={row.active ? 'success' : 'neutral'} dot>
          {row.active ? 'Active' : 'Closed'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      width: '110px',
      render: (row) => (
        <Can permission={PERMISSIONS.LEAVE.TYPE_UPDATE}>
          <RowActions actions={[{ key: 'edit', label: 'Edit', onSelect: () => setDialog(row) }]} />
        </Can>
      ),
    },
  ]

  return (
    <div className="org-page">
      <Card
        description="What a leave application can be for. A type says whether it is paid, whether it needs approval or a document, and who it applies to."
        actions={
          <div className="org-page__actions">
            <Button
              size="sm"
              variant={activeOnly ? 'secondary' : 'quiet'}
              onClick={() => setActiveOnly((current) => !current)}
              aria-pressed={activeOnly}
            >
              {activeOnly ? 'Showing active only' : 'Show active only'}
            </Button>
            <Can permission={PERMISSIONS.LEAVE.TYPE_UPDATE}>
              <Button size="sm" variant="secondary" onClick={() => setSeeding(true)}>
                Seed baseline configuration
              </Button>
            </Can>
            <Can permission={PERMISSIONS.LEAVE.TYPE_UPDATE}>
              <Button size="sm" onClick={() => setDialog('create')}>
                Add a leave type
              </Button>
            </Can>
          </div>
        }
      >
        <InlineNotice tone="info" title="A type is a name; the entitlement is a policy">
          <p>
            Nothing here decides how many days an employee gets. That is the policy attached to the type,
            and it is on the <Link className="u-link" to={LEAVE_ROUTES.POLICIES}>policies</Link> screen.
          </p>
        </InlineNotice>

        <ResourceView
          resource={types}
          permission={PERMISSIONS.LEAVE.READ}
          area="the leave type catalogue"
          loading={<SkeletonTable rows={5} columns={5} />}
          empty={
            <EmptyState
              title="No leave type is configured"
              description="A leave type is the first thing every application needs. Add annual, sick and casual to begin."
            />
          }
        >
          {() =>
            rows.length === 0 ? (
              <EmptyState
                title="No active leave type"
                description="Every type is closed. Switch the filter off to see them, or add a type that employees can request."
              />
            ) : (
              <DataTable caption="Leave types" columns={columns} rows={rows} rowKey={(row) => row.id} dense />
            )
          }
        </ResourceView>
      </Card>

      <p className="org-page__hint">
        Reading needs <code>leave.read</code>; writing needs <code>leave_type.update</code>. A type is
        closed rather than deleted, so the applications that named it keep their history.
      </p>

      <ConfirmDialog
        open={seeding}
        title="Seed the baseline configuration?"
        body="This writes the leave types and policies the product ships with, and leaves anything you have already changed alone. Running it twice writes nothing the second time."
        confirmLabel="Seed the baseline"
        tone="primary"
        busy={seed.pending}
        onConfirm={() => seed.run()}
        onClose={() => setSeeding(false)}
      >
        {seed.failure === null || seed.failure === undefined ? null : (
          <InlineNotice tone="danger" title={seed.failure.title ?? 'The seed was refused'}>
            <p>{seed.failure.message ?? 'The server refused the request.'}</p>
          </InlineNotice>
        )}
      </ConfirmDialog>

      {dialog === null ? null : (
        <LeaveTypeDialog record={dialog === 'create' ? null : dialog} onClose={() => setDialog(null)} />
      )}
    </div>
  )
}

export default LeaveTypesPage
