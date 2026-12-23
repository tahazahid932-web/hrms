import { useState } from 'react'
import { correctRecord } from '../../../api/attendanceAdmin.js'
import FormModal from '../../../components/records/FormModal.jsx'
import InlineNotice from '../../../components/ui/InlineNotice.jsx'
import Select from '../../../components/ui/Select.jsx'
import Textarea from '../../../components/ui/Textarea.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import { correctableStatusOptions, describeRecordRow, directCorrectionPayload } from '../viewModel.js'

/**
 * The direct administrative correction, as a dialog on one record.
 *
 * Contract
 * - `POST /attendance/:id/corrections` with `{ status?, firstClockInAt?, lastClockOutAt?, reason }`.
 *   At least one change, and the reason is required: it is the only explanation the audit trail
 *   keeps.
 * - **a blank field is not sent, and `null` is never sent.** The API refuses `null` on purpose, so
 *   that "this punch was never recorded" and "somebody erased this punch" stay two different facts.
 *   The two time inputs therefore start empty and say what the record currently holds, rather than
 *   being prefilled with a value the supervisor did not choose.
 * - the reason's bounds (10–500) and "at least one change" are checked here so the dialog can explain
 *   them under the field the server would have named; every rule is the server's, not a stricter one.
 * - a `403` here is the ordinary case of correcting your own record, which the API refuses; the
 *   server's sentence is shown as given and the dialog stays open, because closing it would hide the
 *   only useful thing the answer said.
 * - a success bumps `attendance`, so the record, the list, the report and the queue all reload.
 */
function DirectCorrectionDialog({ record, onClose }) {
  const { toast } = useToast()
  const [values, setValues] = useState({ status: '', checkIn: '', checkOut: '', reason: '' })
  const [errors, setErrors] = useState({})

  const row = describeRecordRow(record)

  const mutate = useMutation((payload) => correctRecord(record.id, payload), {
    invalidates: ['attendance'],
    onSuccess: () => {
      toast({ tone: 'success', message: 'The record was corrected. The reason is stored with the change.' })
      onClose()
    },
  })

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const shown = { ...errors, ...mutate.fieldErrors }

  const submit = async () => {
    const built = directCorrectionPayload(values)
    setErrors(built.errors)
    if (built.payload === null) return

    await mutate.run(built.payload)
  }

  return (
    <FormModal
      open
      title="Correct this record"
      description="An administrative correction overrides what the punches say. It is stored as an approved correction with your reason, and the day is marked corrected."
      submitLabel="Save correction"
      pending={mutate.pending}
      failure={mutate.failure}
      fieldErrors={mutate.fieldErrors}
      onSubmit={submit}
      onClose={onClose}
    >
      <InlineNotice tone="info" title={`${row?.date ?? 'This day'} · ${row?.statusLabel ?? 'No status'}`} className="form-modal__notice">
        <p>
          Scheduled {row?.scheduled ?? 'no shift'}
          {' · '}
          recorded in {row?.checkIn ?? '—'} and out {row?.checkOut ?? '—'}
          {row?.worked === null || row?.worked === undefined ? null : ` · ${row.worked} worked`}
        </p>
      </InlineNotice>

      <Select
        label="Status"
        options={[{ value: '', label: 'Leave the status as it is' }, ...correctableStatusOptions()]}
        hint="Leave this as it is unless the day's status is what was wrong. Absence, holiday and weekly off are not corrections."
        value={values.status}
        onChange={update('status')}
        error={shown.status ?? null}
        disabled={mutate.pending}
      />

      <div className="form-modal__row">
        <TextField
          label="First check-in"
          type="datetime-local"
          hint={`Recorded: ${row?.checkIn ?? 'no punch'}. Leave blank to keep it.`}
          value={values.checkIn}
          onChange={update('checkIn')}
          error={shown.firstClockInAt ?? null}
          disabled={mutate.pending}
        />
        <TextField
          label="Last check-out"
          type="datetime-local"
          hint={`Recorded: ${row?.checkOut ?? 'no punch'}. Leave blank to keep it.`}
          value={values.checkOut}
          onChange={update('checkOut')}
          error={shown.lastClockOutAt ?? null}
          disabled={mutate.pending}
        />
      </div>

      <Textarea
        label="Reason"
        required
        rows={3}
        maxLength={500}
        hint="Required, 10 to 500 characters. Stored on the correction and in the audit trail."
        value={values.reason}
        onChange={update('reason')}
        error={shown.reason ?? null}
        disabled={mutate.pending}
      />
    </FormModal>
  )
}

export default DirectCorrectionDialog
