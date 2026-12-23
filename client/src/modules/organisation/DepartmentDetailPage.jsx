import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  deleteDepartment,
  fetchDepartment,
  fetchDepartmentChildren,
  fetchDepartmentParent,
  fetchPositions,
  updateDepartment,
} from '../../api/organisation.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import { useMutation } from '../../hooks/useMutation.js'
import { useResource } from '../../hooks/useResource.js'
import { useToast } from '../../hooks/useToast.js'
import ConfirmDialog from '../../components/records/ConfirmDialog.jsx'
import DepartmentForm from './components/DepartmentForm.jsx'
import FactGrid from '../../components/records/FactGrid.jsx'
import RelatedList from '../../components/records/RelatedList.jsx'
import {
  departmentPath,
  departmentsOfBranchPath,
  positionPath,
  positionsOfDepartmentPath,
} from './paths.js'
import { useStatusToggle } from './useStatusToggle.js'
import { describeDepartment, statusBadge } from './viewModel.js'

/**
 * One department: its own record, its parent, its children and the positions it owns.
 *
 * Contract
 * - `GET /departments/:id`, plus `/parent` and `/children`. The parent call answers `data: null` at
 *   the top of the tree, which is a fact about the record rather than a failure, so the row says
 *   "Top-level department" instead of disappearing.
 * - the depth limit is the server's: this page reports what it finds and never claims to know how
 *   deep a new child would land.
 * - adding a child preselects this department as the parent, because that is the only reason to press
 *   "Add child" here rather than on the list.
 */
