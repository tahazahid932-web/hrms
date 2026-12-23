import { useCallback, useMemo, useState } from 'react'
import {
  cancelCorrection,
  fetchCorrections,
  requestCorrection,
} from '../../api/attendance.js'
import {
  ATTENDANCE_STATUS_LABELS,
  CORRECTABLE_STATUSES,
  buildCorrectionPayload,
  describeCorrections,
  todayIsoDate,
} from '../../ess/attendanceViewModel.js'
import { ESS_STATUS } from '../../ess/viewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { useSelfEmployment } from '../../hooks/useSelfEmployment.js'
import DataTable from '../../components/data/DataTable.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Select from '../../components/ui/Select.jsx'
import TextField from '../../components/ui/TextField.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { StatusPill } from './AttendanceUi.jsx'
import { EssEmpty, EssFailure, EssLoading } from './EssStates.jsx'

const EMPTY_FORM = Object.freeze({
  workDate: '',
  requestedStatus: '',
  checkIn: '',
  checkOut: '',
  reason: '',
})

const STATUS_FILTERS = Object.freeze([
  { value: '', label: 'All requests' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'CANCELLED', label: 'Cancelled' },
])

const STATUS_CHOICES = Object.freeze([
  { value: '', label: 'No status change' },
  ...CORRECTABLE_STATUSES.map((status) => ({ value: status, label: ATTENDANCE_STATUS_LABELS[status] })),
])

