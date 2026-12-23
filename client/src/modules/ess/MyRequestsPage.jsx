import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { cancelCorrection } from '../../api/attendance.js'
import { fetchRequests } from '../../api/ess.js'
import { withdrawRequest } from '../../api/leave.js'
import { requestDetailPath } from '../../ess/paths.js'
import {
  REQUEST_STATUS_OPTIONS,
  REQUEST_TYPE,
  REQUEST_TYPE_LABELS,
  describeRequests,
} from '../../ess/requestsViewModel.js'
import { ESS_STATUS } from '../../ess/viewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { useSelfEmployment } from '../../hooks/useSelfEmployment.js'
import DataTable from '../../components/data/DataTable.jsx'
import FilterBar from '../../components/data/FilterBar.jsx'
import PaginationBar from '../../components/data/PaginationBar.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import { StatusPill } from './AttendanceUi.jsx'
import { EssEmpty, EssFailure, EssLoading } from './EssStates.jsx'

/**
 * My Requests (ESS-04).
 *
 * One list over the two modules that hold an employee's requests. The screen filters, pages and
 * links; it decides nothing. The status is shown in the vocabulary it arrived in, and whether a
 * request can be withdrawn is the server's `canWithdraw` — the same flag the withdraw path's own
 * rule produces.
 *
 * Withdrawing goes to the module that owns the request (`/leave/me/...`, `/attendance/me/...`).
 * This screen is not a second write path: it has no endpoint of its own to change anything.
 */

const TYPE_FILTERS = Object.freeze([
  { value: '', label: 'All requests' },
  { value: REQUEST_TYPE.LEAVE, label: REQUEST_TYPE_LABELS[REQUEST_TYPE.LEAVE] },
  { value: REQUEST_TYPE.CORRECTION, label: REQUEST_TYPE_LABELS[REQUEST_TYPE.CORRECTION] },
])

const STATUS_FILTERS = Object.freeze([{ value: '', label: 'Any status' }, ...REQUEST_STATUS_OPTIONS])

const FILTERS = Object.freeze([
  { key: 'type', label: 'Type', type: 'select', options: TYPE_FILTERS, width: '190px' },
  { key: 'status', label: 'Status', type: 'select', options: STATUS_FILTERS, width: '190px' },
  { key: 'from', label: 'From', type: 'date', width: '160px' },
  { key: 'to', label: 'To', type: 'date', width: '160px' },
])

function MyRequestsPage() {
  const [values, setValues] = useState({ type: '', status: '', from: '', to: '' })
  const [page, setPage] = useState(1)
  const [notice, setNotice] = useState(null)

  const loader = useCallback(
    () => fetchRequests({ type: values.type, status: values.status, from: values.from, to: values.to, page }),
    [values.type, values.status, values.from, values.to, page],
  )

  const { status: loadStatus, data, failure, reload } = useEssResource(loader)
  const employment = useSelfEmployment()
  const list = useMemo(() => describeRequests(data), [data])

  const withdrawLeave = useEssAction(withdrawRequest)
  const cancelCorrectionRequest = useEssAction(cancelCorrection)

  const changeFilters = (patch) => {
    setValues((current) => ({ ...current, ...Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, value ?? ''])) }))
    setPage(1)
  }

  const withdraw = async (row) => {
    setNotice(null)

    const result =
      row.type === REQUEST_TYPE.LEAVE
        ? await withdrawLeave.run(row.request.requestId)
        : await cancelCorrectionRequest.run(row.request.requestId)

    if (result === null) return

    setNotice(
      row.type === REQUEST_TYPE.LEAVE ? 'Your leave request was withdrawn.' : 'Your correction was withdrawn.',
    )
    reload()
  }

  const pending = withdrawLeave.pending || cancelCorrectionRequest.pending
  const actionFailure = withdrawLeave.failure ?? cancelCorrectionRequest.failure

  const columns = [
    {
      key: 'title',
      header: 'Request',
      render: (row) => (
        <span className="org-cell">
          {requestDetailPath(row.request) === null ? (
            row.title
          ) : (
            <Link className="u-link" to={requestDetailPath(row.request)}>
              {row.title}
            </Link>
          )}
          <span className="org-cell__meta">{row.lines.join(' · ') || '—'}</span>
        </span>
      ),
    },
    { key: 'type', header: 'Type', width: '170px', render: (row) => row.typeLabel },
    {
      key: 'status',
      header: 'Status',
      width: '190px',
      render: (row) => (
        <span className="org-cell">
          <StatusPill status={row.status} label={row.statusLabel} />
          {row.approval !== null && row.approval.stepName !== null ? (
            <span className="org-cell__meta">
              Waiting at {row.approval.stepName}
              {row.approval.progress === null ? '' : ` · ${row.approval.progress}`}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'dates',
      header: 'Day',
      width: '180px',
      render: (row) =>
        row.dateLabel === null ? (
          '—'
        ) : (
          <span className="org-cell">
            {row.dateLabel}
            <span className="org-cell__meta">{row.weekdayLabel ?? '—'}</span>
          </span>
        ),
    },
    {
      key: 'history',
      header: 'Submitted / decided',
      width: '200px',
      render: (row) => (
        <span className="org-cell">
          {row.submittedOn ?? '—'}
          <span className="org-cell__meta">
            {row.decidedOn === null ? 'Not decided yet' : `Decided ${row.decidedOn}`}
          </span>
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      width: '160px',
      render: (row) =>
        row.request.canWithdraw === true && !employment.terminated ? (
          <Button variant="secondary" size="sm" loading={pending} onClick={() => withdraw(row)}>
            Withdraw
          </Button>
        ) : null,
    },
  ]

  return (
    <div className="org-page">
      <Card
        title="My requests"
        description="Every leave application and attendance correction you have raised, newest first. Leave approvals are shown as your organization records them; a correction is reviewed directly."
      >
        {employment.terminated ? (
          <InlineNotice tone="warning">
            Your employment has ended. Your requests stay visible and nothing here can be withdrawn.
          </InlineNotice>
        ) : null}

        <FilterBar
          filters={FILTERS}
          values={values}
          onChange={changeFilters}
          onClear={() => {
            setValues({ type: '', status: '', from: '', to: '' })
            setPage(1)
          }}
        />

        {actionFailure !== null ? (
          <InlineNotice tone="danger" attention>
            {actionFailure.message}
          </InlineNotice>
        ) : null}
        {notice !== null ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

        {loadStatus === ESS_STATUS.LOADING ? <EssLoading label="Loading your requests" /> : null}

        {loadStatus === ESS_STATUS.ERROR && failure !== null ? (
          <EssFailure failure={failure} onRetry={reload} />
        ) : null}

        {loadStatus === ESS_STATUS.READY ? (
          <>
            <DataTable
              columns={columns}
              rows={list.rows}
              rowKey="key"
              caption="Your leave applications and attendance corrections in one list."
              dense
              emptyState={
                <EssEmpty
                  variant="filtered"
                  title="No requests in this view"
                  description="A request you raise from the leave or attendance screens appears here."
                  action={
                    <Button variant="secondary" size="sm" onClick={() => setValues({ type: '', status: '', from: '', to: '' })}>
                      Clear filters
                    </Button>
                  }
                />
              }
            />

            {list.pagination.page === null ? null : (
              <PaginationBar pagination={list.pagination} onPageChange={setPage} />
            )}
          </>
        ) : null}
      </Card>
    </div>
  )
}

export default MyRequestsPage
