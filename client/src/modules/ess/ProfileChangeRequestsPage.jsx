import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  fetchProfileChangeOptions,
  fetchProfileChangeRequests,
  submitProfileChangeRequest,
} from '../../api/ess.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import {
  PROFILE_CHANGE_STATUS_OPTIONS,
  describeProfileChangeFields,
  describeProfileChangeRequests,
} from '../../ess/profileChangeViewModel.js'
import { ESS_STATUS } from '../../ess/viewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { useSelfEmployment } from '../../hooks/useSelfEmployment.js'
import { EssFailure, EssLoading } from './EssStates.jsx'
import { StatusPill } from './AttendanceUi.jsx'

/**
 * Profile change requests (ESS-06).
 *
 * The employee may ask for a change to an allowlisted field and watch the answer. Every control is
 * built from `GET /ess/profile/change-requests/options`, so the screen cannot offer a field the
 * server would refuse, and a field with a request already waiting is shown as waiting instead of as
 * a second form — which is the same `409` the API would answer, said earlier.
 *
 * What is absent is the point: there is no control for a name, a job title, a department, a salary
 * or an employment status, because those are HR's to change and the allowlist does not contain
 * them.
 */

const EMPTY_FORM = Object.freeze({ fieldKey: '', proposedValue: '', reason: '' })

function validate(form) {
  const errors = {}

  if (form.fieldKey === '') errors.fieldKey = 'Choose the detail you want to change.'
  if (form.proposedValue.trim() === '' && form.fieldKey !== '') {
    // An empty value is only valid for a field that may be cleared; the server decides that, so the
    // screen asks for a value and lets the API answer with the field's own rule.
    errors.proposedValue = 'Enter the value you would like on record.'
  }
  if (form.reason.trim().length < 3) errors.reason = 'Say briefly why the change is needed.'

  return errors
}

