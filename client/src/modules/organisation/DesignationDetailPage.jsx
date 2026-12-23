import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { fetchDesignation, fetchPositions, updateDesignation } from '../../api/organisation.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import { useResource } from '../../hooks/useResource.js'
import ConfirmDialog from '../../components/records/ConfirmDialog.jsx'
import DesignationForm from './components/DesignationForm.jsx'
import FactGrid from '../../components/records/FactGrid.jsx'
import RelatedList from '../../components/records/RelatedList.jsx'
import { positionPath, positionsOfDesignationPath } from './paths.js'
import { useStatusToggle } from './useStatusToggle.js'
import { approvalBadge, describeDesignation, statusBadge } from './viewModel.js'

/**
 * One designation, and the positions that carry it.
 *
 * Contract
 * - `GET /designations/:id`, plus `GET /positions?designationId=…` for the posts built from it. That
 *   second read needs `position.read`; an account without it sees the refusal in that card only.
 * - a designation has no delete route, so the only status change offered is deactivation, which is
 *   what the server supports.
 */
function DesignationDetailPage() {
  const { designationId } = useParams()

  const designation = useResource(`designations:detail:${designationId}`, ({ signal }) =>
    fetchDesignation(designationId, { signal }),
  )
  const positions = useResource(`positions:list?designationId=${designationId}`, ({ signal }) =>
    fetchPositions({ filters: { designationId }, pageSize: 10, signal }),
  )

  const [editing, setEditing] = useState(null)
  const toggle = useStatusToggle({
    noun: 'designation',
    invalidates: ['designations'],
    update: updateDesignation,
    nameOf: (record) => record?.title ?? record?.code ?? '',
  })

  const positionColumns = [
    {
      key: 'code',
      header: 'Code',
      width: '110px',
      render: (row) => <span className="u-mono u-nowrap">{row.code}</span>,
    },
    {
      key: 'titleOverride',
      header: 'Position',
      render: (row) => (
        <Link className="u-link" to={positionPath(row)}>
          {row.titleOverride ?? row.code}
        </Link>
      ),
    },
    {
      key: 'isApproved',
      header: 'Approval',
      width: '170px',
      render: (row) => {
        const badge = approvalBadge(row.isApproved)
        return <Badge tone={badge.tone}>{badge.label}</Badge>
      },
    },
  ]

  return (
    <div className="org-page">
      <ResourceView
        resource={designation}
        permission={PERMISSIONS.DESIGNATION.READ}
        area="this designation"
        loading={<Skeleton variant="block" height={200} />}
        empty={
          <p className="org-page__hint">
            This designation does not exist, or it is outside the part of the organisation your account can
            reach.
          </p>
        }
      >
        {(record) => {
          const status = statusBadge(record.isActive)

          return (
            <>
              <Card
                title={`${record.title} (${record.code})`}
                description="One job title in the catalogue: its grade, its family and who can hold it."
                actions={
                  <>
                    <Badge tone={status.tone} dot>
                      {status.label}
                    </Badge>
                    <Can permission={PERMISSIONS.DESIGNATION.UPDATE}>
                      <Button size="sm" variant="secondary" onClick={() => setEditing(record)}>
                        Edit
                      </Button>
                    </Can>
                    <Can permission={PERMISSIONS.DESIGNATION.UPDATE}>
                      <Button
                        size="sm"
                        variant={record.isActive === false ? 'primary' : 'danger'}
                        onClick={() => toggle.request(record)}
                        disabled={toggle.pending}
                      >
                        {record.isActive === false ? 'Activate' : 'Deactivate'}
                      </Button>
                    </Can>
                  </>
                }
              >
                <FactGrid rows={describeDesignation(record)} />

                {toggle.failure === null ? null : (
                  <InlineNotice tone="danger" title={toggle.failure.title} className="org-page__note">
                    <p>{toggle.failure.message}</p>
                  </InlineNotice>
                )}
              </Card>

              <RelatedList
                title="Positions with this designation"
                description="Every position that carries this title."
                resource={positions}
                columns={positionColumns}
                permission={PERMISSIONS.POSITION.READ}
                area="the positions with this designation"
                moreTo={positionsOfDesignationPath(record.id)}
                moreLabel="All positions with this designation"
                empty={{
                  icon: 'assets',
                  title: 'No position uses this designation yet',
                  description: 'A position turns a designation into a headcount slot inside a department.',
                }}
                caption="Positions with this designation"
              />
            </>
          )
        }}
      </ResourceView>

      {editing !== null ? <DesignationForm record={editing} onClose={() => setEditing(null)} /> : null}

      <ConfirmDialog
        open={toggle.confirm.open}
        title={toggle.confirm.prompt?.title ?? ''}
        body={toggle.confirm.prompt?.body ?? ''}
        confirmLabel={toggle.confirm.prompt?.confirmLabel ?? 'Confirm'}
        tone={toggle.confirm.prompt?.tone ?? 'danger'}
        busy={toggle.confirm.pending}
        onConfirm={toggle.confirm.onConfirm}
        onClose={toggle.confirm.onCancel}
      />
    </div>
  )
}

export default DesignationDetailPage
