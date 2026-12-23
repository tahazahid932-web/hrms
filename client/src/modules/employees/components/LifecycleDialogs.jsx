import { useState } from 'react'
import {
  changeEmployeeStatus,
  confirmEmployee,
  promoteEmployee,
  terminateEmployee,
  transferEmployee,
} from '../../../api/employees.js'
import { fetchDepartments, fetchDesignations, fetchPositions } from '../../../api/organisation.js'
import InlineNotice from '../../../components/ui/InlineNotice.jsx'
import Select from '../../../components/ui/Select.jsx'
import Textarea from '../../../components/ui/Textarea.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import FormModal from '../../../components/records/FormModal.jsx'
import { useMutation } from '../../../hooks/useMutation.js'
import { optionsFrom, useReferenceOptions } from '../../../hooks/useReferenceOptions.js'
import { useToast } from '../../../hooks/useToast.js'
import { useEmploymentReferences } from '../useEmployees.js'
import {
  LIFECYCLE_DESCRIPTIONS,
  PAYLOAD_BUILDERS,
  confirmationTargets,
  emptyLifecycleValues,
  fullName,
  statusChangeTargets,
  terminationPrompt,
  terminationTargets,
} from '../viewModel.js'

/**
 * The five employment lifecycle operations, as dialogs on the profile.
 *
 * Contract
 * - props: `action` (one of the `LIFECYCLE_ACTIONS` keys), `employee` (the profile), `onClose`.
 * - each dialog sends exactly the body its own route accepts, built by the `PAYLOAD_BUILDERS` entry
 *   of the same name. A dialog cannot send a field that belongs to another operation, which is why
 *   the promotion dialog has no status and the status dialog has no position.
 * - the effective date defaults to the browser's date because the API accepts today only. It stays
 *   editable: the business date is the organisation's, not this machine's, and when the two differ
 *   the server answers with the date it expects, under the field.
 * - a refused operation leaves the dialog open with the server's own sentence. Only a `409` tells
 *   somebody their record moved underneath them, and closing the dialog would hide the one useful
 *   thing the server said.
 * - every operation bumps `employees`, so the directory, the profile and the observed reference
 *   lists reload once the write succeeds.
 */
function LifecycleDialogs({ action, employee, onClose }) {
  switch (action) {
    case 'confirmation':
      return <ConfirmationDialog employee={employee} onClose={onClose} />
    case 'transfer':
      return <TransferDialog employee={employee} onClose={onClose} />
    case 'promotion':
      return <PromotionDialog employee={employee} onClose={onClose} />
    case 'status':
      return <StatusChangeDialog employee={employee} onClose={onClose} />
    case 'termination':
      return <TerminationDialog employee={employee} onClose={onClose} />
    default:
      return null
  }
}

/**
 * The shell the five dialogs share: the sentence, the fields, the failure and the write.
 *
 * `useOperation` owns the one thing all five do identically — build the body, send it, refresh, tell
 * the user — so that a dialog contains only what makes it different.
 */
function useOperation({ action, employee, onClose }) {
  const { toast } = useToast()

  const mutate = useMutation(
    (payload) => {
      switch (action) {
        case 'confirmation':
          return confirmEmployee(employee.id, payload)
        case 'transfer':
          return transferEmployee(employee.id, payload)
        case 'promotion':
          return promoteEmployee(employee.id, payload)
        case 'status':
          return changeEmployeeStatus(employee.id, payload)
        default:
          return terminateEmployee(employee.id, payload)
      }
    },
    {
      invalidates: ['employees'],
      onSuccess: () => {
        toast({ tone: 'success', message: successMessage(action) })
        onClose()
      },
    },
  )

  return mutate
}

function successMessage(action) {
  switch (action) {
    case 'confirmation':
      return 'The employee was confirmed.'
    case 'transfer':
      return 'The transfer was recorded.'
    case 'promotion':
      return 'The promotion was recorded.'
    case 'status':
      return 'The status change was recorded.'
    default:
      return 'The termination was recorded.'
  }
}

function useLifecycleForm(action) {
  const [values, setValues] = useState(emptyLifecycleValues)
  const [errors, setErrors] = useState({})

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  return { action, values, errors, setErrors, update }
}

function submitOperation({ action, values, setErrors, mutate }) {
  return async () => {
    const built = PAYLOAD_BUILDERS[action](values)
    setErrors(built.errors)
    if (built.payload === null) return
    await mutate.run(built.payload)
  }
}

function EmployeeLine({ employee }) {
  const name = fullName(employee?.personal) ?? 'This employee'
  const position = employee?.organisationalAssignment?.position?.title ?? employee?.organisationalAssignment?.position?.code
  const status = employee?.employment?.employmentStatus

  return (
    <InlineNotice tone="info" title={name} className="form-modal__notice">
      <p>
        {position === null || position === undefined ? 'No position recorded' : position}
        {status === null || status === undefined ? null : ` · ${status.name ?? status.code}`}
      </p>
    </InlineNotice>
  )
}

