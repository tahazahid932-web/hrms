import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { cancelCorrection } from '../../api/attendance.js'
import { fetchRequests } from '../../api/ess.js'
import { withdrawRequest } from '../../api/leave.js'
import { ESS_ROUTES, requestDetailPath } from '../../ess/paths.js'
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
import { EssFailure, EssLoading } from './EssStates.jsx'
import { StatusPill } from './AttendanceUi.jsx'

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

function RequestList({ rows, onChanged, readOnly }) {
  const cancelCorrectionRequest = useEssAction(cancelCorrection)
  const withdrawLeave = useEssAction(withdrawRequest)
  const [notice, setNotice] = useState(null)

  if (rows.length === 0) {
    return <p className="ess-empty">You have no requests in this view.</p>
  }

  const failure = cancelCorrectionRequest.failure ?? withdrawLeave.failure
  const pending = cancelCorrectionRequest.pending || withdrawLeave.pending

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
    onChanged()
  }

  return (
    <>
      {failure !== null ? (
        <p className="att-message att-message--error" role="alert">
          {failure.message}
        </p>
      ) : null}
      {notice !== null ? (
        <p className="att-message att-message--ok" role="status">
          {notice}
        </p>
      ) : null}

      <ul className="ess-request-list">
        {rows.map((row) => {
          const detailPath = requestDetailPath(row.request)

          return (
            <li className="ess-request" key={row.key}>
              <header className="ess-request__header">
                <div>
                  <p className="ess-request__type">{row.typeLabel}</p>
                  <h3 className="ess-request__title">{row.title}</h3>
                  {row.lines.length > 0 ? (
                    <p className="ess-request__meta">{row.lines.join(' · ')}</p>
                  ) : null}
                </div>
                <StatusPill status={row.status} label={row.statusLabel} />
              </header>

              {row.approval !== null && row.approval.stepName !== null ? (
                <p className="ess-request__approval">
                  Waiting at {row.approval.stepName}
                  {row.approval.progress === null ? '' : ` · ${row.approval.progress}`}
                </p>
              ) : null}

              <dl className="ess-request__dates">
                {row.reference !== null ? (
                  <div>
                    <dt>Reference</dt>
                    <dd>{row.reference}</dd>
                  </div>
                ) : null}
                {row.dateLabel !== null ? (
                  <div>
                    <dt>Working day</dt>
                    <dd>
                      {row.dateLabel}
                      {row.weekdayLabel === null ? '' : ` · ${row.weekdayLabel}`}
                    </dd>
                  </div>
                ) : null}
                {row.submittedOn !== null ? (
                  <div>
                    <dt>Submitted</dt>
                    <dd>{row.submittedOn}</dd>
                  </div>
                ) : null}
                {row.decidedOn !== null ? (
                  <div>
                    <dt>Decided</dt>
                    <dd>{row.decidedOn}</dd>
                  </div>
                ) : null}
              </dl>

              <div className="ess-request__actions">
                {detailPath !== null ? (
                  <Link className="ess-action" to={detailPath}>
                    View details
                  </Link>
                ) : null}
                {row.request.canWithdraw === true && !readOnly ? (
                  <button
                    type="button"
                    className="ess-action"
                    disabled={pending}
                    onClick={() => withdraw(row)}
                  >
                    {pending ? 'Withdrawing…' : 'Withdraw'}
                  </button>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}

function MyRequestsPage() {
  const [type, setType] = useState('')
  const [status, setStatus] = useState('')
  const [range, setRange] = useState({ from: '', to: '' })
  const [page, setPage] = useState(1)

  const loader = useCallback(
    () => fetchRequests({ type, status, from: range.from, to: range.to, page }),
    [type, status, range.from, range.to, page],
  )

  const { status: loadStatus, data, failure, reload } = useEssResource(loader)
  const employment = useSelfEmployment()
  const list = useMemo(() => describeRequests(data), [data])

  const changeFilter = (setter) => (event) => {
    setter(event.target.value)
    setPage(1)
  }

  const changeRange = (field) => (event) => {
    setRange((current) => ({ ...current, [field]: event.target.value }))
    setPage(1)
  }

  return (
    <div className="ess-page">
      <p className="ess-back">
        <Link to={ESS_ROUTES.DASHBOARD}>Back to dashboard</Link>
      </p>

      <section className="panel ess-section">
        <h2 className="panel__title">My requests</h2>
        <p className="panel__text">
          Every leave application and attendance correction you have raised, newest first. Leave
          approvals are shown as your organization records them; a correction is reviewed directly.
        </p>

        {employment.terminated ? (
          <p className="ess-empty">
            Your employment has ended. Your requests stay visible and nothing here can be withdrawn.
          </p>
        ) : null}

        <div className="att-filter">
          <div className="att-filter__field">
            <label htmlFor="req-type">Type</label>
            <select id="req-type" value={type} onChange={changeFilter(setType)}>
              {TYPE_FILTERS.map((filter) => (
                <option key={filter.value} value={filter.value}>
                  {filter.label}
                </option>
              ))}
            </select>
          </div>

          <div className="att-filter__field">
            <label htmlFor="req-status">Status</label>
            <select id="req-status" value={status} onChange={changeFilter(setStatus)}>
              {STATUS_FILTERS.map((filter) => (
                <option key={filter.value} value={filter.value}>
                  {filter.label}
                </option>
              ))}
            </select>
          </div>

          <div className="att-filter__field">
            <label htmlFor="req-from">From</label>
            <input id="req-from" type="date" value={range.from} onChange={changeRange('from')} />
          </div>

          <div className="att-filter__field">
            <label htmlFor="req-to">To</label>
            <input id="req-to" type="date" value={range.to} onChange={changeRange('to')} />
          </div>
        </div>

        {loadStatus === ESS_STATUS.LOADING ? <EssLoading label="Loading your requests" /> : null}

        {loadStatus === ESS_STATUS.ERROR && failure !== null ? (
          <EssFailure failure={failure} onRetry={reload} />
        ) : null}

        {loadStatus === ESS_STATUS.READY ? (
          <>
            <RequestList rows={list.rows} onChanged={reload} readOnly={employment.terminated} />

            {list.pagination.label === null ? null : (
              <nav className="ess-pagination" aria-label="Request pages">
                <button
                  type="button"
                  className="ess-action"
                  onClick={() => setPage((current) => Math.max(current - 1, 1))}
                  disabled={!list.pagination.hasPreviousPage}
                >
                  Previous
                </button>
                <span className="ess-pagination__label">{list.pagination.label}</span>
                <button
                  type="button"
                  className="ess-action"
                  onClick={() => setPage((current) => current + 1)}
                  disabled={!list.pagination.hasNextPage}
                >
                  Next
                </button>
              </nav>
            )}
          </>
        ) : null}
      </section>
    </div>
  )
}

export default MyRequestsPage
