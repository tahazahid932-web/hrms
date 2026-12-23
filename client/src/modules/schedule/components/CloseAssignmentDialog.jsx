import { useState } from 'react'
import { closeScheduleAssignment } from '../../../api/schedule.js'
import FormModal from '../../../components/records/FormModal.jsx'
import InlineNotice from '../../../components/ui/InlineNotice.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import { closeAssignmentErrors, closePayload } from '../viewModel.js'

/**
 * Set the last day of an assignment.
 *
 * Contract
 * - props: `assignment` (a described row from `describeAssignmentRow`), `onClose`.
 * - the only field the endpoint accepts is `effectiveTo`; everything else about an assignment is
 *   fixed when it is created. So this dialog can end an assignment, and cannot move one to another
 *   pattern — that is a close and a new assignment.
 * - an end date earlier than the start is refused locally with the server's wording. A later date is
 *   accepted, and the server will refuse it only if it would overlap the next assignment.
 * - an assignment that has already ended can be closed again to a different day. Re-opening one (an
 *   empty end date) is impossible: the field is required, so the dialog says so rather than offering
 *   a clear button that the server would reject.
 */
function CloseAssignmentDialog({ assignment, onClose }) {
  const [values, setValues] = useState(() => ({ effectiveTo: assignment?.effectiveTo ?? '' }))
  const [errors, setErrors] = useState({})
  const { toast } = useToast()

  const save = useMutation((body) => closeScheduleAssignment(assignment.id, body), {
    invalidates: ['schedule', 'attendance'],
    onSuccess: () => {
      toast({ tone: 'success', message: 'The assignment was closed.' })
      onClose()
    },
  })

  const shown = { ...errors, ...save.fieldErrors }

  const submit = async () => {
    const local = closeAssignmentErrors(values, assignment)
    setErrors(local)
    if (Object.keys(local).length > 0) return

    await save.run(closePayload(values))
  }

  return (
    <FormModal
      open
      title="Close the assignment"
      description={`${assignment?.scheduleLabel ?? 'This pattern'} has been in force since ${assignment?.fromLabel ?? 'its first day'}.`}
      submitLabel="Set the last day"
      pending={save.pending}
      failure={save.failure}
      fieldErrors={shown}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField
        label="Last day"
        type="date"
        required
        hint="The assignment covers this day. The employee has no schedule from the day after it."
        value={values.effectiveTo}
        onChange={(event) => setValues({ effectiveTo: event.target.value })}
        error={shown.effectiveTo ?? null}
        disabled={save.pending}
      />

      <InlineNotice tone="info" title="What closing does not do">
        <p>
          It does not delete the assignment, and it does not change any day already recorded. Days
          after the last one resolve as unscheduled, which is not an absence. To continue on another
          pattern, assign it from the day after this one.
        </p>
      </InlineNotice>

      {assignment?.isOpenEnded === false ? (
        <InlineNotice tone="warning" title="This assignment already has an end date">
          <p>
            Setting a date here replaces it. Clearing it is not possible: the endpoint requires a date,
            so an assignment is ended, never re-opened.
          </p>
        </InlineNotice>
      ) : null}
    </FormModal>
  )
}

export default CloseAssignmentDialog
