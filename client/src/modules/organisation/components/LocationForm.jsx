import { useState } from 'react'
import {
  createLocation,
  fetchBranches,
  fetchLocations,
  updateLocation,
} from '../../../api/organisation.js'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import Checkbox from '../../../components/ui/Checkbox.jsx'
import Select from '../../../components/ui/Select.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import FormModal from '../../../components/records/FormModal.jsx'
import { describePickerFailure, optionsFrom, useReferenceOptions } from '../../../hooks/useReferenceOptions.js'
import {
  LOCATION_TYPES,
  LOCATION_TYPE_LABELS,
  buildLocationPayload,
  emptyLocationValues,
  locationValuesFrom,
  selectOptions,
} from '../viewModel.js'

const TYPE_OPTIONS = selectOptions(LOCATION_TYPES, LOCATION_TYPE_LABELS)

const STATUS_OPTIONS = [
  { value: 'true', label: 'Active' },
  { value: 'false', label: 'Inactive' },
]

/**
 * Add or edit one location.
 *
 * Contract
 * - props: `record` (a location to edit, or `null` to create), `branchId` (the branch a new location
 *   starts in), `onClose`.
 * - the parent picker only offers locations in the same branch, because a hierarchy that crosses
 *   branches has no meaning in this model. It excludes the record being edited, since a location
 *   cannot be its own parent.
 * - `floorNumber`, `capacity` and the coordinates are sent as numbers, and an empty box clears the
 *   field rather than sending `0`: `null` is what "not set" means on the wire.
 * - nothing here enforces a depth limit, because the approved design defines one for departments
 *   only. The server accepts what it accepts.
 */
function LocationForm({ record = null, branchId = null, onClose }) {
  const creating = record === null
  const [values, setValues] = useState(() =>
    creating ? { ...emptyLocationValues(), branchId: branchId ?? '' } : locationValuesFrom(record),
  )
  const [errors, setErrors] = useState({})
  const { toast } = useToast()

  const save = useMutation(
    (payload) => (creating ? createLocation(payload) : updateLocation(record.id, payload)),
    {
      invalidates: ['locations'],
      onSuccess: () => {
        toast({
          tone: 'success',
          message: creating ? 'The location was created.' : 'The location was saved.',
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
    key: `locations:ref:${values.branchId === '' ? 'all' : values.branchId}`,
    load: ({ signal }) =>
      fetchLocations({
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
    const { value, type, checked } = event.target
    setValues((current) => ({ ...current, [field]: type === 'checkbox' ? checked : value }))
  }

  const submit = async () => {
    const built = buildLocationPayload(values)
    setErrors(built.errors)
    if (built.payload === null) return
    await save.run(built.payload)
  }

  const shown = { ...errors, ...save.fieldErrors }

  return (
    <FormModal
      open
      size="lg"
      title={creating ? 'Add a location' : 'Edit location'}
      description="A location is a place inside a branch: a site, a building, a floor, a room, a desk."
      submitLabel={creating ? 'Create location' : 'Save changes'}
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

      <div className="form-modal__row">
        <Select
          label="Type"
          required
          options={TYPE_OPTIONS}
          placeholder="Choose a type"
          value={values.locationType}
          onChange={update('locationType')}
          error={shown.locationType ?? null}
          disabled={save.pending}
        />
        <Select
          label="Branch"
          options={branchOptions}
          hint={branches.status === 'ready' ? 'Optional, but a location with no branch belongs to none.' : describePickerFailure(branches.status, 'branch', branches.failure)}
          value={values.branchId}
          onChange={update('branchId')}
          error={shown.branchId ?? null}
          disabled={save.pending || branchOptions.length === 0}
        >
          <option value="">No branch</option>
        </Select>
      </div>

      <Select
        label="Parent location"
        options={parentOptions}
        hint={
          siblings.status === 'ready'
            ? 'Leave this empty for a top-level location. Only locations in the same branch are offered.'
            : describePickerFailure(siblings.status, 'location', siblings.failure)
        }
        value={values.parentLocationId}
        onChange={update('parentLocationId')}
        error={shown.parentLocationId ?? null}
        disabled={save.pending || parentOptions.length === 0}
      >
        <option value="">Top-level location</option>
      </Select>

      <div className="form-modal__row">
        <TextField
          label="Floor"
          inputMode="numeric"
          hint="A whole number. Use 0 for the ground floor and −1 for a basement."
          value={values.floorNumber}
          onChange={update('floorNumber')}
          error={shown.floorNumber ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Capacity"
          inputMode="numeric"
          hint="How many people the location holds. Leave empty when it is not limited."
          value={values.capacity}
          onChange={update('capacity')}
          error={shown.capacity ?? null}
          disabled={save.pending}
        />
      </div>

      <Checkbox
        label="This location can be booked"
        checked={values.isBookable === true}
        onChange={update('isBookable')}
        disabled={save.pending}
        hint="Bookable places are offered to meeting and desk booking."
      />

      <div className="form-modal__row">
        <TextField
          label="Address line 1"
          maxLength={200}
          value={values.addressLine1}
          onChange={update('addressLine1')}
          error={shown.addressLine1 ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Address line 2"
          maxLength={200}
          value={values.addressLine2}
          onChange={update('addressLine2')}
          error={shown.addressLine2 ?? null}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row form-modal__row--three">
        <TextField
          label="City"
          maxLength={80}
          value={values.city}
          onChange={update('city')}
          error={shown.city ?? null}
          disabled={save.pending}
        />
        <TextField
          label="State"
          maxLength={80}
          value={values.state}
          onChange={update('state')}
          error={shown.state ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Postal code"
          maxLength={20}
          value={values.postalCode}
          onChange={update('postalCode')}
          error={shown.postalCode ?? null}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row form-modal__row--three">
        <TextField
          label="Country"
          maxLength={80}
          value={values.country}
          onChange={update('country')}
          error={shown.country ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Latitude"
          inputMode="decimal"
          hint="Between −90 and 90."
          value={values.latitude}
          onChange={update('latitude')}
          error={shown.latitude ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Longitude"
          inputMode="decimal"
          hint="Between −180 and 180."
          value={values.longitude}
          onChange={update('longitude')}
          error={shown.longitude ?? null}
          disabled={save.pending}
        />
      </div>

      <Select label="Status" options={STATUS_OPTIONS} value={values.isActive} onChange={update('isActive')} disabled={save.pending} />
    </FormModal>
  )
}

export default LocationForm
