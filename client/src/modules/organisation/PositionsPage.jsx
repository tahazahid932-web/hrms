import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  fetchDepartments,
  fetchDesignations,
  fetchPositions,
  updatePosition,
} from '../../api/organisation.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Badge from '../../components/ui/Badge.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import RowActions from '../../components/data/RowActions.jsx'
import { useList } from '../../hooks/useList.js'
import { usePermissions } from '../../hooks/usePermissions.js'
import ConfirmDialog from '../../components/records/ConfirmDialog.jsx'
import ListScreen from '../../components/records/ListScreen.jsx'
import PositionForm from './components/PositionForm.jsx'
import { positionPath } from './paths.js'
import { optionsFrom, useReferenceOptions } from '../../hooks/useReferenceOptions.js'
import { useStatusToggle } from './useStatusToggle.js'
import { ACTIVE_FILTER_OPTIONS, approvalBadge, statusBadge } from './viewModel.js'

const APPROVAL_OPTIONS = [
  { value: 'true', label: 'Approved' },
  { value: 'false', label: 'Awaiting approval' },
]

/**
 * Positions: headcount slots, with their department, designation and reporting line.
 *
 * Contract
 * - `GET /positions`, filtered by department, designation, approval, status and code. The department
 *   and designation pickers read their own lists, so an account that can read positions but not
 *   departments sees the filter explained rather than empty.
 * - the approval column is read-only. A position is created unapproved and nothing in this API
 *   approves one: the badge reports what the workflow will set, and no button here pretends
 *   otherwise.
 * - a position is retired with `isActive: false`. There is no delete route, so none is offered.
 */
function PositionsPage() {
  const { permitted } = usePermissions()
  const canUpdate = permitted(PERMISSIONS.POSITION.UPDATE)

  const [editor, setEditor] = useState(null)

  const departments = useReferenceOptions({
    key: 'departments:ref',
    load: ({ signal }) => fetchDepartments({ pageSize: 100, signal }),
  })
  const designations = useReferenceOptions({
    key: 'designations:ref',
    load: ({ signal }) => fetchDesignations({ pageSize: 100, signal }),
  })

  const list = useList({
    base: 'positions',
    filterKeys: ['q', 'departmentId', 'designationId', 'isApproved', 'isActive'],
    load: (query, { signal }) =>
      fetchPositions({ filters: query.filters, page: query.page, pageSize: query.pageSize, signal }),
  })

  const toggle = useStatusToggle({
    noun: 'position',
    invalidates: ['positions'],
    update: updatePosition,
    nameOf: (record) => record?.titleOverride ?? record?.code ?? '',
  })

  const departmentOptions = optionsFrom(departments.rows, (row) => `${row.code} — ${row.name}`)
  const designationOptions = optionsFrom(designations.rows, (row) => `${row.code} — ${row.title}`)

  const filters = [
    { key: 'q', label: 'Search', placeholder: 'Search by code or title' },
    {
      key: 'departmentId',
      label: 'Department',
      type: 'select',
      options: departmentOptions,
      placeholder: departments.status === 'ready' ? 'All departments' : 'Department list unavailable',
      width: '220px',
    },
    {
      key: 'designationId',
      label: 'Designation',
      type: 'select',
      options: designationOptions,
      placeholder: designations.status === 'ready' ? 'All designations' : 'Designation list unavailable',
      width: '220px',
    },
    { key: 'isApproved', label: 'Approval', type: 'select', options: APPROVAL_OPTIONS, placeholder: 'Any approval', width: '180px' },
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
      key: 'position',
      header: 'Position',
      render: (row) => (
        <span className="org-cell">
          <Link className="u-link" to={positionPath(row)}>
            {row.titleOverride ?? row.code}
          </Link>
          {row.titleOverride === null ? (
            <span className="org-cell__meta">Uses the designation title</span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'headcount',
      header: 'Headcount',
      align: 'right',
      width: '110px',
      render: (row) => (typeof row.headcount === 'number' ? String(row.headcount) : '—'),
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
        description="The approval flag is set by a workflow this build does not include, so it is read-only here."
        area="positions"
        permission={PERMISSIONS.POSITION.READ}
        caption="Positions, ordered by code"
        columns={columns}
        filterDefinitions={filters}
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
          label: 'Add position',
          icon: 'assets',
          permission: PERMISSIONS.POSITION.CREATE,
          onClick: () => setEditor({ record: null, departmentId: list.filters.departmentId ?? null }),
        }}
        empty={{
          icon: 'assets',
          title: 'No positions yet',
          description: 'A position needs a department and a designation. Create both, then come back.',
          filteredTitle: 'No position matches these filters',
          filteredDescription: 'Widen the search, choose another department or clear the filters.',
        }}
      />

      {editor !== null ? (
        <PositionForm
          record={editor.record}
          departmentId={editor.departmentId ?? null}
          onClose={() => setEditor(null)}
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
      >
        <p className="org-page__hint">
          Positions reporting into this one keep working, and nothing is deleted.
        </p>
      </ConfirmDialog>
    </div>
  )
}

export default PositionsPage
