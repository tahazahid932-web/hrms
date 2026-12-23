import { useCallback, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { cancelCorrection } from '../../api/attendance.js'
import { fetchRequest } from '../../api/ess.js'
import { withdrawRequest } from '../../api/leave.js'
import { ESS_STATUS } from '../../ess/viewModel.js'
import { REQUEST_TYPE, describeRequestDetail } from '../../ess/requestsViewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import DataTable from '../../components/data/DataTable.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import { DetailList, EssEmpty, EssFailure, EssLoading } from './EssStates.jsx'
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

const DAY_COLUMNS = Object.freeze([
  {
    key: 'date',
    header: 'Date',
    width: '190px',
    render: (day) => (
      <span className="org-cell">
        {day.date}
        <span className="org-cell__meta">{day.weekday ?? '—'}</span>
      </span>
    ),
  },
  { key: 'amount', header: 'Amount', width: '130px', render: (day) => day.amount ?? 'No amount recorded' },
  { key: 'portion', header: 'Portion', width: '150px', render: (day) => day.portion ?? '—' },
  {
    key: 'workingDay',
    header: 'Day',
    width: '150px',
    render: (day) => (day.isWorkingDay ? 'Working day' : 'Non-working day'),
  },
])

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
    <div className="org-page">
      {status === ESS_STATUS.LOADING ? <EssLoading label="Loading this request" /> : null}

      {status === ESS_STATUS.ERROR && failure !== null ? (
        <EssFailure failure={failure} onRetry={reload} />
      ) : null}

      {status === ESS_STATUS.READY && detail !== null ? (
        <>
          <Card
            title={detail.title}
            description={detail.lines.join(' · ') || detail.typeLabel}
            actions={
              <>
                <StatusPill status={detail.status} label={detail.statusLabel} />
                {detail.request.canWithdraw === true ? (
                  <Button variant="secondary" size="sm" loading={actionPending} onClick={withdraw}>
                    Withdraw this request
                  </Button>
                ) : null}
              </>
            }
          >
            <DetailList rows={detail.rows} emptyLabel="This request carries no further detail." />

            {detail.approval !== null && detail.approval.stepName !== null ? (
              <p className="org-page__hint">
                Waiting at {detail.approval.stepName}
                {detail.approval.progress === null ? '' : ` · ${detail.approval.progress}`}
              </p>
            ) : null}

            {actionFailure !== null ? (
              <InlineNotice tone="danger" attention>
                {actionFailure.message}
              </InlineNotice>
            ) : null}
            {notice !== null ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
          </Card>

          {detail.approvalSteps.length > 0 ? (
            <Card
              title="Approval progress"
              description="The steps this request has to pass. Names of the people who decide are not shown."
            >
              <ApprovalSteps steps={detail.approvalSteps} />
            </Card>
          ) : null}

          {detail.days.length > 0 ? (
            <Card title="Leave days">
              <DataTable
                columns={DAY_COLUMNS}
                rows={detail.days}
                rowKey="key"
                caption="The days this application covers, as the server recorded them."
                dense
                emptyState={<EssEmpty title="No days are recorded for this request." />}
              />
            </Card>
          ) : null}

          {detail.history.length > 0 ? (
            <Card title="Status history">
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
            </Card>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

export default MyRequestDetailPage
