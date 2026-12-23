import { useState } from 'react'
import FormModal from '../../../components/records/FormModal.jsx'
import Select from '../../../components/ui/Select.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import Textarea from '../../../components/ui/Textarea.jsx'
import useMutation from '../../../hooks/useMutation.js'
import { adjustLeaveBalance, openLeaveBalance } from '../../../api/leaveAdmin.js'

/**
 * The two writes against a balance, as two dialogs that share a shape.
 *
 * Contract
 * - an **adjustment** is signed and needs a reason; an **opening balance** is not signed and takes a
 *   note. They are different routes because they are different events: one corrects a year in
 *   progress, the other seeds the year before anything has accrued.
 * - both carry an **operation key**, which is the ledger's idempotency key. The dialog draws one key
 *   when it opens and reuses it for every attempt, so a retried save replays instead of granting the
 *   days twice. A key generated per click — or regenerated after a validation failure — would defeat
 *   the mechanism the server offers.
 * - `days` is sent as a number. The server refuses zero on an adjustment, which is why the form says
 *   so before the request is made.
 */

function newOperationKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `leave-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
}

/** The year a correction normally belongs to: the one in progress. */
function currentYear() {
  return String(new Date().getFullYear())
}

function typeOptions(balances) {
  return balances
    .filter((row) => typeof row?.leaveType?.id === 'string')
    .map((row) => ({ value: row.leaveType.id, label: row.leaveType.name }))
}

function AdjustDialog({ employeeId, balances, onClose }) {
  const [values, setValues] = useState(() => ({
    leaveTypeId: balances[0]?.leaveType?.id ?? '',
    periodYear: currentYear(),
    days: '',
    reason: '',
  }))
  const [operationKey] = useState(newOperationKey)
  const [errors, setErrors] = useState({})

  const save = useMutation(adjustLeaveBalance, { invalidates: ['leave'], onSuccess: onClose })

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const submit = async () => {
    const found = {}
    const days = Number(values.days)

    if (values.leaveTypeId === '') found.leaveTypeId = 'Choose the leave type the days belong to.'
    if (!Number.isFinite(days) || days === 0) found.days = 'Give a non-zero number of days: positive grants, negative removes.'
    if (values.reason.trim().length < 10) found.reason = 'Say why, in at least 10 characters.'

    setErrors(found)
    if (Object.keys(found).length > 0) return

    await save.run({
      employeeId,
      leaveTypeId: values.leaveTypeId,
      periodYear: Number(values.periodYear),
      days,
      reason: values.reason.trim(),
      operationKey,
    })
  }

  const shown = { ...save.fieldErrors, ...errors }

  return (
    <FormModal
      open
      title="Adjust a balance"
      description="A signed correction to one year’s balance. The ledger keeps the entry, its reason and who recorded it."
      submitLabel="Record the adjustment"
      pending={save.pending}
      failure={save.failure}
      fieldErrors={save.fieldErrors}
      onSubmit={submit}
      onClose={onClose}
    >
      <Select
        label="Leave type"
        required
        options={typeOptions(balances)}
        placeholder="Choose a leave type"
        value={values.leaveTypeId}
        onChange={update('leaveTypeId')}
        error={shown.leaveTypeId ?? null}
        disabled={save.pending}
      />

      <div className="form-modal__row">
        <TextField
          label="Year"
          type="number"
          required
          min={2000}
          max={2100}
          value={values.periodYear}
          onChange={update('periodYear')}
          error={shown.periodYear ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Days"
          type="number"
          required
          step="0.01"
          min={-366}
          max={366}
          hint="Positive grants days, negative removes them."
          value={values.days}
          onChange={update('days')}
          error={shown.days ?? null}
          disabled={save.pending}
        />
      </div>

      <Textarea
        label="Reason"
        required
        rows={3}
        maxLength={500}
        hint="At least 10 characters. This is the audit trail, not a private note."
        value={values.reason}
        onChange={update('reason')}
        error={shown.reason ?? null}
        disabled={save.pending}
      />
    </FormModal>
  )
}

function OpeningDialog({ employeeId, balances, onClose }) {
  const [values, setValues] = useState(() => ({
    leaveTypeId: balances[0]?.leaveType?.id ?? '',
    periodYear: currentYear(),
    days: '',
    note: '',
  }))
  const [operationKey] = useState(newOperationKey)
  const [errors, setErrors] = useState({})

  const save = useMutation(openLeaveBalance, { invalidates: ['leave'], onSuccess: onClose })

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const submit = async () => {
    const found = {}
    const days = Number(values.days)

    if (values.leaveTypeId === '') found.leaveTypeId = 'Choose the leave type the opening balance belongs to.'
    if (!Number.isFinite(days) || days < 0) found.days = 'Give a number of days, zero or more.'

    setErrors(found)
    if (Object.keys(found).length > 0) return

    await save.run({
      employeeId,
      leaveTypeId: values.leaveTypeId,
      periodYear: Number(values.periodYear),
      days,
      note: values.note.trim() === '' ? undefined : values.note.trim(),
      operationKey,
    })
  }

  const shown = { ...save.fieldErrors, ...errors }

  return (
    <FormModal
      open
      title="Open a balance"
      description="The days an employee starts a year with, recorded before anything accrues."
      submitLabel="Record the opening balance"
      pending={save.pending}
      failure={save.failure}
      fieldErrors={save.fieldErrors}
      onSubmit={submit}
      onClose={onClose}
    >
      <Select
        label="Leave type"
        required
        options={typeOptions(balances)}
        placeholder="Choose a leave type"
        value={values.leaveTypeId}
        onChange={update('leaveTypeId')}
        error={shown.leaveTypeId ?? null}
        disabled={save.pending}
      />

      <div className="form-modal__row">
        <TextField
          label="Year"
          type="number"
          required
          min={2000}
          max={2100}
          value={values.periodYear}
          onChange={update('periodYear')}
          error={shown.periodYear ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Days"
          type="number"
          required
          step="0.01"
          min={0}
          max={366}
          value={values.days}
          onChange={update('days')}
          error={shown.days ?? null}
          disabled={save.pending}
        />
      </div>

      <Textarea
        label="Note"
        rows={3}
        maxLength={300}
        hint="Optional. Say where the figure comes from."
        value={values.note}
        onChange={update('note')}
        error={shown.note ?? null}
        disabled={save.pending}
      />
    </FormModal>
  )
}

export { AdjustDialog, OpeningDialog }

export default AdjustDialog
