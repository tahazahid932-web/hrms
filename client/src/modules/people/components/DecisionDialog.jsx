import { useState } from 'react'
import FormModal from '../../../components/records/FormModal.jsx'
import Textarea from '../../../components/ui/Textarea.jsx'
import useMutation from '../../../hooks/useMutation.js'
import { approveProfileChangeRequest, rejectProfileChangeRequest } from '../../../api/people.js'

/**
 * One decision on one profile change request.
 *
 * Contract
 * - approving writes the proposed value onto the employee record, inside the server's transaction:
 *   the field's own rule is re-validated there, and a change that needs an address or emergency
 *   contact row the employee does not have is refused with a `409` instead of creating one.
 * - rejecting leaves the record as it is. The employee asked for the change, so a reason is worth
 *   having but is not required — the request already failed on its own terms.
 * - `comment` is the only field a decision may carry (500 characters, non-empty when sent). A blank
 *   box is omitted from the body rather than sent as an empty string, which the server would refuse.
 * - the decision is `employee.update`, the same grant the employee record itself needs, and a
 *   reviewer cannot decide a request on their own record: the server answers `403` and this dialog
 *   shows the refusal instead of pretending otherwise.
 */
const DECISION_COPY = Object.freeze({
  approve: {
    title: 'Apply this change?',
    intro:
      'This writes the proposed value onto the employee record. The field’s own rule is checked again at that moment, and the employee is notified.',
    submitLabel: 'Apply the change',
    action: approveProfileChangeRequest,
    label: 'Comment (optional)',
  },
  reject: {
    title: 'Reject this change?',
    intro:
      'The record keeps its current value and the request is closed. The employee sees your comment with the decision.',
    submitLabel: 'Reject the request',
    action: rejectProfileChangeRequest,
    label: 'Why it was refused (optional)',
  },
})

function DecisionDialog({ decision, request, onClose }) {
  const copy = DECISION_COPY[decision] ?? DECISION_COPY.reject
  const [comment, setComment] = useState('')
  const [localError, setLocalError] = useState(null)

  const mutation = useMutation(copy.action, {
    invalidates: ['people'],
    onSuccess: onClose,
  })

  const fieldError = mutation.fieldErrors?.comment ?? localError

  const onSubmit = async () => {
    const trimmed = comment.trim()

    if (trimmed.length > 500) {
      setLocalError('Keep the comment to 500 characters or fewer.')
      return
    }

    setLocalError(null)
    await mutation.run(request.key, { comment: trimmed === '' ? undefined : trimmed })
  }

  return (
    <FormModal
      open={true}
      title={copy.title}
      description={`${request.employeeName ?? 'Employee'} · ${request.fieldLabel}`}
      submitLabel={copy.submitLabel}
      pending={mutation.pending}
      failure={mutation.failure}
      fieldErrors={fieldError ? { comment: fieldError } : {}}
      onSubmit={onSubmit}
      onClose={onClose}
    >
      <p className="dialog-sentence">{copy.intro}</p>

      <p className="dialog-sentence">
        <strong>{request.currentValue}</strong> → <strong>{request.proposedValue}</strong>
      </p>

      <p className="dialog-sentence">They said: {request.reason}</p>

      <Textarea
        label={copy.label}
        rows={3}
        maxLength={500}
        value={comment}
        error={fieldError}
        onChange={(event) => {
          setComment(event.target.value)
          if (localError !== null) setLocalError(null)
        }}
        disabled={mutation.pending}
        hint="At most 500 characters. The employee sees this with the decision."
      />
    </FormModal>
  )
}

export default DecisionDialog
