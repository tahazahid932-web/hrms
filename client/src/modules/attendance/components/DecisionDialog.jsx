import { useState } from 'react'
import { approveCorrection, rejectCorrection } from '../../../api/attendanceAdmin.js'
import FormModal from '../../../components/records/FormModal.jsx'
import InlineNotice from '../../../components/ui/InlineNotice.jsx'
import Textarea from '../../../components/ui/Textarea.jsx'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import CorrectionChanges from './CorrectionChanges.jsx'
import { REVIEW_COMMENT_MAX_LENGTH, reviewPayload } from '../viewModel.js'

/**
 * Approve or reject one correction.
 *
 * Contract
 * - `POST /attendance/corrections/:id/approve|reject` with `{ reviewComment }`, at most 300
 *   characters. An empty comment is sent as `null` — the server accepts an absent comment, and storing
 *   an empty string would record a comment that says nothing.
 * - approving applies the change to the record in the same transaction, so the answer carries both the
 *   correction and the rewritten record. This dialog reports the outcome from that answer rather than
 *   re-reading the record.
 * - a `409` means somebody else decided first. The request is not retried: the dialog closes on
 *   success only, and the failure is shown as the server worded it, because a decision that lost a race
 *   is information the reviewer needs.
 * - every decision bumps `attendance`, which reloads the queue — the decided row leaves a
 *   `status=PENDING` view by itself, and the screen must not remove it locally and hope.
 *
 * @param {{ decision: 'approve'|'reject', correction: object, onClose: () => void }} props
 *   `correction` is a `describeCorrectionRow` result
 */
function DecisionDialog({ decision, correction, onClose }) {
  const { toast } = useToast()
  const [values, setValues] = useState({ comment: '' })
  const [errors, setErrors] = useState({})

  const approving = decision === 'approve'

  const mutate = useMutation(
    (payload) =>
      approving
        ? approveCorrection(correction.id, payload)
        : rejectCorrection(correction.id, payload),
    {
      invalidates: ['attendance'],
      onSuccess: (result) => {
        const record = result?.record ?? null
        const status = record?.status ?? null

        toast({
          tone: approving ? 'success' : 'info',
          message: approving
            ? `The request was approved${status === null ? '' : ` and the day is now ${String(status).toLowerCase().replace('_', ' ')}`}.`
            : 'The request was rejected. The record was left as it was.',
        })
        onClose()
      },
    },
  )

  const submit = async () => {
    const built = reviewPayload(values)
    setErrors(built.errors)
    if (built.payload === null) return

    await mutate.run(built.payload)
  }

  const shown = { ...errors, ...mutate.fieldErrors }

  return (
    <FormModal
      open
      title={approving ? 'Approve this correction' : 'Reject this correction'}
      description={
        approving
          ? 'Approving applies the requested change to the attendance record, in the same transaction that marks the request approved.'
          : 'Rejecting marks the request rejected and leaves the attendance record exactly as it is.'
      }
      submitLabel={approving ? 'Approve correction' : 'Reject correction'}
      pending={mutate.pending}
      failure={mutate.failure}
      fieldErrors={mutate.fieldErrors}
      onSubmit={submit}
      onClose={onClose}
    >
      <InlineNotice
        tone="info"
        title={`${correction.date ?? 'This day'} · ${correction.employeeName ?? 'Employee not named in your scope'}`}
        className="form-modal__notice"
      >
        <p>
          Currently {correction.recordStatusLabel ?? 'no status'}.{' '}
          {correction.reason === null ? 'The request carries no reason.' : correction.reason}
        </p>
      </InlineNotice>

      <CorrectionChanges changes={correction.changes} />

      <Textarea
        label="Comment"
        rows={3}
        maxLength={REVIEW_COMMENT_MAX_LENGTH}
        hint={`Optional, at most ${REVIEW_COMMENT_MAX_LENGTH} characters. Stored on the request and kept with the decision.`}
        value={values.comment}
        onChange={(event) => setValues({ comment: event.target.value })}
        error={shown.reviewComment ?? null}
        disabled={mutate.pending}
      />
    </FormModal>
  )
}

export default DecisionDialog
