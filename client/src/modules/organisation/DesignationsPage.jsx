import { useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchDesignations, updateDesignation } from '../../api/organisation.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Badge from '../../components/ui/Badge.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import RowActions from '../../components/data/RowActions.jsx'
import { useList } from '../../hooks/useList.js'
import { usePermissions } from '../../hooks/usePermissions.js'
import DesignationForm from './components/DesignationForm.jsx'
import ConfirmDialog from '../../components/records/ConfirmDialog.jsx'
import ListScreen from '../../components/records/ListScreen.jsx'
import { designationPath } from './paths.js'
import { useStatusToggle } from './useStatusToggle.js'
import {
  ACTIVE_FILTER_OPTIONS,
  JOB_FAMILIES,
  JOB_FAMILY_LABELS,
  labelFor,
  selectOptions,
  statusBadge,
} from './viewModel.js'

const MANAGERIAL_OPTIONS = [
  { value: 'true', label: 'Manages people' },
  { value: 'false', label: 'Does not manage' },
]

/**
 * The designation catalogue: job titles with a grade and a job family.
 *
 * Contract
 * - `GET /designations`, filtered by job family, managerial flag, status and code or title. The
 *   endpoint cannot sort and cannot filter by grade as a range: `gradeLevel` is an exact-match filter
 *   on the server, so the toolbar offers the classifications that exist rather than a free number the
 *   API would match only by accident.
 * - a designation is closed with `isActive: false`; the API has no delete route for one, so "Delete"
 *   never appears on this screen.
 */
function DesignationsPage() {
  const { permitted } = usePermissions()
  const canUpdate = permitted(PERMISSIONS.DESIGNATION.UPDATE)

  const [editor, setEditor] = useState(null)

  const list = useList({
    base: 'designations',
    filterKeys: ['q', 'jobFamily', 'isManagerial', 'isActive'],
    load: (query, { signal }) =>
      fetchDesignations({ filters: query.filters, page: query.page, pageSize: query.pageSize, signal }),
  })

  const toggle = useStatusToggle({
    noun: 'designation',
    invalidates: ['designations'],
    update: updateDesignation,
    nameOf: (record) => record?.title ?? record?.code ?? '',
  })

  const filters = [
    { key: 'q', label: 'Search', placeholder: 'Search by code or title' },
    {
      key: 'jobFamily',
      label: 'Job family',
      type: 'select',
      options: selectOptions(JOB_FAMILIES, JOB_FAMILY_LABELS),
      placeholder: 'All job families',
      width: '190px',
    },
    { key: 'isManagerial', label: 'Managerial', type: 'select', options: MANAGERIAL_OPTIONS, placeholder: 'Any', width: '150px' },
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
      key: 'title',
      header: 'Title',
      render: (row) => (
        <Link className="u-link" to={designationPath(row)}>
          {row.title}
        </Link>
      ),
    },
    {
      key: 'jobFamily',
      header: 'Job family',
      render: (row) => labelFor(JOB_FAMILY_LABELS, row.jobFamily),
    },
    {
      key: 'gradeLevel',
      header: 'Grade',
      align: 'right',
      width: '100px',
      render: (row) => (typeof row.gradeLevel === 'number' ? String(row.gradeLevel) : '—'),
    },
    {
      key: 'isManagerial',
      header: 'Managerial',
      width: '170px',
      render: (row) => (
        <Badge tone={row.isManagerial === true ? 'info' : 'neutral'}>
          {row.isManagerial === true ? 'Manages people' : 'Not managerial'}
        </Badge>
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
        description="A designation is the title; the headcount lives on the positions built from it."
        area="designations"
        permission={PERMISSIONS.DESIGNATION.READ}
        caption="Designations, ordered by code"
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
          label: 'Add designation',
          icon: 'recruitment',
          permission: PERMISSIONS.DESIGNATION.CREATE,
          onClick: () => setEditor({ record: null }),
        }}
        empty={{
          icon: 'recruitment',
          title: 'No designations yet',
          description: 'A designation is a job title. A position cannot be created without one.',
          filteredTitle: 'No designation matches these filters',
          filteredDescription: 'Widen the search or clear the filters to see the catalogue.',
        }}
      />

      {editor !== null ? <DesignationForm record={editor.record} onClose={() => setEditor(null)} /> : null}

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
          Positions built from this designation keep their history, and nothing is deleted.
        </p>
      </ConfirmDialog>
    </div>
  )
}

export default DesignationsPage
