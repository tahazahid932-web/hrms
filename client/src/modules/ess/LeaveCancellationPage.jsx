import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  fetchCancellationEligibleLeaves,
  fetchLeaveCancellationRequests,
  submitLeaveCancellationRequest,
  withdrawLeaveCancellationRequest,
} from '../../api/ess.js'
import {
  CANCELLATION_STATUS_OPTIONS,
  describeCancellationRequests,
  describeEligibleLeaves,
} from '../../ess/cancellationViewModel.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import { ESS_STATUS } from '../../ess/viewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { useSelfEmployment } from '../../hooks/useSelfEmployment.js'
import { EssFailure, EssLoading } from './EssStates.jsx'
import { StatusPill } from './AttendanceUi.jsx'

/**
 * Leave cancellation requests (ESS-09).
 *
 * The employee asks; Human Resources decides. Nothing on this screen cancels a leave — the leave
 * stays `APPROVED` until a reviewer approves the request, which is why the copy says "request"
 * everywhere and why the leave list shows approved leaves only.
 *
 * The choices come from `GET /ess/leave/cancellations/eligible`, so a leave the server would refuse
 * is not offered, and a leave with a request already waiting is shown as waiting rather than as a
 * second form.
 */

const EMPTY_FORM = Object.freeze({ leaveApplicationId: '', reason: '' })

function validate(form, limits) {
  const errors = {}

  if (form.leaveApplicationId === '') errors.leaveApplicationId = 'Choose the leave you want to cancel.'

  const reason = form.reason.trim()
  if (reason.length < limits.reasonMinLength) {
    errors.reason = `Say why, in at least ${limits.reasonMinLength} characters.`
  } else if (reason.length > limits.reasonMaxLength) {
    errors.reason = `Keep it to ${limits.reasonMaxLength} characters or fewer.`
  }

  return errors
}

function CancellationForm({ eligible, onSubmitted }) {
  const [form, setForm] = useState(EMPTY_FORM)
  const [errors, setErrors] = useState({})
  const [notice, setNotice] = useState(null)
  const submit = useEssAction(submitLeaveCancellationRequest)

  const onChange = (field) => (event) => {
    const { value } = event.target
    setForm((current) => ({ ...current, [field]: value }))
  }

  const onSubmit = async (event) => {
    event.preventDefault()
    setNotice(null)

    const found = validate(form, eligible.limits)
    setErrors(found)
    if (Object.keys(found).length > 0) return

    const result = await submit.run({
      leaveApplicationId: form.leaveApplicationId,
      reason: form.reason.trim(),
    })
    if (result === null) return

    setForm(EMPTY_FORM)
    setNotice('Your cancellation request was sent. Human Resources will review it.')
    onSubmitted()
  }

  return (
    <form className="att-form" onSubmit={onSubmit} noValidate>
      <div className="att-form__field">
        <label htmlFor="lc-leave">Approved leave to cancel</label>
        <select
          id="lc-leave"
          value={form.leaveApplicationId}
          onChange={onChange('leaveApplicationId')}
          aria-invalid={errors.leaveApplicationId ? 'true' : undefined}
          disabled={submit.pending}
        >
          <option value="">Choose a leave</option>
          {eligible.rows.map((row) => (
            <option key={row.key} value={row.key} disabled={!row.canRequest}>
              {row.label}
              {row.days === null ? '' : ` (${row.days})`}
              {row.canRequest ? '' : row.pendingRequestId === null ? '' : ' — request waiting'}
            </option>
          ))}
        </select>
        {errors.leaveApplicationId ? <p className="att-form__error">{errors.leaveApplicationId}</p> : null}
      </div>

      <div className="att-form__field">
        <label htmlFor="lc-reason">Why it should be cancelled</label>
        <textarea
          id="lc-reason"
          rows={3}
          maxLength={eligible.limits.reasonMaxLength}
          value={form.reason}
          onChange={onChange('reason')}
          aria-invalid={errors.reason ? 'true' : undefined}
          disabled={submit.pending}
        />
        {errors.reason ? <p className="att-form__error">{errors.reason}</p> : null}
      </div>

      <p className="att-form__hint">
        A request is not a cancellation. Your leave stays approved until Human Resources decides, and
        you can withdraw the request while it is waiting.
      </p>

      <div className="att-form__actions">
        <button type="submit" className="ess-action ess-action--primary" disabled={submit.pending}>
          {submit.pending ? 'Sending…' : 'Send cancellation request'}
        </button>
      </div>

      {submit.failure !== null ? (
        <p className="att-message att-message--error" role="alert">
          {submit.failure.message}
        </p>
      ) : null}

      {notice !== null ? (
        <p className="att-message att-message--ok" role="status">
          {notice}
        </p>
      ) : null}
    </form>
  )
}

