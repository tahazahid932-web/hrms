import { useState } from 'react'
import { createShift, updateShift } from '../../../api/schedule.js'
import FormModal from '../../../components/records/FormModal.jsx'
import Checkbox from '../../../components/ui/Checkbox.jsx'
import InlineNotice from '../../../components/ui/InlineNotice.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import {
  crossesMidnightFrom,
  describeWindow,
  emptyShiftValues,
  expectedLabelOf,
  expectedMinutesOf,
  localShiftErrors,
  mapShiftFieldErrors,
  shiftPayload,
  shiftValuesFrom,
} from '../viewModel.js'

/**
 * Add or edit one shift.
 *
 * Contract
 * - props: `record` (a shift to edit, or `null` to create), `onClose`.
 * - `crossesMidnight` is not a field. The server refuses a body whose flag disagrees with its two
 *   times, so the form derives the flag and says what it derived under the times: "ends the next
 *   day", with the expected length beside it. A third control could only contradict the other two.
 * - the expected minutes shown are the window minus the break, which is the formula attendance uses
 *   for a day's expectation. The number in the dialog and the number in a report therefore come from
 *   the same rule.
 * - the server's per-field messages are shown under the field they name. A message that names
 *   `crossesMidnight` — only possible when an older record's stored flag disagreed with its times —
 *   is shown as a notice beside the derived sentence, because there is no control to put it under.
 */
function ShiftForm({ record = null, onClose }) {
  const creating = record === null
  const [values, setValues] = useState(() => (creating ? emptyShiftValues() : shiftValuesFrom(record)))
  const [errors, setErrors] = useState({})
  const { toast } = useToast()

  const save = useMutation(
    (body) => (creating ? createShift(body) : updateShift(record.id, body)),
    {
      invalidates: ['schedule', 'attendance'],
      onSuccess: () => {
        toast({ tone: 'success', message: creating ? 'The shift was created.' : 'The shift was saved.' })
        onClose()
      },
    },
  )

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const crossesMidnight = crossesMidnightFrom(values.startTime, values.endTime)
  const window = describeWindow(values.startTime, values.endTime, crossesMidnight)
  const expected = expectedMinutesOf({
    startTime: values.startTime,
    endTime: values.endTime,
    crossesMidnight: crossesMidnight === true,
    breakMinutes: Number(values.breakMinutes) || 0,
  })

  const mapped = mapShiftFieldErrors(save.fieldErrors)
  const shown = { ...errors, ...mapped.fields }

  const submit = async () => {
    const local = localShiftErrors(values)
    setErrors(local)
    if (Object.keys(local).length > 0) return

    await save.run(shiftPayload(values))
  }

  return (
    <FormModal
      open
      title={creating ? 'Add a shift' : `Edit ${record.code}`}
      description={
        creating
          ? 'A shift is a window of the day. Attendance measures lateness, an early departure and a half day against it.'
          : 'Editing a shift changes what attendance expects from every day that uses it, including days already recorded.'
      }
      submitLabel={creating ? 'Create shift' : 'Save shift'}
      pending={save.pending}
      failure={save.failure}
      fieldErrors={shown}
      onSubmit={submit}
      onClose={onClose}
    >
      <div className="form-modal__row">
        <TextField
          label="Code"
          required
          maxLength={24}
          hint="Short and unique, for example DAY or NIGHT."
          value={values.code}
          onChange={update('code')}
          error={shown.code ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Name"
          required
          maxLength={80}
          value={values.name}
          onChange={update('name')}
          error={shown.name ?? null}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <TextField
          label="Starts"
          type="time"
          required
          value={values.startTime}
          onChange={update('startTime')}
          error={shown.startTime ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Ends"
          type="time"
          required
          value={values.endTime}
          onChange={update('endTime')}
          error={shown.endTime ?? null}
          disabled={save.pending}
        />
      </div>

      <p className="sch-derived">
        {window.start === null || window.end === null ? (
          'Choose both times to see the window.'
        ) : (
          <>
            <span className="sch-derived__window">{window.text}</span>
            <span className="sch-derived__note">
              {window.overnight ? 'Ends the next day' : 'Starts and ends on the same day'}
              {expected === null ? '' : ` · ${expectedLabelOf(expected)} expected`}
            </span>
          </>
        )}
      </p>

      {expected !== null && expected < 0 ? (
        <InlineNotice tone="warning" title="The break is longer than the window" className="form-modal__notice">
          <p>
            Attendance subtracts the break from the window, so this shift would expect {Math.abs(expected)}{' '}
            minutes less than nothing. Shorten the break or widen the window; both numbers are legal on
            their own, which is why nothing refuses this for you.
          </p>
        </InlineNotice>
      ) : null}

      {mapped.window !== null ? (
        <InlineNotice tone="warning" title="The stored window and its midnight flag disagree" className="form-modal__notice">
          <p>
            This shift was saved with a flag that does not match its times. Setting both times here writes the
            correct flag with them. The server said: {mapped.window}
          </p>
        </InlineNotice>
      ) : null}

      <div className="form-modal__row">
        <TextField
          label="Unpaid break (minutes)"
          type="number"
          min="0"
          max="480"
          step="1"
          hint="Deducted from the window when attendance computes a day."
          value={values.breakMinutes}
          onChange={update('breakMinutes')}
          error={shown.breakMinutes ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Grace (minutes)"
          type="number"
          min="0"
          max="120"
          step="1"
          hint="How late a punch may be before it counts as late."
          value={values.graceMinutes}
          onChange={update('graceMinutes')}
          error={shown.graceMinutes ?? null}
          disabled={save.pending}
        />
      </div>

      <Checkbox
        label="Active"
        hint="An inactive shift is not offered to a weekly pattern, and the days that name it stop being scheduled."
        checked={values.isActive}
        onChange={(event) => setValues((current) => ({ ...current, isActive: event.target.checked }))}
        disabled={save.pending}
      />
    </FormModal>
  )
}

export default ShiftForm
