import { useCallback, useMemo, useState } from 'react'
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
import { ESS_STATUS } from '../../ess/viewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { useSelfEmployment } from '../../hooks/useSelfEmployment.js'
import DataTable from '../../components/data/DataTable.jsx'
import PaginationBar from '../../components/data/PaginationBar.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Select from '../../components/ui/Select.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { StatusPill } from './AttendanceUi.jsx'
import { EssEmpty, EssFailure, EssLoading } from './EssStates.jsx'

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
    <form className="ess-form" onSubmit={onSubmit} noValidate>
      <Select
        label="Approved leave to cancel"
        placeholder="Choose a leave"
        value={form.leaveApplicationId}
        onChange={onChange('leaveApplicationId')}
        error={errors.leaveApplicationId ?? null}
        disabled={submit.pending}
      >
        {eligible.rows.map((row) => (
          <option key={row.key} value={row.key} disabled={!row.canRequest}>
            {row.label}
            {row.days === null ? '' : ` (${row.days})`}
            {row.canRequest ? '' : row.pendingRequestId === null ? '' : ' — request waiting'}
          </option>
        ))}
      </Select>

      <Textarea
        label="Why it should be cancelled"
        rows={3}
        maxLength={eligible.limits.reasonMaxLength}
        value={form.reason}
        onChange={onChange('reason')}
        error={errors.reason ?? null}
        disabled={submit.pending}
      />

      <p className="org-page__hint">
        A request is not a cancellation. Your leave stays approved until Human Resources decides, and
        you can withdraw the request while it is waiting.
      </p>

      <div className="ess-form__actions">
        <Button type="submit" loading={submit.pending}>
          Send cancellation request
        </Button>
      </div>

      {submit.failure !== null ? (
        <InlineNotice tone="danger" attention>
          {submit.failure.message}
        </InlineNotice>
      ) : null}

      {notice !== null ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
    </form>
  )
}

/**
 * The requests the employee has sent, with the one action a waiting request allows.
 *
 * `onWithdraw` is the screen's own handler: the leave is untouched until a reviewer decides, and the
 * button is offered from the server's `canWithdraw` rather than from a rule repeated here.
 */
function CancellationTable({ rows, onWithdraw, withdrawing }) {
  const columns = [
    {
      key: 'leave',
      header: 'Leave',
      render: (row) => (
        <span className="org-cell">
          {row.leaveLabel}
          <span className="org-cell__meta">{row.dates ?? 'Dates not recorded'}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '150px',
      render: (row) => <StatusPill status={row.status.toLowerCase()} label={row.statusLabel} />,
    },
    { key: 'days', header: 'Days', width: '110px', render: (row) => row.days ?? '—' },
    {
      key: 'history',
      header: 'Sent / decided',
      width: '200px',
      render: (row) => (
        <span className="org-cell">
          {row.submittedOn ?? '—'}
          <span className="org-cell__meta">
            {[
              row.decidedOn === null ? null : `Decided ${row.decidedOn}`,
              row.withdrawnOn === null ? null : `Withdrawn ${row.withdrawnOn}`,
            ]
              .filter((part) => part !== null)
              .join(' · ') || 'Waiting for a decision'}
          </span>
        </span>
      ),
    },
    {
      key: 'notes',
      header: 'Reason / reviewer',
      render: (row) => (
        <span className="org-cell">
          {row.reason}
          {row.decisionComment === null ? null : (
            <span className="org-cell__meta">Reviewer note: {row.decisionComment}</span>
          )}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      width: '150px',
      render: (row) =>
        row.canWithdraw ? (
          <Button
            variant="secondary"
            size="sm"
            loading={withdrawing}
            onClick={() => onWithdraw(row.key)}
          >
            Withdraw request
          </Button>
        ) : null,
    },
  ]

  return (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey="key"
      caption="The cancellation requests you have sent, newest first."
      dense
      emptyState={
        <EssEmpty
          variant="filtered"
          title="No cancellation requests in this view"
          description="A request you send from the form above appears here with its decision."
        />
      }
    />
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
    <div className="org-page">
      <Card
        title="Ask to cancel an approved leave"
        description="Cancelling a leave that has already been approved is a decision for Human Resources. Send a request with a reason and it will be reviewed; your leave continues until then."
      >
        {employment.terminated ? (
          <InlineNotice tone="warning">
            Your employment has ended, so no new cancellation can be requested. Your history below
            stays visible.
          </InlineNotice>
        ) : eligible.status === ESS_STATUS.ERROR && eligible.failure !== null ? (
          <EssFailure failure={eligible.failure} onRetry={eligible.reload} />
        ) : eligible.status === ESS_STATUS.READY && choices.any === 0 ? (
          <EssEmpty title="You have no approved leave that can be cancelled right now." />
        ) : eligible.status === ESS_STATUS.READY ? (
          <CancellationForm eligible={choices} onSubmitted={reloadAll} />
        ) : (
          <EssLoading label="Loading the leave you can cancel" />
        )}
      </Card>

      <Card
        title="My cancellation requests"
        description="What you asked to cancel, and the decision each request received."
        actions={
          <Select
            label="Status"
            labelHidden
            options={CANCELLATION_STATUS_OPTIONS}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value)
              setPage(1)
            }}
            className="ess-filter__field"
          />
        }
      >
        {notice !== null ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

        {withdraw.failure !== null ? (
          <InlineNotice tone="danger" attention>
            {withdraw.failure.message}
          </InlineNotice>
        ) : null}

        {list.status === ESS_STATUS.LOADING ? (
          <EssLoading label="Loading your cancellation requests" />
        ) : null}

        {list.status === ESS_STATUS.ERROR && list.failure !== null ? (
          <EssFailure failure={list.failure} onRetry={list.reload} />
        ) : null}

        {list.status === ESS_STATUS.READY ? (
          <>
            <CancellationTable
              rows={requests.rows}
              onWithdraw={onWithdraw}
              withdrawing={withdraw.pending}
            />

            {requests.pagination.page === null ? null : (
              <PaginationBar pagination={requests.pagination} onPageChange={setPage} />
            )}
          </>
        ) : null}
      </Card>
    </div>
  )
}

export default LeaveCancellationPage
