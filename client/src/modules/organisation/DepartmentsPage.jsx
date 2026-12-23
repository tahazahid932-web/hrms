import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  deleteDepartment,
  fetchBranches,
  fetchDepartments,
  updateDepartment,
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
import DepartmentForm from './components/DepartmentForm.jsx'
import ListScreen from '../../components/records/ListScreen.jsx'
import { departmentPath } from './paths.js'
import { optionsFrom, useReferenceOptions } from '../../hooks/useReferenceOptions.js'
import { useStatusToggle } from './useStatusToggle.js'
import {
  ACTIVE_FILTER_OPTIONS,
  DEPARTMENT_TYPES,
  DEPARTMENT_TYPE_LABELS,
  labelFor,
  selectOptions,
  statusBadge,
} from './viewModel.js'

/**
 * The department tree, one page at a time.
 *
 * Contract
 * - `GET /departments`, filtered by branch, type, status and code or name. The endpoint cannot sort
 *   and cannot return a tree: `children` and `parent` are one-level endpoints, so a hierarchy is
 *   walked by opening a department rather than by drawing a chart of it from a call that does not
 *   exist.
 * - the branch filter's options come from `GET /branches`. A caller without `branch.read` sees the
 *   filter explained rather than an empty dropdown that looks like an empty organisation.
 * - departments are the only entity here with a delete route, and it is offered separately from
 *   deactivation: deleting removes the record, deactivating keeps its history. The dialog says which
 *   one the button does.
 */
function DepartmentsPage() {
  const { permitted } = usePermissions()
  const canUpdate = permitted(PERMISSIONS.DEPARTMENT.UPDATE)
  const canDelete = permitted(PERMISSIONS.DEPARTMENT.DELETE)

  const [editor, setEditor] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const { toast } = useToast()

  const branches = useReferenceOptions({
    key: 'branches:ref',
    load: ({ signal }) => fetchBranches({ pageSize: 100, signal }),
  })

  const list = useList({
    base: 'departments',
    filterKeys: ['q', 'branchId', 'departmentType', 'isActive'],
    load: (query, { signal }) =>
      fetchDepartments({ filters: query.filters, page: query.page, pageSize: query.pageSize, signal }),
  })

  const toggle = useStatusToggle({ noun: 'department', invalidates: ['departments'], update: updateDepartment })

  const remove = useMutation((record) => deleteDepartment(record.id), {
    invalidates: ['departments'],
    onSuccess: () => {
      toast({ tone: 'success', message: 'The department was deleted.' })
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
      key: 'departmentType',
      label: 'Type',
      type: 'select',
      options: selectOptions(DEPARTMENT_TYPES, DEPARTMENT_TYPE_LABELS),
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
      header: 'Department',
      render: (row) => (
        <span className="org-cell">
          <Link className="u-link" to={departmentPath(row)}>
            {row.name}
          </Link>
          {row.parentDepartmentId === null ? null : (
            <span className="org-cell__meta">Reports into a parent department</span>
          )}
        </span>
      ),
    },
    {
      key: 'departmentType',
      header: 'Type',
      render: (row) => labelFor(DEPARTMENT_TYPE_LABELS, row.departmentType),
    },
    {
      key: 'costCenterCode',
      header: 'Cost centre',
      render: (row) => row.costCenterCode ?? <span className="u-subtle">Not set</span>,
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
        description="Departments nest, and the API answers one level per call, so a tree is walked by opening children."
        area="departments"
        permission={PERMISSIONS.DEPARTMENT.READ}
        caption="Departments, ordered by code"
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
          label: 'Add department',
          icon: 'workforce',
          permission: PERMISSIONS.DEPARTMENT.CREATE,
          onClick: () => setEditor({ record: null, branchId: list.filters.branchId ?? null }),
        }}
        empty={{
          icon: 'workforce',
          title: 'No departments yet',
          description: 'A department belongs to a branch, so create the branch first.',
          filteredTitle: 'No department matches these filters',
          filteredDescription: 'Widen the search, choose another branch or clear the filters.',
        }}
      />

      {editor !== null ? (
        <DepartmentForm
          record={editor.record}
          branchId={editor.branchId ?? null}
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
          Positions in this department keep their history. Deactivate when the department should stop being
          used, and delete only when it was created by mistake.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={deleting !== null}
        title="Delete department"
        body={`Department “${deleting?.name ?? ''}” will be removed. The server refuses the delete while anything still points at it, including positions and child departments.`}
        confirmLabel="Delete department"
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

export default DepartmentsPage