function RequestList({ rows, onWithdraw, withdrawing }) {
  if (rows.length === 0) {
    return <p className="ess-empty">You have sent no cancellation requests in this view.</p>
  }

  return (
    <ul className="ess-document-list">
      {rows.map((row) => (
        <li className="ess-document" key={row.key}>
          <header className="ess-document__header">
            <div>
              <h3 className="ess-document__title">{row.leaveLabel}</h3>
              {row.dates === null ? null : <p className="ess-document__type">{row.dates}</p>}
            </div>
            <StatusPill status={row.status.toLowerCase()} label={row.statusLabel} />
          </header>

          <dl className="ess-document__facts">
            {row.days === null ? null : (
              <div>
                <dt>Days</dt>
                <dd>{row.days}</dd>
              </div>
            )}
            {row.submittedOn === null ? null : (
              <div>
                <dt>Sent</dt>
                <dd>{row.submittedOn}</dd>
              </div>
            )}
            {row.decidedOn === null ? null : (
              <div>
                <dt>Decided</dt>
                <dd>{row.decidedOn}</dd>
              </div>
            )}
            {row.withdrawnOn === null ? null : (
              <div>
                <dt>Withdrawn</dt>
                <dd>{row.withdrawnOn}</dd>
              </div>
            )}
          </dl>

          <p className="ess-document__note">Reason given: {row.reason}</p>

          {row.decisionComment === null ? null : (
            <p className="ess-document__note">Reviewer note: {row.decisionComment}</p>
          )}

          {row.canWithdraw ? (
            <div className="att-form__actions">
              <button
                type="button"
                className="ess-action"
                onClick={() => onWithdraw(row.key)}
                disabled={withdrawing}
              >
                Withdraw request
              </button>
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

function LeaveCancellationPage() {
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)

  const eligibleLoader = useCallback(() => fetchCancellationEligibleLeaves(), [])
  const listLoader = useCallback(() => fetchLeaveCancellationRequests({ status, page }), [status, page])

  const eligible = useEssResource(eligibleLoader)
  const list = useEssResource(listLoader)
  const employment = useSelfEmployment()
  const withdraw = useEssAction(withdrawLeaveCancellationRequest)
  const [notice, setNotice] = useState(null)

  const choices = useMemo(() => describeEligibleLeaves(eligible.data), [eligible.data])
  const requests = useMemo(() => describeCancellationRequests(list.data), [list.data])

  const reloadEligible = eligible.reload
  const reloadList = list.reload

  const reloadAll = useCallback(() => {
    reloadEligible()
    reloadList()
  }, [reloadEligible, reloadList])

  const onWithdraw = useCallback(
    async (id) => {
      setNotice(null)
      const result = await withdraw.run(id)
      if (result === null) return

      setNotice('The request was withdrawn. The leave stays as it was.')
      reloadAll()
    },
    [withdraw, reloadAll],
  )

  return (
    <div className="ess-page">
      <p className="ess-back">
        <Link to={ESS_ROUTES.REQUESTS}>Back to my requests</Link>
      </p>

      <section className="panel ess-section">
        <h2 className="panel__title">Ask to cancel an approved leave</h2>
        <p className="panel__text">
          Cancelling a leave that has already been approved is a decision for Human Resources. Send a
          request with a reason and it will be reviewed; your leave continues until then.
        </p>

        {employment.terminated ? (
          <p className="ess-empty">
            Your employment has ended, so no new cancellation can be requested. Your history below
            stays visible.
          </p>
        ) : eligible.status === ESS_STATUS.ERROR && eligible.failure !== null ? (
          <EssFailure failure={eligible.failure} onRetry={eligible.reload} />
        ) : eligible.status === ESS_STATUS.READY && choices.any === 0 ? (
          <p className="ess-empty">You have no approved leave that can be cancelled right now.</p>
        ) : eligible.status === ESS_STATUS.READY ? (
          <CancellationForm eligible={choices} onSubmitted={reloadAll} />
        ) : (
          <EssLoading label="Loading the leave you can cancel" />
        )}
      </section>

      <section className="panel ess-section">
        <h2 className="panel__title">My cancellation requests</h2>

        <div className="att-filter">
          <div className="att-filter__field">
            <label htmlFor="lc-status">Status</label>
            <select
              id="lc-status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value)
                setPage(1)
              }}
            >
              {CANCELLATION_STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {notice !== null ? (
          <p className="att-message att-message--ok" role="status">
            {notice}
          </p>
        ) : null}

        {withdraw.failure !== null ? (
          <p className="att-message att-message--error" role="alert">
            {withdraw.failure.message}
          </p>
        ) : null}

        {list.status === ESS_STATUS.LOADING ? <EssLoading label="Loading your cancellation requests" /> : null}

        {list.status === ESS_STATUS.ERROR && list.failure !== null ? (
          <EssFailure failure={list.failure} onRetry={list.reload} />
        ) : null}

        {list.status === ESS_STATUS.READY ? (
          <>
            <RequestList rows={requests.rows} onWithdraw={onWithdraw} withdrawing={withdraw.pending} />

            {requests.pagination.label === null ? null : (
              <nav className="ess-pagination" aria-label="Cancellation request pages">
                <button
                  type="button"
                  className="ess-action"
                  onClick={() => setPage((current) => Math.max(current - 1, 1))}
                  disabled={!requests.pagination.hasPreviousPage}
                >
                  Previous
                </button>
                <span className="ess-pagination__label">{requests.pagination.label}</span>
                <button
                  type="button"
                  className="ess-action"
                  onClick={() => setPage((current) => current + 1)}
                  disabled={!requests.pagination.hasNextPage}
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

export default LeaveCancellationPage
