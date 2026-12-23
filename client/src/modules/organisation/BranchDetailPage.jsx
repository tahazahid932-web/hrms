import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  fetchBranch,
  fetchDepartments,
  fetchLocations,
  updateBranch,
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
import BranchForm from './components/BranchForm.jsx'
import ConfirmDialog from '../../components/records/ConfirmDialog.jsx'
import FactGrid from '../../components/records/FactGrid.jsx'
import RelatedList from '../../components/records/RelatedList.jsx'
import {
  ORGANISATION_ROUTES,
  departmentPath,
  departmentsOfBranchPath,
  locationPath,
  locationsOfBranchPath,
} from './paths.js'
import { useStatusToggle } from './useStatusToggle.js'
import {
  DEPARTMENT_TYPE_LABELS,
  LOCATION_TYPE_LABELS,
  describeBranch,
  labelFor,
  statusBadge,
} from './viewModel.js'

/**
 * One branch, with the two lists that hang off it.
 *
 * Contract
 * - `GET /branches/:id`. A `404` is reported as "not found", which is what the server means: the
 *   record does not exist, or it is outside the caller's scope, and the API deliberately does not say
 *   which.
 * - the departments and locations below are read with the branch filter already applied, so each card
 *   is a real request with its own permission: an account that can read branches but not departments
 *   sees the refusal in that card only, and the page still works.
 * - every write is gated on `branch.update`. The address row links to the registered location, which
 *   is the only way a location identifier is ever shown to a reader.
 */
function BranchDetailPage() {
  const { branchId } = useParams()

  const branch = useResource(`branches:detail:${branchId}`, ({ signal }) => fetchBranch(branchId, { signal }))
  const departments = useResource(`departments:list?branchId=${branchId}`, ({ signal }) =>
    fetchDepartments({ filters: { branchId }, pageSize: 10, signal }),
  )
  const locations = useResource(`locations:list?branchId=${branchId}`, ({ signal }) =>
    fetchLocations({ filters: { branchId }, pageSize: 10, signal }),
  )

  const [editing, setEditing] = useState(null)
  const toggle = useStatusToggle({ noun: 'branch', invalidates: ['branches'], update: updateBranch })

  const departmentColumns = [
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
      key: 'departmentType',
      header: 'Type',
      render: (row) => labelFor(DEPARTMENT_TYPE_LABELS, row.departmentType),
    },
  ]

  const locationColumns = [
    {
      key: 'code',
      header: 'Code',
      width: '110px',
      render: (row) => <span className="u-mono u-nowrap">{row.code}</span>,
    },
    {
      key: 'name',
      header: 'Location',
      render: (row) => (
        <Link className="u-link" to={locationPath(row)}>
          {row.name}
        </Link>
      ),
    },
    {
      key: 'locationType',
      header: 'Type',
      render: (row) => labelFor(LOCATION_TYPE_LABELS, row.locationType),
    },
  ]

  return (
    <div className="org-page">
      <ResourceView
        resource={branch}
        permission={PERMISSIONS.BRANCH.READ}
        area="this branch"
        loading={<Skeleton variant="block" height={200} />}
        empty={
          <p className="org-page__hint">
            This branch does not exist, or it is outside the part of the organisation your account can reach.
          </p>
        }
      >
        {(record) => {
          const status = statusBadge(record.isActive)

          return (
            <>
              <Card
                title={`${record.name} (${record.code})`}
                description="One branch: its type, timezone, cost centre and registered address."
                actions={
                  <>
                    <Badge tone={status.tone} dot>
                      {status.label}
                    </Badge>
                    <Can permission={PERMISSIONS.BRANCH.UPDATE}>
                      <Button size="sm" variant="secondary" onClick={() => setEditing(record)}>
                        Edit
                      </Button>
                    </Can>
                    <Can permission={PERMISSIONS.BRANCH.UPDATE}>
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
                    ...describeBranch(record),
                    ...(record.addressLocationId === null
                      ? []
                      : [
                          {
                            label: 'Registered address',
                            value: 'Open the location',
                            to: `${ORGANISATION_ROUTES.LOCATIONS}/${encodeURIComponent(record.addressLocationId)}`,
                          },
                        ]),
                    {
                      label: 'Organisation',
                      value: 'Organisation profile',
                      to: ORGANISATION_ROUTES.PROFILE,
                    },
                  ]}
                />

                {toggle.failure !== null ? (
                  <InlineNotice tone="danger" title={toggle.failure.title} className="org-page__note">
                    <p>{toggle.failure.message}</p>
                  </InlineNotice>
                ) : null}
              </Card>

              <RelatedList
                title="Departments"
                description="Every department that reports into this branch, in the order the server sorts them."
                resource={departments}
                columns={departmentColumns}
                permission={PERMISSIONS.DEPARTMENT.READ}
                area="the departments of this branch"
                moreTo={departmentsOfBranchPath(record.id)}
                moreLabel="All departments of this branch"
                empty={{
                  icon: 'workforce',
                  title: 'No departments in this branch yet',
                  description: 'A department is where positions and headcount live.',
                }}
                caption="Departments of this branch"
              />

              <RelatedList
                title="Locations"
                description="Every location inside this branch, in the order the server sorts them."
                resource={locations}
                columns={locationColumns}
                permission={PERMISSIONS.LOCATION.READ}
                area="the locations of this branch"
                moreTo={locationsOfBranchPath(record.id)}
                moreLabel="All locations of this branch"
                empty={{
                  icon: 'facilities',
                  title: 'No locations in this branch yet',
                  description: 'Locations describe the rooms, floors and desks inside a branch.',
                }}
                caption="Locations of this branch"
              />
            </>
          )
        }}
      </ResourceView>

      {editing !== null ? (
        <BranchForm record={editing} organisationId={editing.organizationId} onClose={() => setEditing(null)} />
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

export default BranchDetailPage
