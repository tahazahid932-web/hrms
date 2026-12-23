import { useState } from 'react'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import ListScreen from '../../components/records/ListScreen.jsx'
import RowActions from '../../components/data/RowActions.jsx'
import useList from '../../hooks/useList.js'
import { fetchProfileChangeRequests } from '../../api/people.js'
import {
  PROFILE_CHANGE_FIELD_OPTIONS,
  PROFILE_CHANGE_STATUS_OPTIONS,
  describeProfileChangeRows,
} from './viewModel.js'
import ProfileChangeStatusBadge from './components/StatusBadge.jsx'
import DecisionDialog from './components/DecisionDialog.jsx'

/**
 * Profile change requests: the changes employees have asked for on their own record.
 *
 * Contract
 * - the list is page-based and filtered by `status` and `fieldKey` only. The endpoint sorts by
 *   submission, oldest first, and accepts no `sort` parameter, so no header is a button: a sortable
 *   column that changes nothing reads as a broken table.
 * - the array key is `requests`, not `data` — the same quirk as the leave cancellation queue.
 * - a row names its employee by number and name and carries **no identifier**, so the employee cell
 *   is text and not a link. The endpoint does not send an id, and a screen that looked one up would
 *   be performing a second read the reviewer may not be allowed to make.
 * - the queue needs `employee.update`, the grant that also permits editing the record directly.
 *   Somebody holding only `employee.read` is refused by the API and sees the access-denied state
 *   rather than an empty table.
 * - a decision reloads the page through the `people` invalidation key, so the row shows the server's
 *   answer instead of the browser's guess.
 */

const FILTER_KEYS = ['status', 'fieldKey']

function ProfileChangeRequestsPage() {
  const [decision, setDecision] = useState(null)

  const list = useList({
    base: 'people:profile-changes',
    filterKeys: FILTER_KEYS,
    load: async (query, { signal }) => {
      const page = await fetchProfileChangeRequests({
        status: query.filters.status,
        fieldKey: query.filters.fieldKey,
        page: query.page,
        pageSize: query.pageSize,
        signal,
      })

      return {
        ...page,
        data: describeProfileChangeRows(page.requests),
      }
    },
  })

  const filters = [
    {
      key: 'status',
      label: 'State',
      type: 'select',
      options: PROFILE_CHANGE_STATUS_OPTIONS,
      placeholder: 'Every state',
      width: '170px',
    },
    {
      key: 'fieldKey',
      label: 'Detail',
      type: 'select',
      options: PROFILE_CHANGE_FIELD_OPTIONS,
      placeholder: 'Every detail',
      width: '240px',
    },
  ]

  const columns = [
    {
      key: 'employee',
      header: 'Employee',
      width: '220px',
      render: (row) => (
        <span className="org-cell">
          <span>{row.employeeName ?? 'Name not on the request'}</span>
          <span className="org-cell__meta">{row.employeeNumber ?? '—'}</span>
        </span>
      ),
    },
    {
      key: 'change',
      header: 'Change',
      render: (row) => (
        <span className="org-cell">
          <span>{row.fieldLabel}</span>
          <span className="org-cell__meta">
            {row.currentValue} → {row.proposedValue}
          </span>
        </span>
      ),
    },
    {
      key: 'reason',
      header: 'Why they asked',
      render: (row) => <span className="org-cell">{row.reason}</span>,
    },
    {
      key: 'status',
      header: 'State',
      width: '160px',
      render: (row) => (
        <span className="org-cell">
          <span>
            <ProfileChangeStatusBadge status={row.status} />
          </span>
          {row.decided === null ? null : <span className="org-cell__meta">Decided {row.decided}</span>}
        </span>
      ),
    },
    {
      key: 'submittedAt',
      header: 'Asked',
      width: '150px',
      render: (row) => <span className="u-nowrap">{row.submitted}</span>,
    },
    {
      key: 'actions',
      header: 'Decision',
      width: '220px',
      render: (row) =>
        row.isOpen === true ? (
          <Can permission={PERMISSIONS.EMPLOYEE.UPDATE}>
            <RowActions
              actions={[
                {
                  key: 'approve',
                  label: 'Apply the change',
                  tone: 'secondary',
                  onSelect: () => setDecision({ decision: 'approve', request: row }),
                },
                {
                  key: 'reject',
                  label: 'Reject the change',
                  onSelect: () => setDecision({ decision: 'reject', request: row }),
                },
              ]}
            />
          </Can>
        ) : (
          <span className="org-cell">
            <span>{row.decisionComment ?? 'No comment given'}</span>
            <span className="org-cell__meta">
              {row.applied === null ? 'Record unchanged' : `Applied ${row.applied}`}
            </span>
          </span>
        ),
    },
  ]

  return (
    <div className="org-page">
      <ListScreen
        resource={list}
        caption="Profile change requests"
        description="Changes employees have asked for on their own record: contact details, home address and emergency contact. Approving writes the value; rejecting closes the request and keeps the record as it is."
        area="the profile change queue"
        permission={PERMISSIONS.EMPLOYEE.UPDATE}
        columns={columns}
        filterDefinitions={filters}
        values={list.filters}
        onFilterChange={(patch) => list.setFilters({ ...list.filters, ...patch })}
        onClearFilters={list.clearFilters}
        empty={{
          icon: 'employees',
          title: 'No profile change request matches this filter',
          description:
            'An employee files one from their own profile, and only for the fields HR lets them ask about. Nothing is waiting for a decision here.',
        }}
      />

      <p className="org-page__hint">
        Deciding a request needs <code>employee.update</code> — the same grant that allows editing the
        record directly. A reviewer cannot decide a request on their own record.
      </p>

      {decision === null ? null : (
        <DecisionDialog
          decision={decision.decision}
          request={decision.request}
          onClose={() => setDecision(null)}
        />
      )}
    </div>
  )
}

export default ProfileChangeRequestsPage
