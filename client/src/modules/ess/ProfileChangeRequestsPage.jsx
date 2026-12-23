import { useCallback, useMemo, useState } from 'react'
import {
  fetchProfileChangeOptions,
  fetchProfileChangeRequests,
  submitProfileChangeRequest,
} from '../../api/ess.js'
import {
  PROFILE_CHANGE_STATUS_OPTIONS,
  describeProfileChangeFields,
  describeProfileChangeRequests,
} from '../../ess/profileChangeViewModel.js'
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
import TextField from '../../components/ui/TextField.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { StatusPill } from './AttendanceUi.jsx'
import { EssEmpty, EssFailure, EssLoading } from './EssStates.jsx'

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
      <div className="ess-form__row">
        <Select
          label="Detail to change"
          value={form.fieldKey}
          onChange={onChange('fieldKey')}
          error={errors.fieldKey ?? null}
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
        </Select>

        <TextField
          label="Value you would like on record"
          maxLength={300}
          value={form.proposedValue}
          onChange={onChange('proposedValue')}
          error={errors.proposedValue ?? null}
          hint={
            selected === undefined ? null : `Currently on record: ${selected.currentValueLabel}`
          }
          disabled={disabled || selected === undefined}
        />
      </div>

      <Textarea
        label="Why the change is needed"
        rows={3}
        maxLength={500}
        value={form.reason}
        onChange={onChange('reason')}
        error={errors.reason ?? null}
        disabled={disabled}
      />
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
    <form className="ess-form" onSubmit={onSubmit} noValidate>
      <FieldCatalogue
        catalogue={catalogue}
        form={form}
        errors={errors}
        disabled={submit.pending}
        onChange={onChange}
      />

      <p className="org-page__hint">
        A request is not an edit. Nothing changes on your record until Human Resources approves it,
        and only the details offered above can be requested.
      </p>

      <div className="ess-form__actions">
        <Button type="submit" loading={submit.pending}>
          Send change request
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

const COLUMNS = Object.freeze([
  {
    key: 'field',
    header: 'Detail',
    width: '200px',
    render: (row) => (
      <span className="org-cell">
        {row.fieldLabel}
        <span className="org-cell__meta">
          {row.submittedOn === null ? 'Sent' : `Sent ${row.submittedOn}`}
        </span>
      </span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    width: '150px',
    render: (row) => <StatusPill status={row.status.toLowerCase()} label={row.statusLabel} />,
  },
  {
    key: 'values',
    header: 'On record / requested',
    render: (row) => (
      <span className="org-cell">
        Requested: {row.proposedValue}
        <span className="org-cell__meta">On record: {row.currentValue}</span>
      </span>
    ),
  },
  {
    key: 'decided',
    header: 'Decided / applied',
    width: '200px',
    render: (row) => (
      <span className="org-cell">
        {row.decidedOn ?? 'Not decided yet'}
        {row.appliedOn === null ? null : (
          <span className="org-cell__meta">Applied {row.appliedOn}</span>
        )}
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
])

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
    <div className="org-page">
      <Card
        title="Ask for a change"
        description="Contact details, your home address and your emergency contact can be requested here. Human Resources reviews each request; job details and employment information cannot be requested from this screen."
      >
        {employment.terminated ? (
          <InlineNotice tone="warning">
            Your employment has ended, so no new change can be requested. Your history below stays
            visible.
          </InlineNotice>
        ) : options.status === ESS_STATUS.ERROR && options.failure !== null ? (
          <EssFailure failure={options.failure} onRetry={options.reload} />
        ) : options.status === ESS_STATUS.READY && catalogue.any === 0 ? (
          <EssEmpty title="There is nothing on your record that can be requested here." />
        ) : options.status === ESS_STATUS.READY ? (
          <ProfileChangeForm catalogue={catalogue} onSubmitted={reloadAll} />
        ) : (
          <EssLoading label="Loading the details you can change" />
        )}
      </Card>

      <Card
        title="My change requests"
        description="Each request, the answer it received and whether it has been applied to your record."
        actions={
          <Select
            label="Status"
            labelHidden
            options={PROFILE_CHANGE_STATUS_OPTIONS}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value)
              setPage(1)
            }}
            className="ess-filter__field"
          />
        }
      >
        {list.status === ESS_STATUS.LOADING ? (
          <EssLoading label="Loading your change requests" />
        ) : null}

        {list.status === ESS_STATUS.ERROR && list.failure !== null ? (
          <EssFailure failure={list.failure} onRetry={list.reload} />
        ) : null}

        {list.status === ESS_STATUS.READY ? (
          <>
            <DataTable
              columns={COLUMNS}
              rows={requests.rows}
              rowKey="key"
              caption="The changes you have asked for, newest first."
              dense
              emptyState={
                <EssEmpty
                  variant="filtered"
                  title="No change requests in this view"
                  description="A request you send from the form above appears here with its decision."
                />
              }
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

export default ProfileChangeRequestsPage
