import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  fetchDepartment,
  fetchDesignation,
  fetchPosition,
  fetchPositionReports,
  fetchPositionReportsTo,
  updatePosition,
} from '../../api/organisation.js'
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
import FactGrid from '../../components/records/FactGrid.jsx'
import PositionForm from './components/PositionForm.jsx'
import RelatedList from '../../components/records/RelatedList.jsx'
import { departmentPath, designationPath, positionPath, positionsOfDepartmentPath } from './paths.js'
import { useStatusToggle } from './useStatusToggle.js'
import { approvalBadge, describePosition, statusBadge } from './viewModel.js'

/**
 * One position: the slot itself, the department and designation it belongs to, who reports in, and the
 * post it reports to.
 *
 * Contract
 * - five reads, each with its own permission: the position, its department, its designation, the
 *   posts reporting in, and the post it reports to. A missing `department.read` empties that one row
 *   with an explanation instead of taking the page down.
 * - `/reports-to` answers `data: null` for a top post, which is a fact, not an error: the row says
 *   "Top post".
 * - approval is reported, never offered. There is no approval workflow in this build, and a button
 *   that set the flag would be a bypass the server refuses anyway.
 */
function PositionDetailPage() {
  const { positionId } = useParams()

  const position = useResource(`positions:detail:${positionId}`, ({ signal }) =>
    fetchPosition(positionId, { signal }),
  )
  const reportsTo = useResource(`positions:detail:${positionId}:reports-to`, ({ signal }) =>
    fetchPositionReportsTo(positionId, { signal }),
  )
  const reports = useResource(`positions:list?reportsToPositionId=${positionId}`, ({ signal }) =>
    fetchPositionReports(positionId, { pageSize: 20, signal }),
  )

  const departmentId = position.status === 'ready' ? position.data?.departmentId : null
  const designationId = position.status === 'ready' ? position.data?.designationId : null

  const department = useResource(`departments:detail:${departmentId ?? 'none'}`, ({ signal }) =>
    departmentId === null ? Promise.resolve(null) : fetchDepartment(departmentId, { signal }),
  )
  const designation = useResource(`designations:detail:${designationId ?? 'none'}`, ({ signal }) =>
    designationId === null ? Promise.resolve(null) : fetchDesignation(designationId, { signal }),
  )

  const [editing, setEditing] = useState(null)
  const toggle = useStatusToggle({
    noun: 'position',
    invalidates: ['positions'],
    update: updatePosition,
    nameOf: (record) => record?.titleOverride ?? record?.code ?? '',
  })

  const reportsColumns = [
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
      key: 'headcount',
      header: 'Headcount',
      align: 'right',
      width: '110px',
      render: (row) => (typeof row.headcount === 'number' ? String(row.headcount) : '—'),
    },
  ]

  const nameOf = (resource, fallback) => {
    if (resource.status === 'ready' && resource.data !== null) return resource.data.name ?? resource.data.title
    if (resource.status === 'forbidden') return 'Not visible to your account'
    return fallback
  }

  return (
    <div className="org-page">
      <ResourceView
        resource={position}
        permission={PERMISSIONS.POSITION.READ}
        area="this position"
        loading={<Skeleton variant="block" height={200} />}
        empty={
          <p className="org-page__hint">
            This position does not exist, or it is outside the part of the organisation your account can reach.
          </p>
        }
      >
        {(record) => {
          const status = statusBadge(record.isActive)
          const approval = approvalBadge(record.isApproved)
          const manager = reportsTo.status === 'ready' ? reportsTo.data : null
          // The code is the only name a position always has; the override, then the designation,
          // is what a person calls it. The code is appended once, and never twice.
          const headline =
            record.titleOverride ?? (designation.status === 'ready' ? designation.data?.title : null) ?? record.code
          const heading = headline === record.code ? record.code : `${headline} (${record.code})`

          return (
            <>
              <Card
                title={heading}
                description="One headcount slot, with its place in the department and in the reporting line."
                actions={
                  <>
                    <Badge tone={status.tone} dot>
                      {status.label}
                    </Badge>
                    <Badge tone={approval.tone}>{approval.label}</Badge>
                    <Can permission={PERMISSIONS.POSITION.UPDATE}>
                      <Button size="sm" variant="secondary" onClick={() => setEditing(record)}>
                        Edit
                      </Button>
                    </Can>
                    <Can permission={PERMISSIONS.POSITION.UPDATE}>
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
                <FactGrid
                  rows={[
                    ...describePosition(record),
                    {
                      label: 'Department',
                      value: nameOf(department, 'Open the department'),
                      to: departmentPath({ id: record.departmentId }),
                    },
                    {
                      label: 'Designation',
                      value: nameOf(designation, 'Open the designation'),
                      to: designationPath({ id: record.designationId }),
                    },
                    {
                      label: 'Reports to',
                      value: manager === null ? 'Top post' : (manager.titleOverride ?? manager.code),
                      to: manager === null ? null : positionPath(manager),
                    },
                  ]}
                />

                {record.isApproved === true ? null : (
                  <InlineNotice tone="warning" title="Waiting for approval" className="org-page__note">
                    <p>
                      Approval is set by the position approval workflow, which this build does not have. The flag
                      is read-only here on purpose: an interface that could set it would be a way around a
                      control the server refuses.
                    </p>
                  </InlineNotice>
                )}

                {toggle.failure === null ? null : (
                  <InlineNotice tone="danger" title={toggle.failure.title} className="org-page__note">
                    <p>{toggle.failure.message}</p>
                  </InlineNotice>
                )}
              </Card>

              <RelatedList
                title="Positions reporting in"
                description="The posts one level below this one. Open one to keep walking the line."
                resource={reports}
                columns={reportsColumns}
                permission={PERMISSIONS.POSITION.READ}
                area="the positions reporting into this one"
                moreTo={positionsOfDepartmentPath(record.departmentId)}
                moreLabel="All positions in this department"
                empty={{
                  icon: 'assets',
                  title: 'Nobody reports into this position',
                  description: 'A reporting line is built by giving a position a manager on its own screen.',
                }}
                caption="Positions reporting in"
              />
            </>
          )
        }}
      </ResourceView>

      {editing !== null ? (
        <PositionForm record={editing} departmentId={editing.departmentId} onClose={() => setEditing(null)} />
      ) : null}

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

export default PositionDetailPage
