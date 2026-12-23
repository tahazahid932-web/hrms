import { useState } from 'react'
import FormModal from '../../../components/records/FormModal.jsx'
import Textarea from '../../../components/ui/Textarea.jsx'
import useMutation from '../../../hooks/useMutation.js'
import { approveCancellationRequest, rejectCancellationRequest } from '../../../api/leaveAdmin.js'

/**
 * One decision on one cancellation request: the employee asked to cancel an approved leave.
 *
 * Contract
 * - approving cancels the leave itself, so the copy says that rather than "approve the request":
 *   the consequence is a cancelled leave, released days and an attendance rewrite, all done by the
 *   server in one transaction.
 * - rejecting leaves the leave standing. The employee asked first, so a reason is worth having but is
 *   not required — the request already failed on its own terms.
 * - a `409` means it moved on: another reviewer decided it, or the employee withdrew. The dialog
 *   shows the server's wording and the list reloads through the `leave` invalidation key.
 */
const DECISION_COPY = Object.freeze({
  approve: {
    title: 'Approve this cancellation?',
    intro:
      'This cancels the approved leave, releases the reserved days back to the balance and rewrites attendance for those dates. The employee is notified.',
    submitLabel: 'Cancel the leave',
    action: approveCancellationRequest,
    commentRequired: false,
    label: 'Comment (optional)',
  },
  reject: {
    title: 'Reject this cancellation?',
    intro:
      'The leave stands as approved and the employee keeps the days off. This only closes their request.',
    submitLabel: 'Reject the request',
    action: rejectCancellationRequest,
    commentRequired: false,
    label: 'Why it was refused (optional)',
  },
})

function CancellationDecisionDialog({ decision, request, description, onClose }) {
  const copy = DECISION_COPY[decision] ?? DECISION_COPY.reject
  const [comment, setComment] = useState('')
  const [localError, setLocalError] = useState(null)

  const mutation = useMutation(copy.action, {
    invalidates: ['leave'],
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
      description={description}
      submitLabel={copy.submitLabel}
      pending={mutation.pending}
      failure={mutation.failure}
      fieldErrors={fieldError ? { comment: fieldError } : {}}
      onSubmit={onSubmit}
      onClose={onClose}
    >
      <p className="dialog-sentence">{copy.intro}</p>

      <p className="dialog-sentence">
        <strong>{request.range}</strong> · {request.days} of {request.leaveTypeName}
      </p>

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

export default CancellationDecisionDialog
