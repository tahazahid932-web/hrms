import { useState } from 'react'
import {
  createDepartment,
  fetchBranches,
  fetchDepartments,
  updateDepartment,
} from '../../../api/organisation.js'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import Select from '../../../components/ui/Select.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import Textarea from '../../../components/ui/Textarea.jsx'
import FormModal from '../../../components/records/FormModal.jsx'
import { describePickerFailure, optionsFrom, useReferenceOptions } from '../../../hooks/useReferenceOptions.js'
import {
  DEPARTMENT_TYPES,
  DEPARTMENT_TYPE_LABELS,
  buildDepartmentPayload,
  departmentValuesFrom,
  emptyDepartmentValues,
  selectOptions,
} from '../viewModel.js'

const TYPE_OPTIONS = selectOptions(DEPARTMENT_TYPES, DEPARTMENT_TYPE_LABELS)

const STATUS_OPTIONS = [
  { value: 'true', label: 'Active' },
  { value: 'false', label: 'Inactive' },
]

/**
 * Add or edit one department.
 *
 * Contract
 * - props: `record` (a department to edit, or `null` to create), `branchId` (the branch a new
 *   department starts in), `parentId` (the parent preselected when adding a child), `onClose`.
 * - the parent picker offers departments in the same branch and excludes the record itself: a
 *   department cannot report to itself, and the server refuses a cycle rather than silently fixing it.
 * - the depth limit (six levels, root counted as one) is the server's rule. This form does not
 *   predict it, because only the server knows the full chain.
 * - `headEmployeeId` is not in this form. Assigning a head needs a searchable employee picker, which
 *   this phase does not have; the server field stays unset rather than being filled with a raw id.
 */
function DepartmentForm({ record = null, branchId = null, parentId = null, onClose }) {
  const creating = record === null
  const [values, setValues] = useState(() =>
    creating
      ? { ...emptyDepartmentValues(), branchId: branchId ?? '', parentDepartmentId: parentId ?? '' }
      : departmentValuesFrom(record),
  )
  const [errors, setErrors] = useState({})
  const { toast } = useToast()

  const save = useMutation(
    (payload) => (creating ? createDepartment(payload) : updateDepartment(record.id, payload)),
    {
      invalidates: ['departments'],
      onSuccess: () => {
        toast({
          tone: 'success',
          message: creating ? 'The department was created.' : 'The department was saved.',
        })
        onClose()
      },
    },
  )

  const branches = useReferenceOptions({
    key: 'branches:ref',
    load: ({ signal }) => fetchBranches({ pageSize: 100, signal }),
  })

  const siblings = useReferenceOptions({
    key: `departments:ref:${values.branchId === '' ? 'all' : values.branchId}`,
    load: ({ signal }) =>
      fetchDepartments({
        filters: values.branchId === '' ? undefined : { branchId: values.branchId },
        pageSize: 100,
        signal,
      }),
  })

  const branchOptions = optionsFrom(branches.rows, (row) => `${row.code} — ${row.name}`)
  const parentOptions = optionsFrom(
    siblings.rows.filter((row) => row.id !== record?.id),
    (row) => `${row.code} — ${row.name}`,
  )

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const submit = async () => {
    const built = buildDepartmentPayload(values)
    setErrors(built.errors)
    if (built.payload === null) return
    await save.run(built.payload)
  }

  const shown = { ...errors, ...save.fieldErrors }

  return (
    <FormModal
      open
      title={creating ? 'Add a department' : 'Edit department'}
      description="A department belongs to one branch and may sit under a parent department."
      submitLabel={creating ? 'Create department' : 'Save changes'}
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
          label="Name"
          required
          maxLength={120}
          value={values.name}
          onChange={update('name')}
          error={shown.name ?? null}
          disabled={save.pending}
        />
      </div>

      <Select
        label="Branch"
        required
        options={branchOptions}
        placeholder="Choose a branch"
        hint={
          branches.status === 'ready'
            ? 'Every department belongs to exactly one branch.'
            : describePickerFailure(branches.status, 'branch', branches.failure)
        }
        value={values.branchId}
        onChange={update('branchId')}
        error={shown.branchId ?? null}
        disabled={save.pending || branchOptions.length === 0}
      />

      <Select
        label="Parent department"
        options={parentOptions}
        hint={
          siblings.status === 'ready'
            ? 'Leave this empty for a top-level department. Up to six levels are allowed.'
            : describePickerFailure(siblings.status, 'department', siblings.failure)
        }
        value={values.parentDepartmentId}
        onChange={update('parentDepartmentId')}
        error={shown.parentDepartmentId ?? null}
        disabled={save.pending || parentOptions.length === 0}
      >
        <option value="">Top-level department</option>
      </Select>

      <div className="form-modal__row">
        <Select
          label="Type"
          required
          options={TYPE_OPTIONS}
          placeholder="Choose a type"
          value={values.departmentType}
          onChange={update('departmentType')}
          error={shown.departmentType ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Cost centre"
          maxLength={32}
          value={values.costCenterCode}
          onChange={update('costCenterCode')}
          error={shown.costCenterCode ?? null}
          disabled={save.pending}
        />
      </div>

      <Textarea
        label="Description"
        rows={3}
        maxLength={500}
        hint="What this department is responsible for. At most 500 characters."
        value={values.description}
        onChange={update('description')}
        error={shown.description ?? null}
        disabled={save.pending}
      />

      <Select label="Status" options={STATUS_OPTIONS} value={values.isActive} onChange={update('isActive')} disabled={save.pending} />
    </FormModal>
  )
}

export default DepartmentForm