function FieldCatalogue({ catalogue, form, errors, disabled, onChange }) {
  const selected = catalogue.groups
    .flatMap((group) => group.fields)
    .find((field) => field.fieldKey === form.fieldKey)

  return (
    <>
      <div className="att-form__row">
        <div className="att-form__field">
          <label htmlFor="pc-field">Detail to change</label>
          <select
            id="pc-field"
            value={form.fieldKey}
            onChange={onChange('fieldKey')}
            aria-invalid={errors.fieldKey ? 'true' : undefined}
            disabled={disabled}
          >
            <option value="">Choose a detail</option>
            {catalogue.groups.map((group) => (
              <optgroup key={group.id} label={group.label}>
                {group.fields.map((field) => (
                  <option key={field.fieldKey} value={field.fieldKey} disabled={!field.canRequest}>
                    {field.label}
                    {field.isPending ? ' — awaiting a decision' : ''}
                    {field.canRequest ? '' : field.isPending ? '' : ' — not available'}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {errors.fieldKey ? <p className="att-form__error">{errors.fieldKey}</p> : null}
        </div>

        <div className="att-form__field">
          <label htmlFor="pc-value">Value you would like on record</label>
          <input
            id="pc-value"
            type="text"
            maxLength={300}
            value={form.proposedValue}
            onChange={onChange('proposedValue')}
            aria-invalid={errors.proposedValue ? 'true' : undefined}
            disabled={disabled || selected === undefined}
          />
          {errors.proposedValue ? <p className="att-form__error">{errors.proposedValue}</p> : null}
          {selected === undefined ? null : (
            <p className="att-form__hint">Currently on record: {selected.currentValueLabel}</p>
          )}
        </div>
      </div>

      <div className="att-form__field">
        <label htmlFor="pc-reason">Why the change is needed</label>
        <textarea
          id="pc-reason"
          rows={3}
          maxLength={500}
          value={form.reason}
          onChange={onChange('reason')}
          aria-invalid={errors.reason ? 'true' : undefined}
          disabled={disabled}
        />
        {errors.reason ? <p className="att-form__error">{errors.reason}</p> : null}
      </div>
    </>
  )
}

function ProfileChangeForm({ catalogue, onSubmitted }) {
  const [form, setForm] = useState(EMPTY_FORM)
  const [errors, setErrors] = useState({})
  const [notice, setNotice] = useState(null)
  const submit = useEssAction(submitProfileChangeRequest)

  const onChange = (field) => (event) => {
    const { value } = event.target
    setForm((current) => ({ ...current, [field]: value }))
  }

  const onSubmit = async (event) => {
    event.preventDefault()
    setNotice(null)

    const found = validate(form)
    setErrors(found)
    if (Object.keys(found).length > 0) return

    const result = await submit.run({
      fieldKey: form.fieldKey,
      proposedValue: form.proposedValue,
      reason: form.reason.trim(),
    })
    if (result === null) return

    setForm(EMPTY_FORM)
    setNotice('Your change request was sent. Human Resources will review it.')
    onSubmitted()
  }

  return (
    <form className="att-form" onSubmit={onSubmit} noValidate>
      <FieldCatalogue
        catalogue={catalogue}
        form={form}
        errors={errors}
        disabled={submit.pending}
        onChange={onChange}
      />

      <p className="att-form__hint">
        A request is not an edit. Nothing changes on your record until Human Resources approves it,
        and only the details offered above can be requested.
      </p>

      <div className="att-form__actions">
        <button type="submit" className="ess-action ess-action--primary" disabled={submit.pending}>
          {submit.pending ? 'Sending…' : 'Send change request'}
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

function RequestList({ rows }) {
  if (rows.length === 0) {
    return <p className="ess-empty">You have sent no change requests in this view.</p>
  }

  return (
    <ul className="ess-document-list">
      {rows.map((row) => (
        <li className="ess-document" key={row.key}>
          <header className="ess-document__header">
            <div>
              <h3 className="ess-document__title">{row.fieldLabel}</h3>
              {row.submittedOn === null ? null : (
                <p className="ess-document__type">Sent {row.submittedOn}</p>
              )}
            </div>
            <StatusPill status={row.status.toLowerCase()} label={row.statusLabel} />
          </header>

          <dl className="ess-document__facts">
            <div>
              <dt>On record</dt>
              <dd>{row.currentValue}</dd>
            </div>
            <div>
              <dt>Requested</dt>
              <dd>{row.proposedValue}</dd>
            </div>
            {row.decidedOn === null ? null : (
              <div>
                <dt>Decided</dt>
                <dd>{row.decidedOn}</dd>
              </div>
            )}
            {row.appliedOn === null ? null : (
              <div>
                <dt>Applied</dt>
                <dd>{row.appliedOn}</dd>
              </div>
            )}
          </dl>

          <p className="ess-document__note">Reason given: {row.reason}</p>

          {row.decisionComment === null ? null : (
            <p className="ess-document__note">Reviewer note: {row.decisionComment}</p>
          )}
        </li>
      ))}
    </ul>
  )
}

function ProfileChangeRequestsPage() {
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)

  const optionsLoader = useCallback(() => fetchProfileChangeOptions(), [])
  const listLoader = useCallback(() => fetchProfileChangeRequests({ status, page }), [status, page])

  const options = useEssResource(optionsLoader)
  const list = useEssResource(listLoader)
  const employment = useSelfEmployment()

  const catalogue = useMemo(() => describeProfileChangeFields(options.data), [options.data])
  const requests = useMemo(() => describeProfileChangeRequests(list.data), [list.data])

  const reloadOptions = options.reload
  const reloadList = list.reload

  const reloadAll = useCallback(() => {
    reloadOptions()
    reloadList()
  }, [reloadOptions, reloadList])

  return (
    <div className="ess-page">
      <p className="ess-back">
        <Link to={ESS_ROUTES.PROFILE}>Back to my profile</Link>
      </p>

      <section className="panel ess-section">
        <h2 className="panel__title">Ask for a change</h2>
        <p className="panel__text">
          Contact details, your home address and your emergency contact can be requested here.
          Human Resources reviews each request; job details and employment information cannot be
          requested from this screen.
        </p>

        {employment.terminated ? (
          <p className="ess-empty">
            Your employment has ended, so no new change can be requested. Your history below stays
            visible.
          </p>
        ) : options.status === ESS_STATUS.ERROR && options.failure !== null ? (
          <EssFailure failure={options.failure} onRetry={options.reload} />
        ) : options.status === ESS_STATUS.READY && catalogue.any === 0 ? (
          <p className="ess-empty">There is nothing on your record that can be requested here.</p>
        ) : options.status === ESS_STATUS.READY ? (
          <ProfileChangeForm catalogue={catalogue} onSubmitted={reloadAll} />
        ) : (
          <EssLoading label="Loading the details you can change" />
        )}
      </section>

      <section className="panel ess-section">
        <h2 className="panel__title">My change requests</h2>

        <div className="att-filter">
          <div className="att-filter__field">
            <label htmlFor="pc-status">Status</label>
            <select
              id="pc-status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value)
                setPage(1)
              }}
            >
              {PROFILE_CHANGE_STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {list.status === ESS_STATUS.LOADING ? <EssLoading label="Loading your change requests" /> : null}

        {list.status === ESS_STATUS.ERROR && list.failure !== null ? (
          <EssFailure failure={list.failure} onRetry={list.reload} />
        ) : null}

        {list.status === ESS_STATUS.READY ? (
          <>
            <RequestList rows={requests.rows} />

            {requests.pagination.label === null ? null : (
              <nav className="ess-pagination" aria-label="Change request pages">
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

export default ProfileChangeRequestsPage
