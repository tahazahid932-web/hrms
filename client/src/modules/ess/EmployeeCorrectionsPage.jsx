import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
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
import { ESS_ROUTES } from '../../ess/paths.js'
import { ESS_STATUS } from '../../ess/viewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { useSelfEmployment } from '../../hooks/useSelfEmployment.js'
import { EssFailure, EssLoading } from './EssStates.jsx'
import { StatusPill } from './AttendanceUi.jsx'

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

function CorrectionForm({ onSubmitted }) {
  const [form, setForm] = useState(() => ({ ...EMPTY_FORM, workDate: todayIsoDate() }))
  const [errors, setErrors] = useState({})
  const submit = useEssAction(requestCorrection)
  const [notice, setNotice] = useState(null)

  const update = (field) => (event) => {
    const { value } = event.target
    setForm((current) => ({ ...current, [field]: value }))
  }

  const onSubmit = async (event) => {
    event.preventDefault()
    setNotice(null)

    const built = buildCorrectionPayload(form)
    setErrors(built.errors)
    if (built.payload === null) return

    const result = await submit.run(built.payload)
    if (result === null) return

    setForm({ ...EMPTY_FORM, workDate: form.workDate })
    setNotice('Your correction request was sent for approval.')
    onSubmitted()
  }

  return (
    <form className="att-form" onSubmit={onSubmit} noValidate>
      <div className="att-form__row">
        <div className="att-form__field">
          <label htmlFor="corr-date">Date</label>
          <input
            id="corr-date"
            type="date"
            value={form.workDate}
            onChange={update('workDate')}
            aria-invalid={errors.workDate ? 'true' : undefined}
            disabled={submit.pending}
          />
          {errors.workDate ? <p className="att-form__error">{errors.workDate}</p> : null}
        </div>

        <div className="att-form__field">
          <label htmlFor="corr-status">Correct status</label>
          <select
            id="corr-status"
            value={form.requestedStatus}
            onChange={update('requestedStatus')}
            aria-invalid={errors.requestedStatus ? 'true' : undefined}
            disabled={submit.pending}
          >
            <option value="">No status change</option>
            {CORRECTABLE_STATUSES.map((status) => (
              <option key={status} value={status}>
                {ATTENDANCE_STATUS_LABELS[status]}
              </option>
            ))}
          </select>
          {errors.requestedStatus ? <p className="att-form__error">{errors.requestedStatus}</p> : null}
        </div>
      </div>

      <div className="att-form__row">
        <div className="att-form__field">
          <label htmlFor="corr-in">Check in (optional)</label>
          <input
            id="corr-in"
            type="time"
            value={form.checkIn}
            onChange={update('checkIn')}
            aria-invalid={errors.checkIn ? 'true' : undefined}
            disabled={submit.pending}
          />
          {errors.checkIn ? <p className="att-form__error">{errors.checkIn}</p> : null}
        </div>

        <div className="att-form__field">
          <label htmlFor="corr-out">Check out (optional)</label>
          <input
            id="corr-out"
            type="time"
            value={form.checkOut}
            onChange={update('checkOut')}
            aria-invalid={errors.checkOut ? 'true' : undefined}
            disabled={submit.pending}
          />
          {errors.checkOut ? <p className="att-form__error">{errors.checkOut}</p> : null}
        </div>
      </div>

      <div className="att-form__field">
        <label htmlFor="corr-reason">Reason</label>
        <textarea
          id="corr-reason"
          rows={3}
          maxLength={500}
          value={form.reason}
          onChange={update('reason')}
          aria-invalid={errors.reason ? 'true' : undefined}
          disabled={submit.pending}
        />
        {errors.reason ? <p className="att-form__error">{errors.reason}</p> : null}
      </div>

      <p className="att-form__hint">
        A correction is a request, not an edit: nothing changes until an approver decides. The day
        must already have an attendance record.
      </p>

      <div className="att-form__actions">
        <button type="submit" className="ess-action ess-action--primary" disabled={submit.pending}>
          {submit.pending ? 'Sending…' : 'Send correction request'}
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

function CorrectionList({ rows, onCancelled, readOnly = false }) {
  const cancel = useEssAction(cancelCorrection)
  const [notice, setNotice] = useState(null)

  if (rows.length === 0) {
    return <p className="ess-empty">You have no correction requests in this view.</p>
  }

  const runCancel = async (id) => {
    setNotice(null)
    const result = await cancel.run(id)
    if (result === null) return

    setNotice('Your request was withdrawn.')
    onCancelled()
  }

  return (
    <>
      {cancel.failure !== null ? (
        <p className="att-message att-message--error" role="alert">
          {cancel.failure.message}
        </p>
      ) : null}
      {notice !== null ? (
        <p className="att-message att-message--ok" role="status">
          {notice}
        </p>
      ) : null}

      <ul className="att-corrections">
        {rows.map((row) => (
          <li className="att-correction" key={row.key}>
            <header className="att-correction__header">
              <div>
                <h3 className="att-correction__date">
                  {row.date ?? 'Date not recorded'}
                  {row.weekday !== null ? ` · ${row.weekday}` : ''}
                </h3>
                {row.recordStatusLabel !== null ? (
                  <p className="att-correction__meta">Recorded as {row.recordStatusLabel}</p>
                ) : null}
              </div>
              <StatusPill status={row.status} label={row.statusLabel} />
            </header>

            {row.requested.length > 0 ? (
              <ul className="att-correction__requested">
                {row.requested.map((change) => (
                  <li key={change}>{change}</li>
                ))}
              </ul>
            ) : null}

            {row.reason !== null ? <p className="att-correction__reason">{row.reason}</p> : null}

            <dl className="att-correction__decided">
              {row.createdAt !== null ? (
                <div>
                  <dt>Requested</dt>
                  <dd>{row.createdAt}</dd>
                </div>
              ) : null}
              {row.decidedOn !== null ? (
                <div>
                  <dt>Decided</dt>
                  <dd>{row.decidedOn}</dd>
                </div>
              ) : null}
              {row.appliedOn !== null ? (
                <div>
                  <dt>Applied</dt>
                  <dd>{row.appliedOn}</dd>
                </div>
              ) : null}
            </dl>

            {row.reviewComment !== null ? (
              <p className="att-correction__comment">Approver comment: {row.reviewComment}</p>
            ) : null}

            {row.canCancel && !readOnly ? (
              <button
                type="button"
                className="ess-action"
                disabled={cancel.pending}
                onClick={() => runCancel(row.id)}
              >
                {cancel.pending ? 'Withdrawing…' : 'Withdraw request'}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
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
  const loader = useCallback(() => fetchCorrections({ status }), [status])
  const { status: loadStatus, data, failure, reload } = useEssResource(loader)
  const employment = useSelfEmployment()
  const rows = useMemo(() => describeCorrections(data), [data])

  return (
    <div className="ess-page">
      <p className="ess-back">
        <Link to={ESS_ROUTES.ATTENDANCE}>Back to my attendance</Link>
      </p>

      <section className="panel ess-section">
        <h2 className="panel__title">Request a correction</h2>
        <p className="panel__text">
          Ask for a wrong or missing punch to be corrected. An approver decides; you cannot change
          the record yourself.
        </p>
        {employment.terminated ? (
          <p className="ess-empty">
            Your employment has ended, so no new correction can be requested and a pending one
            cannot be withdrawn. Your history below stays visible.
          </p>
        ) : (
          <CorrectionForm onSubmitted={reload} />
        )}
      </section>

      <section className="panel ess-section">
        <h2 className="panel__title">My requests</h2>

        <div className="att-filter">
          <div className="att-filter__field">
            <label htmlFor="corr-filter">Show</label>
            <select
              id="corr-filter"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              {STATUS_FILTERS.map((filter) => (
                <option key={filter.value} value={filter.value}>
                  {filter.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loadStatus === ESS_STATUS.LOADING ? <EssLoading label="Loading your correction requests" /> : null}

        {loadStatus === ESS_STATUS.ERROR && failure !== null ? (
          <EssFailure failure={failure} onRetry={reload} />
        ) : null}

        {loadStatus === ESS_STATUS.READY ? (
          <CorrectionList rows={rows} onCancelled={reload} readOnly={employment.terminated} />
        ) : null}
      </section>
    </div>
  )
}

export default EmployeeCorrectionsPage
