import { useState } from 'react'
import FormModal from '../../../components/records/FormModal.jsx'
import Checkbox from '../../../components/ui/Checkbox.jsx'
import Select from '../../../components/ui/Select.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import useMutation from '../../../hooks/useMutation.js'
import { createLeaveType, updateLeaveType } from '../../../api/leaveAdmin.js'
import {
  buildTypePayload,
  emptyTypeValues,
  typeValuesFrom,
} from '../viewModel.js'

const BOOLEAN_OPTIONS = [
  { value: 'true', label: 'Yes' },
  { value: 'false', label: 'No' },
]

const GENDER_OPTIONS = [
  { value: '', label: 'Applies to everybody' },
  { value: 'FEMALE', label: 'Women only' },
  { value: 'MALE', label: 'Men only' },
  { value: 'OTHER', label: 'Other' },
  { value: 'UNDISCLOSED', label: 'Undisclosed only' },
]

function LeaveTypeDialog({ record = null, onClose }) {
  const creating = record === null
  const [values, setValues] = useState(() => (creating ? emptyTypeValues() : typeValuesFrom(record)))
  const [errors, setErrors] = useState({})

  const save = useMutation(
    (payload) => (creating ? createLeaveType(payload) : updateLeaveType(record.id, payload)),
    { invalidates: ['leave'], onSuccess: onClose },
  )

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const submit = async () => {
    const built = buildTypePayload(values)
    setErrors(built.errors)
    if (built.payload === null) return
    await save.run(built.payload)
  }

  const shown = { ...errors, ...save.fieldErrors }

  return (
    <FormModal
      open
      title={creating ? 'Add a leave type' : 'Edit leave type'}
      description="A leave type is what an application is for. The entitlement behind it is a policy."
      submitLabel={creating ? 'Create leave type' : 'Save changes'}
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
          maxLength={24}
          hint="Short and stable: ANNUAL, SICK, CASUAL."
          value={values.code}
          onChange={update('code')}
          error={shown.code ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Name"
          required
          maxLength={80}
          value={values.name}
          onChange={update('name')}
          error={shown.name ?? null}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <Select
          label="Paid"
          options={BOOLEAN_OPTIONS}
          value={values.isPaid}
          onChange={update('isPaid')}
          disabled={save.pending}
        />
        <Select
          label="Needs approval"
          options={BOOLEAN_OPTIONS}
          value={values.requiresApproval}
          onChange={update('requiresApproval')}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <Select
          label="Needs a document"
          options={BOOLEAN_OPTIONS}
          value={values.requiresDocument}
          onChange={update('requiresDocument')}
          disabled={save.pending}
        />
        <Select
          label="Half days allowed"
          options={BOOLEAN_OPTIONS}
          value={values.allowHalfDay}
          onChange={update('allowHalfDay')}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <Select
          label="Applies to"
          options={GENDER_OPTIONS}
          value={values.genderRestriction}
          onChange={update('genderRestriction')}
          disabled={save.pending}
          hint="Maternity and paternity are the restricted types; everything else applies to everybody."
        />
        <TextField
          label="Longest single request"
          type="number"
          min={1}
          max={365}
          hint="In days. Leave it empty for no limit."
          value={values.maxConsecutiveDays}
          onChange={update('maxConsecutiveDays')}
          error={shown.maxConsecutiveDays ?? null}
          disabled={save.pending}
        />
      </div>

      <Checkbox
        label="Offered to employees"
        checked={values.isActive === 'true'}
        onChange={(event) => setValues((current) => ({ ...current, isActive: String(event.target.checked) }))}
        disabled={save.pending}
        hint="A type that is no longer offered stays on the applications that already name it."
      />
    </FormModal>
  )
}

export default LeaveTypeDialog
