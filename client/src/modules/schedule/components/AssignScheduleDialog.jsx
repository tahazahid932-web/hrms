import { useState } from 'react'
import { createScheduleAssignment } from '../../../api/schedule.js'
import FormModal from '../../../components/records/FormModal.jsx'
import InlineNotice from '../../../components/ui/InlineNotice.jsx'
import Select from '../../../components/ui/Select.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import {
  assignmentPayload,
  emptyAssignmentValues,
  localAssignmentErrors,
  scheduleOptions,
} from '../viewModel.js'

/**
 * Put one employee on a weekly pattern, from a date.
 *
 * Contract
 * - props: `employee` (the directory row, or `null` when the name is unknown), `schedules` (the
 *   work-schedule reference rows), `current` (the assignment in force, or `null`), `onClose`.
 * - the body is `{ employeeId, workScheduleId, effectiveFrom, effectiveTo? }`, and it is the only
 *   shape the endpoint takes. The employee is fixed by the screen: an assignment is per employee, and
 *   there is no bulk or roster write to aim at.
 * - an overlap is refused by the server with the start date of the assignment it clashes with, and
 *   the message is shown under `effectiveFrom`. The honest workflow is therefore visible in the
 *   dialog: set the last day of the current assignment, then create the next one from the day after.
 *   This client does not offer that as one button, because the API has no transaction for it.
 * - the pattern picker offers active patterns only: the service refuses an assignment that names an
 *   inactive one.
 */
function AssignScheduleDialog({ employee = null, schedules = [], current = null, onClose }) {
  const [values, setValues] = useState(() =>
    emptyAssignmentValues({
      employeeId: employee?.id ?? '',
      workScheduleId: current?.scheduleId ?? '',
    }),
  )
  const [errors, setErrors] = useState({})
  const { toast } = useToast()

  const save = useMutation((body) => createScheduleAssignment(body), {
    invalidates: ['schedule', 'attendance'],
    onSuccess: () => {
      toast({ tone: 'success', message: 'The schedule was assigned.' })
      onClose()
    },
  })

  const choices = scheduleOptions(schedules)
  const shown = { ...errors, ...save.fieldErrors }

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current_) => ({ ...current_, [field]: value }))
  }

  const submit = async () => {
    const local = localAssignmentErrors(values)
    setErrors(local)
    if (Object.keys(local).length > 0) return

    await save.run(assignmentPayload(values))
  }

  const name = employee === null ? 'this employee' : [employee.firstName, employee.lastName].filter(Boolean).join(' ')

  return (
    <FormModal
      open
      title={`Assign a schedule${employee === null ? '' : ` — ${name}`}`}
      description="An assignment runs from its first day until it is closed. Two assignments cannot cover the same day."
      submitLabel="Assign schedule"
      pending={save.pending}
      failure={save.failure}
      fieldErrors={shown}
      onSubmit={submit}
      onClose={onClose}
    >
      {current === null ? null : (
        <InlineNotice tone="info" title="An assignment is already in force" className="form-modal__notice">
          <p>
            {current.scheduleLabel} runs from {current.fromLabel} and{' '}
            {current.isOpenEnded ? 'has no end date' : `ends on ${current.toLabel}`}. A new assignment that starts
            on or before that last day is refused. Close the current one first, then assign the next from the day
            after.
          </p>
        </InlineNotice>
      )}

      <Select
        label="Work schedule"
        required
        options={choices}
        placeholder={choices.length === 0 ? 'No active schedule exists' : 'Choose a pattern'}
        hint="Only active patterns can be assigned."
        value={values.workScheduleId}
        onChange={update('workScheduleId')}
        error={shown.workScheduleId ?? null}
        disabled={save.pending || choices.length === 0}
      />

      <div className="form-modal__row">
        <TextField
          label="First day"
          type="date"
          required
          value={values.effectiveFrom}
          onChange={update('effectiveFrom')}
          error={shown.effectiveFrom ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Last day"
          type="date"
          hint="Leave empty to keep the assignment open-ended."
          value={values.effectiveTo}
          onChange={update('effectiveTo')}
          error={shown.effectiveTo ?? null}
          disabled={save.pending}
        />
      </div>

      {employee === null ? (
        <InlineNotice tone="warning" title="The employee is not in the directory your account can read">
          <p>
            The assignment would still name this person, but the screen cannot show their name or
            employment state. Choose them from the directory to see what the assignment does.
          </p>
        </InlineNotice>
      ) : null}
    </FormModal>
  )
}

export default AssignScheduleDialog
