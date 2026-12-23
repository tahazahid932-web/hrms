import { useState } from 'react'
import { createWorkSchedule, updateWorkSchedule } from '../../../api/schedule.js'
import FormModal from '../../../components/records/FormModal.jsx'
import Checkbox from '../../../components/ui/Checkbox.jsx'
import Select from '../../../components/ui/Select.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import { optionsFrom } from '../../../hooks/useReferenceOptions.js'
import {
  WEEK,
  describeScheduleDays,
  emptyScheduleValues,
  localScheduleErrors,
  mapScheduleFieldErrors,
  patternShiftOptions,
  schedulePayload,
  scheduleValuesFrom,
  summarizePattern,
} from '../viewModel.js'

/**
 * Add or edit a weekly pattern.
 *
 * Contract
 * - props: `record` (a schedule with its `days`, or `null`), `shifts` (the shift reference rows),
 *   `branches` (the branch reference rows), `onClose`.
 * - one save writes the whole pattern: all seven rows, working or not. The server replaces the day
 *   rows inside one transaction, so a form that sent only the working days would leave weekdays that
 *   nobody chose.
 * - the shift picker offers active shifts only, plus whichever shift a row already names. Hiding a
 *   row's own (now inactive) shift would silently rewrite the pattern to a different shift the next
 *   time somebody pressed Save.
 * - a working day with no shift is refused locally under that weekday, with the wording the server
 *   uses, because it is the one mistake this form invites.
 * - the total under the grid is the sum of each working day's expected minutes — the window minus the
 *   break, which is the server's own formula.
 */
function WorkScheduleForm({ record = null, shifts = [], branches = [], onClose }) {
  const creating = record === null
  const [values, setValues] = useState(() =>
    creating ? emptyScheduleValues() : scheduleValuesFrom(record),
  )
  const [errors, setErrors] = useState({})
  const { toast } = useToast()

  const save = useMutation(
    (body) => (creating ? createWorkSchedule(body) : updateWorkSchedule(record.id, body)),
    {
      invalidates: ['schedule', 'attendance'],
      onSuccess: () => {
        toast({
          tone: 'success',
          message: creating ? 'The work schedule was created.' : 'The work schedule was saved.',
        })
        onClose()
      },
    },
  )

  const shiftChoices = patternShiftOptions(shifts, values.days)
  const byId = new Map(shifts.map((shift) => [shift.id, shift]))
  const grid = describeScheduleDays(schedulePayload(values).days, { shiftsById: byId })
  const totals = summarizePattern(grid)

  const mappedServer = mapScheduleFieldErrors(save.fieldErrors, { days: values.days })
  const mappedLocal = mapScheduleFieldErrors(errors, { days: values.days })
  const dayErrors = { ...mappedLocal.dayErrors, ...mappedServer.dayErrors }
  const shown = { ...mappedLocal.fields, ...mappedServer.fields }

  const setRow = (dayOfWeek, patch) => {
    setValues((current) => ({
      ...current,
      days: current.days.map((row) => (row.dayOfWeek === dayOfWeek ? { ...row, ...patch } : row)),
    }))
  }

  const submit = async () => {
    const local = localScheduleErrors(values)
    setErrors(local)
    if (Object.keys(local).length > 0) return

    await save.run(schedulePayload(values))
  }

  return (
    <FormModal
      open
      title={creating ? 'Add a work schedule' : `Edit ${record.code}`}
      description="A weekly pattern: the shift each weekday follows, or nothing for a day off. One save replaces all seven rows."
      submitLabel={creating ? 'Create schedule' : 'Save pattern'}
      pending={save.pending}
      failure={save.failure}
      fieldErrors={shown}
      onSubmit={submit}
      onClose={onClose}
      size="lg"
    >
      <div className="form-modal__row">
        <TextField
          label="Code"
          required
          maxLength={24}
          hint="Short and unique, for example STD-5."
          value={values.code}
          onChange={(event) => setValues((current) => ({ ...current, code: event.target.value }))}
          error={shown.code ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Name"
          required
          maxLength={80}
          value={values.name}
          onChange={(event) => setValues((current) => ({ ...current, name: event.target.value }))}
          error={shown.name ?? null}
          disabled={save.pending}
        />
      </div>

      <Select
        label="Branch"
        options={[
          { value: '', label: 'Organisation-wide' },
          ...optionsFrom(branches, (row) => `${row.code} — ${row.name}`),
        ]}
        hint="A pattern pinned to a branch is offered for that branch's people. Organisation-wide is the default."
        value={values.branchId}
        onChange={(event) => setValues((current) => ({ ...current, branchId: event.target.value }))}
        error={shown.branchId ?? null}
        disabled={save.pending}
      />

      <fieldset className="sch-editor">
        <legend className="sch-editor__legend">The week</legend>

        {WEEK.map((day) => {
          const row = values.days.find((entry) => entry.dayOfWeek === day.dayOfWeek) ?? {
            dayOfWeek: day.dayOfWeek,
            isWorkingDay: false,
            shiftId: '',
          }
          const described = grid.find((entry) => entry.dayOfWeek === day.dayOfWeek)

          return (
            <div className="sch-editor__row" key={day.dayOfWeek}>
              <Checkbox
                label={day.label}
                checked={row.isWorkingDay}
                onChange={(event) =>
                  setRow(day.dayOfWeek, {
                    isWorkingDay: event.target.checked,
                    shiftId: event.target.checked ? row.shiftId : '',
                  })
                }
                disabled={save.pending}
              />

              <Select
                label={`Shift for ${day.label}`}
                labelHidden
                options={shiftChoices}
                placeholder={
                  row.isWorkingDay ? 'Choose a shift' : 'Not a working day'
                }
                value={row.shiftId}
                onChange={(event) => setRow(day.dayOfWeek, { shiftId: event.target.value })}
                error={dayErrors[day.dayOfWeek] ?? null}
                disabled={save.pending || row.isWorkingDay !== true}
              />

              <span className="sch-editor__window">
                {described.isWorkingDay && described.window !== null
                  ? described.window
                  : described.isWorkingDay
                    ? 'No shift chosen'
                    : 'Off'}
              </span>
            </div>
          )
        })}
      </fieldset>

      <p className="sch-derived">
        <span className="sch-derived__window">
          {totals.workingDays} of 7 days · {totals.weeklyLabel} expected
        </span>
        <span className="sch-derived__note">
          {shiftChoices.length === 0
            ? 'No active shift exists yet. Create one before filling the week.'
            : 'Expected minutes are each day’s window minus its unpaid break.'}
          {totals.unresolvedDays > 0
            ? ` ${totals.unresolvedDays} working ${totals.unresolvedDays === 1 ? 'day names' : 'days name'} a shift that is not active, so ${totals.unresolvedDays === 1 ? 'it is' : 'they are'} not scheduled.`
            : ''}
        </span>
      </p>

      <Checkbox
        label="Active"
        hint="An inactive pattern cannot be assigned. The people already on it keep the same week."
        checked={values.isActive}
        onChange={(event) => setValues((current) => ({ ...current, isActive: event.target.checked }))}
        disabled={save.pending}
      />
    </FormModal>
  )
}

export default WorkScheduleForm
