import { useState } from 'react'
import {
  createPosition,
  fetchDepartments,
  fetchDesignations,
  fetchPositions,
  updatePosition,
} from '../../../api/organisation.js'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import Select from '../../../components/ui/Select.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import FormModal from '../../../components/records/FormModal.jsx'
import { describePickerFailure, optionsFrom, useReferenceOptions } from '../../../hooks/useReferenceOptions.js'
import { buildPositionPayload, emptyPositionValues, positionValuesFrom } from '../viewModel.js'

const STATUS_OPTIONS = [
  { value: 'true', label: 'Active' },
  { value: 'false', label: 'Inactive' },
]

/**
 * Add or edit one position — an approved headcount slot: a designation inside a department, with a
 * reporting line.
 *
 * Contract
 * - props: `record` (a position to edit, or `null` to create), `departmentId` (preselected department),
 *   `onClose`.
 * - `isApproved` is not in the form and never in the body. Approval belongs to a workflow that does
 *   not exist yet, and the server rejects the field outright; the badge on the detail screen reports
 *   what the workflow will eventually set.
 * - the reporting line picker excludes the position being edited, and a position may report to
 *   nothing: a top post answers `null` from `/reports-to`.
 * - the headcount box is optional. A blank one is left out of the body rather than sent as `null`,
 *   because the column is not nullable and the server would refuse the request.
 */
function PositionForm({ record = null, departmentId = null, onClose }) {
  const creating = record === null
  const [values, setValues] = useState(() =>
    creating ? { ...emptyPositionValues(), departmentId: departmentId ?? '' } : positionValuesFrom(record),
  )
  const [errors, setErrors] = useState({})
  const { toast } = useToast()

  const save = useMutation(
    (payload) => (creating ? createPosition(payload) : updatePosition(record.id, payload)),
    {
      invalidates: ['positions'],
      onSuccess: () => {
        toast({
          tone: 'success',
          message: creating ? 'The position was created.' : 'The position was saved.',
        })
        onClose()
      },
    },
  )

  const departments = useReferenceOptions({
    key: 'departments:ref',
    load: ({ signal }) => fetchDepartments({ pageSize: 100, signal }),
  })

  const designations = useReferenceOptions({
    key: 'designations:ref',
    load: ({ signal }) => fetchDesignations({ pageSize: 100, signal }),
  })

  const managers = useReferenceOptions({
    key: 'positions:ref',
    load: ({ signal }) => fetchPositions({ pageSize: 100, signal }),
  })

  const departmentOptions = optionsFrom(departments.rows, (row) => `${row.code} — ${row.name}`)
  const designationOptions = optionsFrom(designations.rows, (row) => `${row.code} — ${row.title}`)
  const managerOptions = optionsFrom(
    managers.rows.filter((row) => row.id !== record?.id),
    (row) => (row.titleOverride === null ? row.code : `${row.code} — ${row.titleOverride}`),
  )

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const submit = async () => {
    const built = buildPositionPayload(values)
    setErrors(built.errors)
    if (built.payload === null) return
    await save.run(built.payload)
  }

  const shown = { ...errors, ...save.fieldErrors }

  return (
    <FormModal
      open
      title={creating ? 'Add a position' : 'Edit position'}
      description="A position is a headcount slot: one designation, in one department, with a reporting line."
      submitLabel={creating ? 'Create position' : 'Save changes'}
      pending={save.pending}
      failure={save.failure}
      fieldErrors={save.fieldErrors}
      onSubmit={submit}
      onClose={onClose}
    >
      <div className="form-modal__row">
        <TextField
          label="Code"
          required
          maxLength={32}
          value={values.code}
          onChange={update('code')}
          error={shown.code ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Title override"
          maxLength={120}
          hint="Optional. Shown instead of the designation title for this post."
          value={values.titleOverride}
          onChange={update('titleOverride')}
          error={shown.titleOverride ?? null}
          disabled={save.pending}
        />
      </div>

      <Select
        label="Department"
        required
        options={departmentOptions}
        placeholder="Choose a department"
        hint={
          departments.status === 'ready'
            ? 'The department owns the headcount.'
            : describePickerFailure(departments.status, 'department', departments.failure)
        }
        value={values.departmentId}
        onChange={update('departmentId')}
        error={shown.departmentId ?? null}
        disabled={save.pending || departmentOptions.length === 0}
      />

      <Select
        label="Designation"
        required
        options={designationOptions}
        placeholder="Choose a designation"
        hint={
          designations.status === 'ready'
            ? 'The title, grade and job family this post carries.'
            : describePickerFailure(designations.status, 'designation', designations.failure)
        }
        value={values.designationId}
        onChange={update('designationId')}
        error={shown.designationId ?? null}
        disabled={save.pending || designationOptions.length === 0}
      />

      <div className="form-modal__row">
        <Select
          label="Reports to"
          options={managerOptions}
          hint={
            managers.status === 'ready'
              ? 'Leave empty for a top post.'
              : describePickerFailure(managers.status, 'position', managers.failure)
          }
          value={values.reportsToPositionId}
          onChange={update('reportsToPositionId')}
          error={shown.reportsToPositionId ?? null}
          disabled={save.pending || managerOptions.length === 0}
        >
          <option value="">No manager</option>
        </Select>
        <TextField
          label="Headcount"
          inputMode="numeric"
          hint="How many people this post holds. Optional."
          value={values.headcount}
          onChange={update('headcount')}
          error={shown.headcount ?? null}
          disabled={save.pending}
        />
      </div>

      <Select label="Status" options={STATUS_OPTIONS} value={values.isActive} onChange={update('isActive')} disabled={save.pending} />
    </FormModal>
  )
}

export default PositionForm
