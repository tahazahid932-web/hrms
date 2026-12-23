import { useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchBranches, fetchOrganisation, updateBranch } from '../../api/organisation.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Badge from '../../components/ui/Badge.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import RowActions from '../../components/data/RowActions.jsx'
import { useList } from '../../hooks/useList.js'
import { usePermissions } from '../../hooks/usePermissions.js'
import { useResource } from '../../hooks/useResource.js'
import BranchForm from './components/BranchForm.jsx'
import ConfirmDialog from '../../components/records/ConfirmDialog.jsx'
import ListScreen from '../../components/records/ListScreen.jsx'
import { branchPath } from './paths.js'
import { useStatusToggle } from './useStatusToggle.js'
import {
  ACTIVE_FILTER_OPTIONS,
  BRANCH_TYPES,
  BRANCH_TYPE_LABELS,
  labelFor,
  selectOptions,
  statusBadge,
} from './viewModel.js'

const FILTERS = [
  { key: 'q', label: 'Search', placeholder: 'Search by code or name' },
  {
    key: 'branchType',
    label: 'Type',
    type: 'select',
    options: selectOptions(BRANCH_TYPES, BRANCH_TYPE_LABELS),
    placeholder: 'All types',
    width: '190px',
  },
  { key: 'isActive', label: 'Status', type: 'select', options: ACTIVE_FILTER_OPTIONS, placeholder: 'All statuses', width: '150px' },
]

/**
 * The branches of the organisation.
 *
 * Contract
 * - `GET /branches` answers one page, filtered by code or name, type and status. The endpoint cannot
 *   sort, so the table offers no sortable header: the server fixes the order by code.
 * - the filters, the page and the page size live in the URL through `useList`, so a reload keeps the
 *   view and a shared link shows the same rows.
 * - a branch is retired, never deleted: the API has no delete route for one, and `isActive: false` is
 *   what the server offers instead. Deactivating asks first; activating does not.
 * - the organisation record is read for one reason: a new branch has to be attached to it. Without
 *   one, "Add branch" is disabled with the reason on the button rather than failing after the fact.
 */
function BranchesPage() {
  const organisation = useResource('organisation', ({ signal }) => fetchOrganisation({ signal }))

  const list = useList({
    base: 'branches',
    filterKeys: ['q', 'branchType', 'isActive'],
    load: (query, { signal }) =>
      fetchBranches({ filters: query.filters, page: query.page, pageSize: query.pageSize, signal }),
  })

  const { permitted } = usePermissions()
  const canUpdate = permitted(PERMISSIONS.BRANCH.UPDATE)

  const [editor, setEditor] = useState(null)
  const toggle = useStatusToggle({ noun: 'branch', invalidates: ['branches'], update: updateBranch })

  const organisationId = organisation.status === 'ready' ? (organisation.data?.id ?? null) : null
  const organisationUnavailable =
    organisation.status === 'forbidden'
      ? 'Your account cannot read the organisation record, so a branch cannot be attached to one.'
      : 'A branch belongs to an organisation, and none is configured yet.'

  const columns = [
    {
      key: 'code',
      header: 'Code',
      width: '150px',
      render: (row) => <span className="u-mono u-nowrap">{row.code}</span>,
    },
    {
      key: 'name',
      header: 'Branch',
      render: (row) => (
        <Link className="u-link" to={branchPath(row)}>
          {row.name}
        </Link>
      ),
    },
    { key: 'branchType', header: 'Type', render: (row) => labelFor(BRANCH_TYPE_LABELS, row.branchType) },
    {
      key: 'timezone',
      header: 'Timezone',
      render: (row) => row.timezone ?? <span className="u-subtle">Not set</span>,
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
      width: '190px',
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
          ]}
        />
      ),
    },
  ]

  return (
    <div className="org-page">
      <ListScreen
        resource={list}
        description="A closed branch stays on file with its history; nothing here deletes one."
        area="branches"
        permission={PERMISSIONS.BRANCH.READ}
        caption="Branches, ordered by code"
        columns={columns}
        filterDefinitions={FILTERS}
        values={list.filters}
        onFilterChange={(patch) => list.setFilters({ ...list.filters, ...patch })}
        onClearFilters={list.clearFilters}
        notice={
          toggle.failure === null ? null : (
            <InlineNotice tone="danger" title={toggle.failure.title} className="org-page__note">
              <p>{toggle.failure.message}</p>
            </InlineNotice>
          )
        }
        create={{
          label: 'Add branch',
          icon: 'office',
          permission: PERMISSIONS.BRANCH.CREATE,
          onClick: () => setEditor({ record: null }),
          disabled: organisationId === null,
          disabledReason: organisationUnavailable,
        }}
        empty={{
          icon: 'office',
          title: 'No branches yet',
          description: 'A branch is the first thing to add: departments and locations hang off one.',
          filteredTitle: 'No branch matches these filters',
          filteredDescription: 'Widen the search or clear the filters to see the other branches.',
        }}
      />

      {editor !== null ? (
        <BranchForm record={editor.record} organisationId={organisationId} onClose={() => setEditor(null)} />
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
          Departments and locations in this branch keep working; only the branch stops being offered for new
          records.
        </p>
      </ConfirmDialog>
    </div>
  )
}

export default BranchesPage
