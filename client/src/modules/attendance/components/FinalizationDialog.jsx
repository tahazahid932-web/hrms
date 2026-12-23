import { useState } from 'react'
import { finalizeAttendance } from '../../../api/attendanceAdmin.js'
import ConfirmDialog from '../../../components/records/ConfirmDialog.jsx'
import InlineNotice from '../../../components/ui/InlineNotice.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import { MAX_FINALIZATION_DAYS, dayCount, finalizationPayload } from '../viewModel.js'

/**
 * The absence run.
 *
 * Contract
 * - `POST /attendance/finalization` with `{ from, to }`: at most seven days, no future day, and every
 *   day it covers is considered for every employee in the caller's scope. It writes `ABSENT` rows for
 *   the working days nobody punched and skips the rest, so it is the only call in the product that
 *   produces an absence.
 * - **two steps, not one.** The dates are chosen in the dialog and then confirmed by a second
 *   sentence that names both dates, says how many days that is, and says that absence rows will be
 *   written. A single button that writes rows under a label like "Run" is a button somebody presses by
 *   accident.
 * - the answer is the run's own arithmetic — `created`, `skipped` — and the toast repeats it rather
 *   than saying "done": a run that created nothing is a normal outcome on a long weekend, and the
 *   numbers are the only way to tell it from a run that failed silently.
 * - a success bumps `attendance`, so the report under the dialog shows the new absences.
 *
 * @param {{ from?: string, to?: string, onClose: () => void }} props the report's window, as the
 *   dialog's starting point
 */
function FinalizationDialog({ from = '', to = '', onClose }) {
  const { toast } = useToast()
  const [values, setValues] = useState({ from, to })
  const [errors, setErrors] = useState({})
  const [confirming, setConfirming] = useState(null)

  const mutate = useMutation(finalizeAttendance, {
    invalidates: ['attendance'],
    onSuccess: (result) => {
      const created = Number.isFinite(result?.created) ? result.created : 0
      const skipped = Number.isFinite(result?.skipped) ? result.skipped : 0

      toast({
        tone: created === 0 ? 'info' : 'success',
        message:
          created === 0
            ? `The run covered ${values.from} to ${values.to} and wrote no absence: every working day it covered already had a record.`
            : `The run wrote ${created} absence ${created === 1 ? 'row' : 'rows'} and skipped ${skipped}.`,
      })
      onClose()
    },
  })

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const days = dayCount(values)

  const review = () => {
    const built = finalizationPayload(values)
    setErrors(built.errors)
    if (built.payload === null) return

    setConfirming(built.payload)
  }

  if (confirming !== null) {
    const covered = dayCount(confirming)
    return (
      <ConfirmDialog
        open
        tone="primary"
        title="Write absence for this range?"
        body={`This writes an absence row for every working day from ${confirming.from} to ${confirming.to} — ${
          covered === 1 ? '1 day' : `${covered} days`
        } — for each employee in your scope who has no record on that day.`}
        confirmLabel="Write the absences"
        busy={mutate.pending}
        onConfirm={() => mutate.run(confirming)}
        onClose={() => setConfirming(null)}
      >
        <InlineNotice tone="warning" title="This is a write with side effects">
          <p>
            An absence is what the attendance record will say about the day from now on. Days that
            already hold a record, days before somebody was hired, weekly offs and holidays are
            skipped, and the run reports how many of each it skipped.
          </p>
        </InlineNotice>

        {mutate.failure === null ? null : (
          <InlineNotice tone="danger" title={mutate.failure.title} attention>
            <p>{mutate.failure.message}</p>
          </InlineNotice>
        )}
      </ConfirmDialog>
    )
  }

  return (
    <ConfirmDialog
      open
      tone="primary"
      title="Run an absence report"
      body={`Choose the days to cover. A run covers at most ${MAX_FINALIZATION_DAYS} days and cannot include a day that has not finished.`}
      confirmLabel="Review the range"
      onConfirm={review}
      onClose={onClose}
    >
      <div className="form-modal__row">
        <TextField
          label="From"
          type="date"
          required
          value={values.from}
          onChange={update('from')}
          error={errors.from ?? null}
        />
        <TextField
          label="To"
          type="date"
          required
          value={values.to}
          onChange={update('to')}
          error={errors.to ?? null}
        />
      </div>

      <p className="org-page__hint">
        {days === null
          ? 'Choose both ends of the range.'
          : `That is ${days === 1 ? '1 day' : `${days} days`}, which the next step names before anything is written.`}
      </p>
    </ConfirmDialog>
  )
}

export default FinalizationDialog
