import { useCallback, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { cancelCorrection } from '../../api/attendance.js'
import { fetchRequest } from '../../api/ess.js'
import { withdrawRequest } from '../../api/leave.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import { REQUEST_TYPE, describeRequestDetail } from '../../ess/requestsViewModel.js'
import { ESS_STATUS } from '../../ess/viewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { DetailList, EssFailure, EssLoading } from './EssStates.jsx'
import { StatusPill } from './AttendanceUi.jsx'

/**
 * One request, in full (ESS-04).
 *
 * The two path segments are the key the list returned. The server answers `404` for a request that
 * is not the caller's, so a wrong or stale link is a "not found" panel rather than a partial page.
 *
 * A leave application shows its days, its status timeline and the approval steps the engine
 * records — step names and counts, never the people who signed. A correction shows what was asked
 * for and what was decided. Neither screen offers a decision: the employee is not an approver here.
 */

function ApprovalSteps({ steps }) {
  if (steps.length === 0) return null

  return (
    <ul className="ess-steps">
      {steps.map((step) => (
        <li className={`ess-step ess-step--${step.state}`} key={step.key}>
          <span className="ess-step__marker" aria-hidden="true">
            {step.sequence}
          </span>
          <div>
            <p className="ess-step__name">{step.name ?? 'Approval step'}</p>
            <p className="ess-step__state">
              {step.label}
              {step.signatures === null ? '' : ` · ${step.signatures}`}
            </p>
          </div>
        </li>
      ))}
    </ul>
  )
}

function MyRequestDetailPage() {
  const { type, id } = useParams()
  const loader = useCallback(() => fetchRequest({ type, id }), [type, id])
  const { status, data, failure, reload } = useEssResource(loader)
  const detail = useMemo(() => describeRequestDetail(data), [data])

  const cancelCorrectionRequest = useEssAction(cancelCorrection)
  const withdrawLeave = useEssAction(withdrawRequest)
  const [notice, setNotice] = useState(null)

  const withdraw = async () => {
    setNotice(null)

    const result =
      detail.type === REQUEST_TYPE.LEAVE ? await withdrawLeave.run(id) : await cancelCorrectionRequest.run(id)

    if (result === null) return

    setNotice(
      detail.type === REQUEST_TYPE.LEAVE ? 'Your leave request was withdrawn.' : 'Your correction was withdrawn.',
    )
    reload()
  }

  const actionFailure = withdrawLeave.failure ?? cancelCorrectionRequest.failure
  const actionPending = withdrawLeave.pending || cancelCorrectionRequest.pending

  return (
    <div className="ess-page">
      <p className="ess-back">
        <Link to={ESS_ROUTES.REQUESTS}>Back to my requests</Link>
      </p>

      {status === ESS_STATUS.LOADING ? <EssLoading label="Loading this request" /> : null}

      {status === ESS_STATUS.ERROR && failure !== null ? (
        <EssFailure failure={failure} onRetry={reload} />
      ) : null}

      {status === ESS_STATUS.READY && detail !== null ? (
        <>
          <section className="panel ess-section ess-hero">
            <div>
              <p className="ess-hero__eyebrow">{detail.typeLabel}</p>
              <h2 className="ess-hero__name">{detail.title}</h2>
              {detail.lines.length > 0 ? (
                <p className="ess-hero__meta">{detail.lines.join(' · ')}</p>
              ) : null}
            </div>
            <StatusPill status={detail.status} label={detail.statusLabel} />
          </section>

          <section className="panel ess-section">
            <h2 className="panel__title">Details</h2>
            <DetailList rows={detail.rows} emptyLabel="This request carries no further detail." />

            {detail.approval !== null && detail.approval.stepName !== null ? (
              <p className="ess-request__approval">
                Waiting at {detail.approval.stepName}
                {detail.approval.progress === null ? '' : ` · ${detail.approval.progress}`}
              </p>
            ) : null}

            {actionFailure !== null ? (
              <p className="att-message att-message--error" role="alert">
                {actionFailure.message}
              </p>
            ) : null}
            {notice !== null ? (
              <p className="att-message att-message--ok" role="status">
                {notice}
              </p>
            ) : null}

            {detail.request.canWithdraw === true ? (
              <div className="ess-request__actions">
                <button type="button" className="ess-action" disabled={actionPending} onClick={withdraw}>
                  {actionPending ? 'Withdrawing…' : 'Withdraw this request'}
                </button>
              </div>
            ) : null}
          </section>

          {detail.approvalSteps.length > 0 ? (
            <section className="panel ess-section">
              <h2 className="panel__title">Approval progress</h2>
              <p className="panel__text">
                The steps this request has to pass. Names of the people who decide are not shown.
              </p>
              <ApprovalSteps steps={detail.approvalSteps} />
            </section>
          ) : null}

          {detail.days.length > 0 ? (
            <section className="panel ess-section">
              <h2 className="panel__title">Leave days</h2>
              <ul className="ess-request-list">
                {detail.days.map((day) => (
                  <li className="ess-day" key={day.key}>
                    <span className="ess-day__date">
                      {day.date}
                      {day.weekday === null ? '' : ` · ${day.weekday}`}
                    </span>
                    <span className="ess-day__meta">
                      {[day.amount, day.portion, day.isWorkingDay ? null : 'Non-working day']
                        .filter((part) => part !== null)
                        .join(' · ') || 'No amount recorded'}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {detail.history.length > 0 ? (
            <section className="panel ess-section">
              <h2 className="panel__title">Status history</h2>
              <ol className="ess-timeline">
                {detail.history.map((entry) => (
                  <li className="ess-timeline__item" key={entry.key}>
                    <p className="ess-timeline__label">
                      {entry.label ?? 'Status recorded'}
                      {entry.on === null ? '' : ` · ${entry.on}`}
                    </p>
                    {entry.note !== null ? <p className="ess-timeline__note">{entry.note}</p> : null}
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

export default MyRequestDetailPage