/** The effective date and the reason, which every operation takes. */
function CommonFields({ values, update, shown, disabled }) {
  return (
    <div className="form-modal__row">
      <TextField
        label="Effective date"
        type="date"
        required
        hint="The API records a transition for today's business date only; backdating and scheduling are refused."
        value={values.effectiveDate}
        onChange={update('effectiveDate')}
        error={shown.effectiveDate ?? null}
        disabled={disabled}
      />
      <Textarea
        label="Reason"
        rows={2}
        maxLength={300}
        hint="Optional. Stored with the history row that records the change."
        value={values.reason}
        onChange={update('reason')}
        error={shown.reason ?? null}
        disabled={disabled}
      />
    </div>
  )
}

function ConfirmationDialog({ employee, onClose }) {
  const form = useLifecycleForm('confirmation')
  const mutate = useOperation({ action: 'confirmation', employee, onClose })
  const references = useEmploymentReferences()
  const targets = confirmationTargets(references.statuses, employee?.employment?.employmentStatus ?? null)
  const shown = { ...form.errors, ...mutate.fieldErrors }
  const disabled = mutate.pending

  return (
    <FormModal
      open
      title="Confirm this employee"
      description={LIFECYCLE_DESCRIPTIONS.confirmation}
      submitLabel="Confirm employee"
      pending={mutate.pending}
      failure={mutate.failure}
      fieldErrors={mutate.fieldErrors}
      onSubmit={submitOperation({ ...form, mutate })}
      onClose={onClose}
    >
      <EmployeeLine employee={employee} />

      <Select
        label="New status"
        required
        options={targets}
        placeholder="Choose the status the employee moves to"
        hint={
          targets.length === 0
            ? 'No active status other than the current one has been observed, and the API publishes no status list.'
            : 'Confirmation usually ends probation by moving the employee to the active status.'
        }
        value={form.values.employmentStatusId}
        onChange={form.update('employmentStatusId')}
        error={shown.employmentStatusId ?? null}
        disabled={disabled || targets.length === 0}
      />

      <CommonFields values={form.values} update={form.update} shown={shown} disabled={disabled} />
    </FormModal>
  )
}

function TransferDialog({ employee, onClose }) {
  const form = useLifecycleForm('transfer')
  const mutate = useOperation({ action: 'transfer', employee, onClose })

  const positions = useReferenceOptions({
    key: 'positions:ref',
    load: ({ signal }) => fetchPositions({ pageSize: 100, signal }),
  })
  const departments = useReferenceOptions({
    key: 'departments:ref',
    load: ({ signal }) => fetchDepartments({ pageSize: 100, signal }),
  })

  const currentPositionId = employee?.organisationalAssignment?.position?.id ?? null
  const options = optionsFrom(
    positions.rows.filter((row) => row.id !== currentPositionId),
    (row) => (row.titleOverride === null ? row.code : `${row.code} — ${row.titleOverride}`),
  )
  const implied = impliedDepartment(positions.rows, departments.rows, form.values.positionId)
  const shown = { ...form.errors, ...mutate.fieldErrors }
  const disabled = mutate.pending

  return (
    <FormModal
      open
      title="Transfer this employee"
      description={LIFECYCLE_DESCRIPTIONS.transfer}
      submitLabel="Record transfer"
      pending={mutate.pending}
      failure={mutate.failure}
      fieldErrors={mutate.fieldErrors}
      onSubmit={submitOperation({ ...form, mutate })}
      onClose={onClose}
    >
      <EmployeeLine employee={employee} />

      <Select
        label="Position"
        required
        options={options}
        placeholder="Choose the position to move into"
        hint={implied}
        value={form.values.positionId}
        onChange={form.update('positionId')}
        error={shown.positionId ?? null}
        disabled={disabled || options.length === 0}
      />

      <CommonFields values={form.values} update={form.update} shown={shown} disabled={disabled} />
    </FormModal>
  )
}

