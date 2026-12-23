import { useState } from 'react'
import { createDesignation, updateDesignation } from '../../../api/organisation.js'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import Checkbox from '../../../components/ui/Checkbox.jsx'
import Select from '../../../components/ui/Select.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import Textarea from '../../../components/ui/Textarea.jsx'
import FormModal from '../../../components/records/FormModal.jsx'
import {
  JOB_FAMILIES,
  JOB_FAMILY_LABELS,
  buildDesignationPayload,
  designationValuesFrom,
  emptyDesignationValues,
  selectOptions,
} from '../viewModel.js'

const FAMILY_OPTIONS = selectOptions(JOB_FAMILIES, JOB_FAMILY_LABELS)

const STATUS_OPTIONS = [
  { value: 'true', label: 'Active' },
  { value: 'false', label: 'Inactive' },
]

/**
 * Add or edit one designation — a job title in the catalogue, not a headcount slot.
 *
 * Contract
 * - props: `record` (a designation to edit, or `null` to create), `onClose`.
 * - `gradeLevel` is a `smallint` on the server and nothing more: the product has no grading scale, so
 *   the field says so instead of pretending to know what a grade means.
 * - activating a designation is a status change, so a designation is closed with `isActive: false`;
 *   there is no delete endpoint, and this form does not invent one.
 */
function DesignationForm({ record = null, onClose }) {
  const creating = record === null
  const [values, setValues] = useState(() =>
    creating ? emptyDesignationValues() : designationValuesFrom(record),
  )
  const [errors, setErrors] = useState({})
  const { toast } = useToast()

  const save = useMutation(
    (payload) => (creating ? createDesignation(payload) : updateDesignation(record.id, payload)),
    {
      invalidates: ['designations'],
      onSuccess: () => {
        toast({
          tone: 'success',
          message: creating ? 'The designation was created.' : 'The designation was saved.',
        })
        onClose()
      },
    },
  )

  const update = (field) => (event) => {
    const { value, type, checked } = event.target
    setValues((current) => ({ ...current, [field]: type === 'checkbox' ? checked : value }))
  }

  const submit = async () => {
    const built = buildDesignationPayload(values)
    setErrors(built.errors)
    if (built.payload === null) return
    await save.run(built.payload)
  }

  const shown = { ...errors, ...save.fieldErrors }

  return (
    <FormModal
      open
      title={creating ? 'Add a designation' : 'Edit designation'}
      description="A designation is a job title with a grade and a job family. Positions are built from it."
      submitLabel={creating ? 'Create designation' : 'Save changes'}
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
          label="Title"
          required
          maxLength={120}
          value={values.title}
          onChange={update('title')}
          error={shown.title ?? null}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <TextField
          label="Grade level"
          required
          inputMode="numeric"
          hint="A whole number. The product has no grading scale, so this is the label the business uses."
          value={values.gradeLevel}
          onChange={update('gradeLevel')}
          error={shown.gradeLevel ?? null}
          disabled={save.pending}
        />
        <Select
          label="Job family"
          required
          options={FAMILY_OPTIONS}
          placeholder="Choose a family"
          value={values.jobFamily}
          onChange={update('jobFamily')}
          error={shown.jobFamily ?? null}
          disabled={save.pending}
        />
      </div>

      <Checkbox
        label="This designation manages people"
        checked={values.isManagerial === true}
        onChange={update('isManagerial')}
        disabled={save.pending}
        hint="A managerial designation is a post with reports, not a seniority level."
      />

      <Textarea
        label="Description"
        rows={3}
        maxLength={500}
        value={values.description}
        onChange={update('description')}
        error={shown.description ?? null}
        disabled={save.pending}
      />

      <Select label="Status" options={STATUS_OPTIONS} value={values.isActive} onChange={update('isActive')} disabled={save.pending} />
    </FormModal>
  )
}

export default DesignationForm
