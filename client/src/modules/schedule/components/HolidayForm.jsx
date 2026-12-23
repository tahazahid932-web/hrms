import { useState } from 'react'
import { createHoliday, updateHoliday } from '../../../api/schedule.js'
import FormModal from '../../../components/records/FormModal.jsx'
import Checkbox from '../../../components/ui/Checkbox.jsx'
import Select from '../../../components/ui/Select.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import { optionsFrom } from '../../../hooks/useReferenceOptions.js'
import {
  emptyHolidayValues,
  holidayPayload,
  holidayTypeOptions,
  holidayValuesFrom,
  localHolidayErrors,
} from '../viewModel.js'

/**
 * Add or edit one holiday.
 *
 * Contract
 * - props: `record` (a holiday to edit, or `null`), `branches`, `defaultBranchId`, `onClose`.
 * - a holiday is written through the **shift** permissions: there is no `holiday.*` code in the
 *   catalogue. The screen that opens this dialog is gated the same way, so the two cannot drift.
 * - `isRecurringAnnually` is offered and stored, and the hint says exactly what it does and does not
 *   do: attendance matches a holiday on its exact date, so a recurring holiday is a note for the
 *   person who provisions next year's calendar, not a rule the resolver applies.
 * - cancelling a holiday is `isActive: false` on this form and on the list. Nothing is deleted; a
 *   cancelled date stays in the calendar, struck through, with the reason visible in the list.
 */
function HolidayForm({ record = null, branches = [], defaultBranchId = '', onClose }) {
  const creating = record === null
  const [values, setValues] = useState(() =>
    creating ? emptyHolidayValues({ branchId: defaultBranchId }) : holidayValuesFrom(record),
  )
  const [errors, setErrors] = useState({})
  const { toast } = useToast()

  const save = useMutation(
    (body) => (creating ? createHoliday(body) : updateHoliday(record.id, body)),
    {
      invalidates: ['schedule', 'attendance'],
      onSuccess: () => {
        toast({ tone: 'success', message: creating ? 'The holiday was created.' : 'The holiday was saved.' })
        onClose()
      },
    },
  )

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const shown = { ...errors, ...save.fieldErrors }

  const submit = async () => {
    const local = localHolidayErrors(values)
    setErrors(local)
    if (Object.keys(local).length > 0) return

    await save.run(holidayPayload(values))
  }

  return (
    <FormModal
      open
      title={creating ? 'Add a holiday' : `Edit ${record.name}`}
      description={
        creating
          ? 'A date the organisation does not work. Attendance treats it as a holiday instead of an absence.'
          : 'Changing the date moves the holiday. Cancelling it is a switch on this form, not a deletion.'
      }
      submitLabel={creating ? 'Create holiday' : 'Save holiday'}
      pending={save.pending}
      failure={save.failure}
      fieldErrors={shown}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField
        label="Name"
        required
        maxLength={120}
        value={values.name}
        onChange={update('name')}
        error={shown.name ?? null}
        disabled={save.pending}
      />

      <div className="form-modal__row">
        <TextField
          label="Date"
          type="date"
          required
          value={values.holidayDate}
          onChange={update('holidayDate')}
          error={shown.holidayDate ?? null}
          disabled={save.pending}
        />
        <Select
          label="Type"
          required
          options={holidayTypeOptions()}
          value={values.holidayType}
          onChange={update('holidayType')}
          error={shown.holidayType ?? null}
          disabled={save.pending}
        />
      </div>

      <Select
        label="Applies to"
        options={[
          { value: '', label: 'Organisation-wide' },
          ...optionsFrom(branches, (row) => `${row.code} — ${row.name}`),
        ]}
        hint="A branch holiday applies to the people in that branch. Organisation-wide applies to everybody."
        value={values.branchId}
        onChange={update('branchId')}
        error={shown.branchId ?? null}
        disabled={save.pending}
      />

      <Checkbox
        label="Repeats every year"
        hint="Stored as a note for the next calendar. Attendance matches a holiday on its exact date, so this does not schedule the holiday in later years."
        checked={values.isRecurringAnnually}
        onChange={(event) =>
          setValues((current) => ({ ...current, isRecurringAnnually: event.target.checked }))
        }
        disabled={save.pending}
      />

      <Checkbox
        label={creating ? 'Active' : 'Still applies'}
        hint={
          creating
            ? 'An inactive holiday is kept as a note and is not treated as a holiday.'
            : 'Clearing this cancels the holiday: the date becomes an ordinary working day again.'
        }
        checked={values.isActive}
        onChange={(event) => setValues((current) => ({ ...current, isActive: event.target.checked }))}
        disabled={save.pending}
      />
    </FormModal>
  )
}

export default HolidayForm
