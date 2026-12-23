import { useState } from 'react'
import { createBranch, fetchLocations, updateBranch } from '../../../api/organisation.js'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import Select from '../../../components/ui/Select.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import FormModal from '../../../components/records/FormModal.jsx'
import { describePickerFailure, optionsFrom, useReferenceOptions } from '../../../hooks/useReferenceOptions.js'
import {
  BRANCH_TYPES,
  BRANCH_TYPE_LABELS,
  branchValuesFrom,
  buildBranchPayload,
  emptyBranchValues,
  selectOptions,
} from '../viewModel.js'

const TYPE_OPTIONS = selectOptions(BRANCH_TYPES, BRANCH_TYPE_LABELS)

const STATUS_OPTIONS = [
  { value: 'true', label: 'Active' },
  { value: 'false', label: 'Inactive' },
]

/**
 * Add or edit one branch.
 *
 * Contract
 * - props: `record` (a branch to edit, or `null` to create), `organisationId`, `onClose`.
 * - the payload is built by `buildBranchPayload`, which mirrors the server's own field limits; a
 *   message the server still sends lands under the field it names, because `useMutation` keeps
 *   `fieldErrors` from the API's `details` array.
 * - `organisationId` is sent on create only. A branch moving between organisations is not an
 *   operation this screen offers, and the server would accept a field that silently re-homes it.
 * - a successful save bumps `branches`, which reloads every branch list and every picker showing
 *   branches, then closes the dialog and confirms with a toast — the toast is raised only after the
 *   server answered.
 */
function BranchForm({ record = null, organisationId = null, onClose }) {
  const creating = record === null
  const [values, setValues] = useState(() => (creating ? emptyBranchValues() : branchValuesFrom(record)))
  const [errors, setErrors] = useState({})
  const { toast } = useToast()

  // The registered address is a location, so the picker asks the location list. A caller without
  // `location.read` gets an explanation, not an empty select that looks like an empty table.
  const locations = useReferenceOptions({
    key: 'locations:ref',
    load: ({ signal }) => fetchLocations({ pageSize: 100, signal }),
  })
  const addressOptions = optionsFrom(locations.rows, (row) => `${row.code} — ${row.name}`)
  const addressNote =
    locations.status === 'ready'
      ? 'Optional. A branch may be registered at one of its locations.'
      : describePickerFailure(locations.status, 'location', locations.failure)

  const save = useMutation(
    (payload) => (creating ? createBranch(payload) : updateBranch(record.id, payload)),
    {
      invalidates: ['branches'],
      onSuccess: () => {
        toast({
          tone: 'success',
          message: creating ? 'The branch was created.' : 'The branch was saved.',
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
    const built = buildBranchPayload(values, creating ? { organisationId } : {})
    setErrors(built.errors)
    if (built.payload === null) return
    await save.run(built.payload)
  }

  const shown = { ...errors, ...save.fieldErrors }

  return (
    <FormModal
      open
      title={creating ? 'Add a branch' : 'Edit branch'}
      description={
        creating
          ? 'A branch is where the organisation runs from: a head office, a regional office, a plant.'
          : 'Changes are saved to the branch every list and picker reads.'
      }
      submitLabel={creating ? 'Create branch' : 'Save changes'}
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
          hint="Short and stable, such as HQ or NORTH. At most 24 characters."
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

      <div className="form-modal__row">
        <Select
          label="Type"
          required
          options={TYPE_OPTIONS}
          placeholder="Choose a type"
          value={values.branchType}
          onChange={update('branchType')}
          error={shown.branchType ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Timezone"
          maxLength={64}
          hint="An IANA name, such as Europe/London."
          value={values.timezone}
          onChange={update('timezone')}
          error={shown.timezone ?? null}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <TextField
          label="Cost centre"
          maxLength={32}
          value={values.costCenterCode}
          onChange={update('costCenterCode')}
          error={shown.costCenterCode ?? null}
          disabled={save.pending}
        />
        <Select
          label="Status"
          options={STATUS_OPTIONS}
          value={values.isActive}
          onChange={update('isActive')}
          hint="An inactive branch stays on file but is not offered for new records."
          disabled={save.pending}
        />
      </div>

      <Select
        label="Registered address"
        options={addressOptions}
        hint={addressNote}
        value={values.addressLocationId}
        onChange={update('addressLocationId')}
        error={shown.addressLocationId ?? null}
        disabled={save.pending || addressOptions.length === 0}
      >
        <option value="">No registered address</option>
      </Select>
    </FormModal>
  )
}

export default BranchForm