function DepartmentDetailPage() {
  const { departmentId } = useParams()

  const department = useResource(`departments:detail:${departmentId}`, ({ signal }) =>
    fetchDepartment(departmentId, { signal }),
  )
  const parent = useResource(`departments:detail:${departmentId}:parent`, ({ signal }) =>
    fetchDepartmentParent(departmentId, { signal }),
  )
  const children = useResource(`departments:list?parentDepartmentId=${departmentId}`, ({ signal }) =>
    fetchDepartmentChildren(departmentId, { pageSize: 20, signal }),
  )
  const positions = useResource(`positions:list?departmentId=${departmentId}`, ({ signal }) =>
    fetchPositions({ filters: { departmentId }, pageSize: 10, signal }),
  )

  const [editing, setEditing] = useState(null)
  const [addingChild, setAddingChild] = useState(false)
  const [deleting, setDeleting] = useState(null)
  const { toast } = useToast()

  const toggle = useStatusToggle({
    noun: 'department',
    invalidates: ['departments'],
    update: updateDepartment,
  })

  const remove = useMutation((record) => deleteDepartment(record.id), {
    invalidates: ['departments'],
    onSuccess: () => {
      toast({ tone: 'success', message: 'The department was deleted.' })
      setDeleting(null)
    },
  })

  const childColumns = [
    {
      key: 'code',
      header: 'Code',
      width: '110px',
      render: (row) => <span className="u-mono u-nowrap">{row.code}</span>,
    },
    {
      key: 'name',
      header: 'Department',
      render: (row) => (
        <Link className="u-link" to={departmentPath(row)}>
          {row.name}
        </Link>
      ),
    },
    {
      key: 'isActive',
      header: 'Status',
      width: '120px',
      render: (row) => {
        const badge = statusBadge(row.isActive)
        return (
          <Badge tone={badge.tone} dot>
            {badge.label}
          </Badge>
        )
      },
    },
  ]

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
      key: 'headcount',
      header: 'Headcount',
      align: 'right',
      width: '110px',
      render: (row) => (typeof row.headcount === 'number' ? String(row.headcount) : '—'),
    },
  ]

  return (
    <div className="org-page">
      <ResourceView
        resource={department}
        permission={PERMISSIONS.DEPARTMENT.READ}
        area="this department"
        loading={<Skeleton variant="block" height={200} />}
        empty={
          <p className="org-page__hint">
            This department does not exist, or it is outside the part of the organisation your account can
            reach.
          </p>
        }
      >
        {(record) => {
          const status = statusBadge(record.isActive)
          const parentRecord = parent.status === 'ready' ? parent.data : null

          return (
            <>
              <Card
                title={`${record.name} (${record.code})`}
                description="One department, its place in the tree and the headcount it owns."
                actions={
                  <>
                    <Badge tone={status.tone} dot>
                      {status.label}
                    </Badge>
                    <Can permission={PERMISSIONS.DEPARTMENT.CREATE}>
                      <Button size="sm" variant="secondary" onClick={() => setAddingChild(true)}>
                        Add child
                      </Button>
                    </Can>
                    <Can permission={PERMISSIONS.DEPARTMENT.UPDATE}>
                      <Button size="sm" variant="secondary" onClick={() => setEditing(record)}>
                        Edit
                      </Button>
                    </Can>
                    <Can permission={PERMISSIONS.DEPARTMENT.UPDATE}>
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
                    ...describeDepartment(record),
                    {
                      label: 'Parent department',
                      value: parentRecord === null ? 'Top-level department' : parentRecord.name,
                      to: parentRecord === null ? null : departmentPath(parentRecord),
                    },
                    {
                      label: 'Branch',
                      value: 'Departments of this branch',
                      to: departmentsOfBranchPath(record.branchId),
                    },
                  ]}
                />

                {toggle.failure === null ? null : (
                  <InlineNotice tone="danger" title={toggle.failure.title} className="org-page__note">
                    <p>{toggle.failure.message}</p>
                  </InlineNotice>
                )}

                <Can permission={PERMISSIONS.DEPARTMENT.DELETE}>
                  <div className="org-page__danger">
                    <Button variant="danger" size="sm" onClick={() => setDeleting(record)} disabled={remove.pending}>
                      Delete department
                    </Button>
                    <p className="org-page__hint">
                      Deleting removes the record. The server refuses while positions or child departments
                      still point at it; deactivating is reversible and keeps the history.
                    </p>
                  </div>
                </Can>
              </Card>

              <RelatedList
                title="Child departments"
                description="One level down. Open a child to walk further, because the API answers one level at a time."
                resource={children}
                columns={childColumns}
                permission={PERMISSIONS.DEPARTMENT.READ}
                area="the child departments"
                moreTo={`${departmentsOfBranchPath(record.branchId)}`}
                moreLabel="All departments of this branch"
                empty={{
                  icon: 'workforce',
                  title: 'No child departments',
                  description: 'This department is a leaf: nothing reports into it yet.',
                }}
                caption="Child departments"
              />

              <RelatedList
                title="Positions"
                description="Every position this department owns, with the headcount each carries."
                resource={positions}
                columns={positionColumns}
                permission={PERMISSIONS.POSITION.READ}
                area="the positions of this department"
                moreTo={positionsOfDepartmentPath(record.id)}
                moreLabel="All positions of this department"
                empty={{
                  icon: 'assets',
                  title: 'No positions yet',
                  description: 'A position is a headcount slot: one designation inside this department.',
                }}
                caption="Positions of this department"
              />
            </>
          )
        }}
      </ResourceView>

      {editing !== null ? (
        <DepartmentForm record={editing} branchId={editing.branchId} onClose={() => setEditing(null)} />
      ) : null}

      {addingChild ? (
        <DepartmentForm
          record={null}
          branchId={department.status === 'ready' ? department.data.branchId : null}
          parentId={departmentId}
          onClose={() => setAddingChild(false)}
        />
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

      <ConfirmDialog
        open={deleting !== null}
        title="Delete department"
        body={`Department “${deleting?.name ?? ''}” will be removed. This cannot be undone.`}
        confirmLabel="Delete department"
        tone="danger"
        busy={remove.pending}
        onConfirm={() => {
          if (deleting !== null) remove.run(deleting)
        }}
        onClose={() => setDeleting(null)}
      />
    </div>
  )
}

export default DepartmentDetailPage