function PromotionDialog({ employee, onClose }) {
  const form = useLifecycleForm('promotion')
  const mutate = useOperation({ action: 'promotion', employee, onClose })

  const positions = useReferenceOptions({
    key: 'positions:ref',
    load: ({ signal }) => fetchPositions({ pageSize: 100, signal }),
  })
  const designations = useReferenceOptions({
    key: 'designations:ref',
    load: ({ signal }) => fetchDesignations({ pageSize: 100, signal }),
  })

  const currentPositionId = employee?.organisationalAssignment?.position?.id ?? null
  const designationOf = (row) => designations.rows.find((designation) => designation.id === row.designationId) ?? null

  const options = optionsFrom(
    positions.rows.filter((row) => row.id !== currentPositionId),
    (row) => {
      const designation = designationOf(row)
      const title = row.titleOverride === null ? row.code : `${row.code} — ${row.titleOverride}`
      if (designation === null) return title
      const grade = typeof designation.gradeLevel === 'number' ? `, grade ${designation.gradeLevel}` : ''
      return `${title} (${designation.title}${grade})`
    },
  )

  const shown = { ...form.errors, ...mutate.fieldErrors }
  const disabled = mutate.pending

  return (
    <FormModal
      open
      title="Promote this employee"
      description={LIFECYCLE_DESCRIPTIONS.promotion}
      submitLabel="Record promotion"
      pending={mutate.pending}
      failure={mutate.failure}
      fieldErrors={mutate.fieldErrors}
      onSubmit={submitOperation({ ...form, mutate })}
      onClose={onClose}
    >
      <EmployeeLine employee={employee} />

      <Select
        label="Position"
        required
        options={options}
        placeholder="Choose the position to promote into"
        hint="The target must carry a different designation and must not be a lower grade; the server refuses both."
        value={form.values.positionId}
        onChange={form.update('positionId')}
        error={shown.positionId ?? null}
        disabled={disabled || options.length === 0}
      />

      <CommonFields values={form.values} update={form.update} shown={shown} disabled={disabled} />
    </FormModal>
  )
}

function StatusChangeDialog({ employee, onClose }) {
  const form = useLifecycleForm('status')
  const mutate = useOperation({ action: 'status', employee, onClose })
  const references = useEmploymentReferences()
  const current = employee?.employment?.employmentStatus ?? null
  const targets = statusChangeTargets(references.statuses, current)
  const shown = { ...form.errors, ...mutate.fieldErrors }
  const disabled = mutate.pending

  return (
    <FormModal
      open
      title="Change the employment status"
      description={LIFECYCLE_DESCRIPTIONS.status}
      submitLabel="Record status change"
      pending={mutate.pending}
      failure={mutate.failure}
      fieldErrors={mutate.fieldErrors}
      onSubmit={submitOperation({ ...form, mutate })}
      onClose={onClose}
    >
      <EmployeeLine employee={employee} />

      <Select
        label="New status"
        required
        options={targets}
        placeholder="Choose the status to move to"
        hint={
          targets.length === 0
            ? 'No other active or inactive status has been observed, and the API publishes no status list.'
            : 'Active and inactive statuses move between each other. An ended status is reached by terminating, not by this operation.'
        }
        value={form.values.employmentStatusId}
        onChange={form.update('employmentStatusId')}
        error={shown.employmentStatusId ?? null}
        disabled={disabled || targets.length === 0}
      />

      <CommonFields values={form.values} update={form.update} shown={shown} disabled={disabled} />
    </FormModal>
  )
}

function TerminationDialog({ employee, onClose }) {
  const form = useLifecycleForm('termination')
  const mutate = useOperation({ action: 'termination', employee, onClose })
  const references = useEmploymentReferences()
  const targets = terminationTargets(references.statuses)
  const shown = { ...form.errors, ...mutate.fieldErrors }
  const disabled = mutate.pending

  return (
    <FormModal
      open
      title="Terminate this employment"
      description={LIFECYCLE_DESCRIPTIONS.termination}
      submitLabel="Record termination"
      pending={mutate.pending}
      failure={mutate.failure}
      fieldErrors={mutate.fieldErrors}
      onSubmit={submitOperation({ ...form, mutate })}
      onClose={onClose}
    >
      <InlineNotice tone="danger" title="This ends the employment" className="form-modal__notice">
        <p>{terminationPrompt(employee)}</p>
      </InlineNotice>

      <Select
        label="Ending status"
        options={targets}
        hint={
          targets.length === 0
            ? 'No ended status has been observed, so the server will choose the one active ended status, or refuse if there is not exactly one.'
            : 'Optional. Leave empty and the server uses its single active ended status.'
        }
        value={form.values.employmentStatusId}
        onChange={form.update('employmentStatusId')}
        error={shown.employmentStatusId ?? null}
        disabled={disabled}
      >
        <option value="">Let the server choose</option>
      </Select>

      <CommonFields values={form.values} update={form.update} shown={shown} disabled={disabled} />
    </FormModal>
  )
}

/** "Department · branch" for the position a transfer would land in. */
function impliedDepartment(positionRows, departmentRows, positionId) {
  const position = positionRows.find((row) => row.id === positionId) ?? null
  if (position === null) return 'The department is not a field: it follows the position you choose.'

  const department = departmentRows.find((row) => row.id === position.departmentId) ?? null
  if (department === null) return 'The department of this position is not readable by your account.'

  return `The employee moves into ${department.name}. The department is not a field here: it follows the position.`
}

export { ConfirmationDialog, PromotionDialog, StatusChangeDialog, TerminationDialog, TransferDialog }
export default LifecycleDialogs
