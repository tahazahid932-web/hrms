import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  deleteLocation,
  fetchLocation,
  fetchLocationChildren,
  fetchLocationParent,
  updateLocation,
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
import FactGrid from '../../components/records/FactGrid.jsx'
import LocationForm from './components/LocationForm.jsx'
import RelatedList from '../../components/records/RelatedList.jsx'
import { locationPath, locationsOfBranchPath } from './paths.js'
import { useStatusToggle } from './useStatusToggle.js'
import { describeLocation, labelFor, LOCATION_TYPE_LABELS, statusBadge } from './viewModel.js'

/**
 * One location, its parent and its children.
 *
 * Contract
 * - `GET /locations/:id`, plus `/parent` and `/children`. The API defines no depth limit for a
 *   location hierarchy; this page shows one level at a time because that is what the endpoints answer.
 * - a location may belong to no branch (`branchId: null`). Saying "No branch" is the truth; a missing
 *   row would read as a bug.
 * - deleting is offered next to deactivating, and the dialog explains the difference: the server
 *   refuses a delete while anything still points at the record, which is why the reversible option is
 *   the default advice.
 */
function LocationDetailPage() {
  const { locationId } = useParams()

  const location = useResource(`locations:detail:${locationId}`, ({ signal }) =>
    fetchLocation(locationId, { signal }),
  )
  const parent = useResource(`locations:detail:${locationId}:parent`, ({ signal }) =>
    fetchLocationParent(locationId, { signal }),
  )
  const children = useResource(`locations:list?parentLocationId=${locationId}`, ({ signal }) =>
    fetchLocationChildren(locationId, { pageSize: 20, signal }),
  )

  const [editing, setEditing] = useState(null)
  const [addingChild, setAddingChild] = useState(false)
  const [deleting, setDeleting] = useState(null)
  const { toast } = useToast()

  const toggle = useStatusToggle({ noun: 'location', invalidates: ['locations'], update: updateLocation })

  const remove = useMutation((record) => deleteLocation(record.id), {
    invalidates: ['locations'],
    onSuccess: () => {
      toast({ tone: 'success', message: 'The location was deleted.' })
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
    {
      key: 'capacity',
      header: 'Capacity',
      align: 'right',
      width: '110px',
      render: (row) => (typeof row.capacity === 'number' ? String(row.capacity) : '—'),
    },
  ]

  return (
    <div className="org-page">
      <ResourceView
        resource={location}
        permission={PERMISSIONS.LOCATION.READ}
        area="this location"
        loading={<Skeleton variant="block" height={200} />}
        empty={
          <p className="org-page__hint">
            This location does not exist, or it is outside the part of the organisation your account can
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
                description="One place in the physical hierarchy, with its address and its capacity."
                actions={
                  <>
                    <Badge tone={status.tone} dot>
                      {status.label}
                    </Badge>
                    <Can permission={PERMISSIONS.LOCATION.CREATE}>
                      <Button size="sm" variant="secondary" onClick={() => setAddingChild(true)}>
                        Add child
                      </Button>
                    </Can>
                    <Can permission={PERMISSIONS.LOCATION.UPDATE}>
                      <Button size="sm" variant="secondary" onClick={() => setEditing(record)}>
                        Edit
                      </Button>
                    </Can>
                    <Can permission={PERMISSIONS.LOCATION.UPDATE}>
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
                    ...describeLocation(record),
                    {
                      label: 'Parent location',
                      value: parentRecord === null ? 'Top-level location' : parentRecord.name,
                      to: parentRecord === null ? null : locationPath(parentRecord),
                    },
                    {
                      label: 'Branch',
                      value: record.branchId === null ? 'No branch' : 'Locations of this branch',
                      to: record.branchId === null ? null : locationsOfBranchPath(record.branchId),
                    },
                  ]}
                />

                {toggle.failure === null ? null : (
                  <InlineNotice tone="danger" title={toggle.failure.title} className="org-page__note">
                    <p>{toggle.failure.message}</p>
                  </InlineNotice>
                )}

                <Can permission={PERMISSIONS.LOCATION.DELETE}>
                  <div className="org-page__danger">
                    <Button variant="danger" size="sm" onClick={() => setDeleting(record)} disabled={remove.pending}>
                      Delete location
                    </Button>
                    <p className="org-page__hint">
                      Deleting removes the record. The server refuses while child locations or bookings still
                      point at it; deactivating is reversible.
                    </p>
                  </div>
                </Can>
              </Card>

              <RelatedList
                title="Child locations"
                description="One level down. Open a child to keep walking, because the API answers one level at a time."
                resource={children}
                columns={childColumns}
                permission={PERMISSIONS.LOCATION.READ}
                area="the child locations"
                moreTo={record.branchId === null ? null : locationsOfBranchPath(record.branchId)}
                moreLabel="All locations of this branch"
                empty={{
                  icon: 'facilities',
                  title: 'No child locations',
                  description: 'Nothing sits inside this location: rooms and desks would appear here.',
                }}
                caption="Child locations"
              />
            </>
          )
        }}
      </ResourceView>

      {editing !== null ? (
        <LocationForm record={editing} branchId={editing.branchId} onClose={() => setEditing(null)} />
      ) : null}

      {addingChild ? (
        <LocationForm
          record={null}
          branchId={location.status === 'ready' ? location.data.branchId : null}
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
        title="Delete location"
        body={`Location “${deleting?.name ?? ''}” will be removed. This cannot be undone.`}
        confirmLabel="Delete location"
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

export default LocationDetailPage