function CorrectionForm({ onSubmitted, notice }) {
  const [form, setForm] = useState(() => ({ ...EMPTY_FORM, workDate: todayIsoDate() }))
  const [errors, setErrors] = useState({})
  const submit = useEssAction(requestCorrection)

  const update = (field) => (event) => {
    const { value } = event.target
    setForm((current) => ({ ...current, [field]: value }))
  }

  const onSubmit = async (event) => {
    event.preventDefault()

    const built = buildCorrectionPayload(form)
    setErrors(built.errors)
    if (built.payload === null) return

    const result = await submit.run(built.payload)
    if (result === null) return

    setForm({ ...EMPTY_FORM, workDate: form.workDate })
    onSubmitted('Your correction request was sent for approval.')
  }

  return (
    <form className="ess-form" onSubmit={onSubmit} noValidate>
      <div className="ess-form__row">
        <TextField
          label="Date"
          type="date"
          value={form.workDate}
          onChange={update('workDate')}
          error={errors.workDate ?? null}
          disabled={submit.pending}
        />
        <Select
          label="Correct status"
          options={STATUS_CHOICES}
          value={form.requestedStatus}
          onChange={update('requestedStatus')}
          error={errors.requestedStatus ?? null}
          disabled={submit.pending}
        />
      </div>

      <div className="ess-form__row">
        <TextField
          label="Check in (optional)"
          type="time"
          value={form.checkIn}
          onChange={update('checkIn')}
          error={errors.checkIn ?? null}
          disabled={submit.pending}
        />
        <TextField
          label="Check out (optional)"
          type="time"
          value={form.checkOut}
          onChange={update('checkOut')}
          error={errors.checkOut ?? null}
          disabled={submit.pending}
        />
      </div>

      <Textarea
        label="Reason"
        rows={3}
        maxLength={500}
        value={form.reason}
        onChange={update('reason')}
        error={errors.reason ?? null}
        disabled={submit.pending}
      />

      <p className="org-page__hint">
        A correction is a request, not an edit: nothing changes until an approver decides. The day
        must already have an attendance record.
      </p>

      <div className="ess-form__actions">
        <Button type="submit" loading={submit.pending}>
          Send correction request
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

function CorrectionTable({ rows, onCancelled, readOnly = false }) {
  const cancel = useEssAction(cancelCorrection)

  const runCancel = async (id) => {
    const result = await cancel.run(id)
    if (result === null) return

    onCancelled('Your request was withdrawn.')
  }

  const columns = [
    {
      key: 'date',
      header: 'Date',
      width: '170px',
      render: (row) => (
        <span className="org-cell">
          {row.date ?? 'Date not recorded'}
          <span className="org-cell__meta">{row.weekday ?? '—'}</span>
        </span>
      ),
    },
    {
      key: 'record',
      header: 'Recorded as',
      width: '150px',
      render: (row) => row.recordStatusLabel ?? '—',
    },
    {
      key: 'requested',
      header: 'Requested',
      render: (row) =>
        row.requested.length === 0 ? (
          '—'
        ) : (
          <span className="org-cell">
            {row.requested.join(' · ')}
            {row.reason !== null ? <span className="org-cell__meta">{row.reason}</span> : null}
          </span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '170px',
      render: (row) => (
        <span className="org-cell">
          <StatusPill status={row.status} label={row.statusLabel} />
          {row.reviewComment !== null ? (
            <span className="org-cell__meta">Approver: {row.reviewComment}</span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'dates',
      header: 'Requested / decided',
      width: '190px',
      render: (row) => (
        <span className="org-cell">
          {row.createdAt ?? '—'}
          <span className="org-cell__meta">
            {[
              row.decidedOn === null ? null : `Decided ${row.decidedOn}`,
              row.appliedOn === null ? null : `Applied ${row.appliedOn}`,
            ]
              .filter((part) => part !== null)
              .join(' · ') || 'Not decided yet'}
          </span>
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      width: '150px',
      render: (row) =>
        row.canCancel && !readOnly ? (
          <Button
            variant="secondary"
            size="sm"
            loading={cancel.pending}
            onClick={() => runCancel(row.id)}
          >
            Withdraw request
          </Button>
        ) : null,
    },
  ]

  return (
    <>
      {cancel.failure !== null ? (
        <InlineNotice tone="danger" attention>
          {cancel.failure.message}
        </InlineNotice>
      ) : null}
      <DataTable
        columns={columns}
        rows={rows}
        rowKey="key"
        caption="Correction requests you have sent, newest first."
        dense
        emptyState={
          <EssEmpty
            variant="filtered"
            title="No correction requests in this view"
            description="A request you send appears here with the decision it receives."
          />
        }
      />
    </>
  )
}

/**
 * Attendance corrections.
 *
 * The employee can ask for a change and withdraw a pending request. There is no control that
 * edits a record, approves anything or names an approver, because no route allows any of them.
 */
function EmployeeCorrectionsPage() {
  const [status, setStatus] = useState('')
  // One notice at a time, held here because a write reloads the list around it: `where` decides
  // which card prints it, so a confirmation cannot outlive the action it describes.
  const [notice, setNotice] = useState(null)
  const loader = useCallback(() => fetchCorrections({ status }), [status])
  const { status: loadStatus, data, failure, reload } = useEssResource(loader)
  const employment = useSelfEmployment()
  const rows = useMemo(() => describeCorrections(data), [data])

  return (
    <div className="org-page">
      <Card
        title="Request a correction"
        description="Ask for a wrong or missing punch to be corrected. An approver decides; you cannot change the record yourself."
      >
        {employment.terminated ? (
          <InlineNotice tone="warning">
            Your employment has ended, so no new correction can be requested and a pending one
            cannot be withdrawn. Your history below stays visible.
          </InlineNotice>
        ) : (
          <CorrectionForm
            notice={notice?.where === 'form' ? notice.message : null}
            onSubmitted={(message) => {
              setNotice({ where: 'form', message })
              reload()
            }}
          />
        )}
      </Card>

      <Card
        title="My requests"
        description="Everything you have asked for, with the answer each request received."
        actions={
          <Select
            label="Show"
            labelHidden
            options={STATUS_FILTERS}
            value={status}
            onChange={(event) => {
              setNotice(null)
              setStatus(event.target.value)
            }}
            className="ess-filter__field"
          />
        }
      >
        {loadStatus === ESS_STATUS.LOADING ? (
          <EssLoading label="Loading your correction requests" />
        ) : null}

        {loadStatus === ESS_STATUS.ERROR && failure !== null ? (
          <EssFailure failure={failure} onRetry={reload} />
        ) : null}

        {notice?.where === 'list' ? (
          <InlineNotice tone="success">{notice.message}</InlineNotice>
        ) : null}

        {loadStatus === ESS_STATUS.READY ? (
          <CorrectionTable
            rows={rows}
            onCancelled={(message) => {
              setNotice({ where: 'list', message })
              reload()
            }}
            readOnly={employment.terminated}
          />
        ) : null}
      </Card>
    </div>
  )
}

export default EmployeeCorrectionsPage
