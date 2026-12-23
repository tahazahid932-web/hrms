import { useState } from 'react'
import FormModal from '../../../components/records/FormModal.jsx'
import Textarea from '../../../components/ui/Textarea.jsx'
import useMutation from '../../../hooks/useMutation.js'
import {
  approveLeaveRequest,
  cancelLeaveRequest,
  rejectLeaveRequest,
  requestLeaveChanges,
} from '../../../api/leaveAdmin.js'
import { describeApplication } from '../viewModel.js'

/**
 * One decision on one application: approve, reject, return for changes, or cancel administratively.
 *
 * Contract
 * - the four decisions are four routes with four permissions, so this dialog picks the function rather
 *   than sending a decision in a body. `cancel` needs `leave.update`; the other three need
 *   `leave.approve`, and the caller decides which buttons it draws.
 * - the comment is optional on a decision but never on a cancellation, because a cancelled leave is
 *   invisible to the employee unless somebody wrote down why.
 * - a `409` from the server means the request moved on — somebody else decided it, or the employee
 *   withdrew — so the copy says that and the list is reloaded by the invalidation key rather than
 *   pretending the decision succeeded.
 * - the decision belongs to the application, not to this screen: after a success the dialog closes and
 *   the application's own key is bumped, so a detail page and the queue both refresh.
 */
const DECISION_COPY = Object.freeze({
  approve: {
    title: 'Approve this leave?',
    intro: 'Approving reserves the days against the employee’s balance and writes the leave into attendance.',
    submitLabel: 'Approve leave',
    action: approveLeaveRequest,
    commentRequired: false,
    fixedComment: null,
  },
  reject: {
    title: 'Reject this leave?',
    intro: 'The days are released and the employee is told this was rejected. A rejection reads better with a reason.',
    submitLabel: 'Reject leave',
    action: rejectLeaveRequest,
    commentRequired: false,
    fixedComment: null,
  },
  'request-changes': {
    title: 'Return this leave for changes?',
    intro: 'The request goes back to the employee, who may edit and resubmit it. Say what needs changing.',
    submitLabel: 'Return for changes',
    action: requestLeaveChanges,
    commentRequired: false,
    fixedComment: null,
  },
  cancel: {
    title: 'Cancel this leave administratively?',
    intro: 'This cancels the leave itself, releases the reserved days and updates attendance. The employee is not asked.',
    submitLabel: 'Cancel the leave',
    action: cancelLeaveRequest,
    commentRequired: true,
    fixedComment: null,
  },
})

function DecisionDialog({ decision, application, onClose, onDecided = null }) {
  const copy = DECISION_COPY[decision] ?? DECISION_COPY.approve
  const [comment, setComment] = useState('')
  const [localError, setLocalError] = useState(null)

  const mutation = useMutation(copy.action, {
    invalidates: ['leave'],
    onSuccess: () => {
      if (onDecided !== null) onDecided()
      onClose()
    },
  })

  const fieldError = copy.commentRequired === true ? localError : mutation.fieldErrors?.comment ?? localError

  const onSubmit = async () => {
    const trimmed = comment.trim()

    if (copy.commentRequired === true && trimmed.length < 10) {
      setLocalError('Say why, in at least 10 characters. The employee sees this.')
      return
    }
    if (trimmed.length > 500) {
      setLocalError('Keep the comment to 500 characters or fewer.')
      return
    }

    setLocalError(null)
    await mutation.run(application.id, { comment: trimmed === '' ? undefined : trimmed })
  }

  return (
    <FormModal
      open={true}
      title={copy.title}
      description={describeApplication(application)}
      submitLabel={copy.submitLabel}
      pending={mutation.pending}
      failure={mutation.failure}
      fieldErrors={fieldError ? { comment: fieldError } : {}}
      onSubmit={onSubmit}
      onClose={onClose}
    >
      <p className="dialog-sentence">{copy.intro}</p>

      <Textarea
        label={copy.commentRequired === true ? 'Why it is being cancelled' : 'Comment (optional)'}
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
