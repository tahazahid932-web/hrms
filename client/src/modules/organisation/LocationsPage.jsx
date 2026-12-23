import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  deleteLocation,
  fetchBranches,
  fetchLocations,
  updateLocation,
} from '../../api/organisation.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Badge from '../../components/ui/Badge.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import RowActions from '../../components/data/RowActions.jsx'
import { useList } from '../../hooks/useList.js'
import { usePermissions } from '../../hooks/usePermissions.js'
import { useMutation } from '../../hooks/useMutation.js'
import { useToast } from '../../hooks/useToast.js'
import ConfirmDialog from '../../components/records/ConfirmDialog.jsx'
import ListScreen from '../../components/records/ListScreen.jsx'
import LocationForm from './components/LocationForm.jsx'
import { locationPath } from './paths.js'
import { optionsFrom, useReferenceOptions } from '../../hooks/useReferenceOptions.js'
import { useStatusToggle } from './useStatusToggle.js'
import {
  ACTIVE_FILTER_OPTIONS,
  LOCATION_TYPES,
  LOCATION_TYPE_LABELS,
  formatAddress,
  labelFor,
  selectOptions,
  statusBadge,
} from './viewModel.js'

/**
 * The physical hierarchy: sites, buildings, floors, rooms, zones, parking bays and desks.
 *
 * Contract
 * - `GET /locations`, filtered by type, branch, status and code or name. The list endpoint requires a
 *   `GLOBAL` grant on the server; an account with only a location scope is refused, and the refusal is
 *   reported as a refusal rather than as an empty table.
 * - `parentLocationId` is a filter the API offers and this toolbar does not: choosing a parent only
 *   makes sense on the detail screen of that parent, which is where "All children" links from.
 * - the address column shows the address lines the record actually has. A location with no address
 *   says so, because an empty cell reads as a broken row.
 */
function LocationsPage() {
  const { permitted } = usePermissions()
  const canUpdate = permitted(PERMISSIONS.LOCATION.UPDATE)
  const canDelete = permitted(PERMISSIONS.LOCATION.DELETE)

  const [editor, setEditor] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const { toast } = useToast()

  const branches = useReferenceOptions({
    key: 'branches:ref',
    load: ({ signal }) => fetchBranches({ pageSize: 100, signal }),
  })

  const list = useList({
    base: 'locations',
    filterKeys: ['q', 'branchId', 'locationType', 'isActive'],
    load: (query, { signal }) =>
      fetchLocations({ filters: query.filters, page: query.page, pageSize: query.pageSize, signal }),
  })

  const toggle = useStatusToggle({ noun: 'location', invalidates: ['locations'], update: updateLocation })

  const remove = useMutation((record) => deleteLocation(record.id), {
    invalidates: ['locations'],
    onSuccess: () => {
      toast({ tone: 'success', message: 'The location was deleted.' })
      setDeleting(null)
    },
  })

  const branchOptions = optionsFrom(branches.rows, (row) => `${row.code} — ${row.name}`)

  const filters = [
    { key: 'q', label: 'Search', placeholder: 'Search by code or name' },
    {
      key: 'branchId',
      label: 'Branch',
      type: 'select',
      options: branchOptions,
      placeholder: branches.status === 'ready' ? 'All branches' : 'Branch list unavailable',
      width: '210px',
    },
    {
      key: 'locationType',
      label: 'Type',
      type: 'select',
      options: selectOptions(LOCATION_TYPES, LOCATION_TYPE_LABELS),
      placeholder: 'All types',
      width: '170px',
    },
    { key: 'isActive', label: 'Status', type: 'select', options: ACTIVE_FILTER_OPTIONS, placeholder: 'All statuses', width: '150px' },
  ]

  const columns = [
    {
      key: 'code',
      header: 'Code',
      width: '150px',
      render: (row) => <span className="u-mono u-nowrap">{row.code}</span>,
    },
    {
      key: 'name',
      header: 'Location',
      render: (row) => (
        <span className="org-cell">
          <Link className="u-link" to={locationPath(row)}>
            {row.name}
          </Link>
          {row.parentLocationId === null ? null : (
            <span className="org-cell__meta">Inside a parent location</span>
          )}
        </span>
      ),
    },
    { key: 'locationType', header: 'Type', render: (row) => labelFor(LOCATION_TYPE_LABELS, row.locationType) },
    {
      key: 'address',
      header: 'Address',
      render: (row) => formatAddress(row) ?? <span className="u-subtle">No address recorded</span>,
    },
    {
      key: 'capacity',
      header: 'Capacity',
      align: 'right',
      width: '110px',
      render: (row) =>
        typeof row.capacity === 'number' ? String(row.capacity) : <span className="u-subtle">—</span>,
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
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      width: '260px',
      render: (row) => (
        <RowActions
          actions={[
            { key: 'edit', label: 'Edit', onSelect: () => setEditor({ record: row }), hidden: !canUpdate },
            {
              key: 'status',
              label: row.isActive === false ? 'Activate' : 'Deactivate',
              tone: 'secondary',
              onSelect: () => toggle.request(row),
              hidden: !canUpdate,
              disabled: toggle.pending,
            },
            {
              key: 'delete',
              label: 'Delete',
              tone: 'danger',
              onSelect: () => setDeleting(row),
              hidden: !canDelete,
              disabled: remove.pending,
            },
          ]}
        />
      ),
    },
  ]

  const failure = toggle.failure ?? remove.failure

  return (
    <div className="org-page">
      <ListScreen
        resource={list}
        description="Locations nest as well: a site holds buildings, a building holds floors, a floor holds rooms."
        area="locations"
        permission={PERMISSIONS.LOCATION.READ}
        caption="Locations, ordered by code"
        columns={columns}
        filterDefinitions={filters}
        values={list.filters}
        onFilterChange={(patch) => list.setFilters({ ...list.filters, ...patch })}
        onClearFilters={list.clearFilters}
        notice={
          failure === null ? null : (
            <InlineNotice tone="danger" title={failure.title} className="org-page__note">
              <p>{failure.message}</p>
            </InlineNotice>
          )
        }
        create={{
          label: 'Add location',
          icon: 'facilities',
          permission: PERMISSIONS.LOCATION.CREATE,
          onClick: () => setEditor({ record: null, branchId: list.filters.branchId ?? null }),
        }}
        empty={{
          icon: 'facilities',
          title: 'No locations yet',
          description: 'Locations describe where people sit and which rooms can be booked.',
          filteredTitle: 'No location matches these filters',
          filteredDescription: 'Widen the search, choose another branch or clear the filters.',
        }}
      />

      {editor !== null ? (
        <LocationForm record={editor.record} branchId={editor.branchId ?? null} onClose={() => setEditor(null)} />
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
      >
        <p className="org-page__hint">
          Bookings and locations inside this one keep their history. Deactivate when it should stop being
          used.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={deleting !== null}
        title="Delete location"
        body={`Location “${deleting?.name ?? ''}” will be removed. The server refuses the delete while anything still points at it, including child locations.`}
        confirmLabel="Delete location"
        tone="danger"
        busy={remove.pending}
        onConfirm={() => {
          if (deleting !== null) remove.run(deleting)
        }}
        onClose={() => setDeleting(null)}
      >
        <p className="org-page__hint">This cannot be undone. Deactivating is the reversible alternative.</p>
      </ConfirmDialog>
    </div>
  )
}

export default LocationsPage
