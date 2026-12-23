import { useState } from 'react'
import { updateOrganisation } from '../../../api/organisation.js'
import { useMutation } from '../../../hooks/useMutation.js'
import { useToast } from '../../../hooks/useToast.js'
import Select from '../../../components/ui/Select.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import FormModal from '../../../components/records/FormModal.jsx'
import {
  buildOrganisationPayload,
  monthOptions,
  organisationValuesFrom,
} from '../viewModel.js'

const MONTH_OPTIONS = monthOptions()

const STATUS_OPTIONS = [
  { value: 'true', label: 'Active' },
  { value: 'false', label: 'Inactive' },
]

/**
 * Edit the organisation record.
 *
 * Contract
 * - props: `record` (the loaded organisation), `onClose`.
 * - `taxIdentifier` is absent on purpose: the server stores it as ciphertext and rejects a plaintext
 *   write, so a field here could only ever produce an error. The record's own screen says where the
 *   value went rather than showing an empty box labelled with its name.
 * - the payload is validated against the same limits the server applies, and the currency is upper-
 *   cased before it is sent because ISO 4217 codes are upper case and the server checks the pattern.
 */
function OrganisationForm({ record, onClose }) {
  const [values, setValues] = useState(() => organisationValuesFrom(record))
  const [errors, setErrors] = useState({})
  const { toast } = useToast()

  const save = useMutation((payload) => updateOrganisation(record.id, payload), {
    invalidates: ['organisation'],
    onSuccess: () => {
      toast({ tone: 'success', message: 'The organisation was saved.' })
      onClose()
    },
  })

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const submit = async () => {
    const built = buildOrganisationPayload(values)
    setErrors(built.errors)
    if (built.payload === null) return
    await save.run(built.payload)
  }

  const shown = { ...errors, ...save.fieldErrors }

  return (
    <FormModal
      open
      title="Edit organisation"
      description="The legal record every branch, department and position ultimately belongs to."
      submitLabel="Save changes"
      pending={save.pending}
      failure={save.failure}
      fieldErrors={save.fieldErrors}
      onSubmit={submit}
      onClose={onClose}
    >
      <div className="form-modal__row">
        <TextField
          label="Legal name"
          required
          maxLength={200}
          value={values.legalName}
          onChange={update('legalName')}
          error={shown.legalName ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Display name"
          required
          maxLength={120}
          hint="Short enough for a header, and what most screens show."
          value={values.displayName}
          onChange={update('displayName')}
          error={shown.displayName ?? null}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <TextField
          label="Registration number"
          maxLength={64}
          value={values.registrationNumber}
          onChange={update('registrationNumber')}
          error={shown.registrationNumber ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Default currency"
          required
          maxLength={3}
          hint="A three-letter ISO 4217 code, such as USD or EUR."
          value={values.defaultCurrency}
          onChange={update('defaultCurrency')}
          error={shown.defaultCurrency ?? null}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <TextField
          label="Timezone"
          required
          maxLength={64}
          hint="An IANA name, such as Europe/London."
          value={values.timezone}
          onChange={update('timezone')}
          error={shown.timezone ?? null}
          disabled={save.pending}
        />
        <Select
          label="Fiscal year starts"
          required
          options={MONTH_OPTIONS}
          value={values.fiscalYearStartMonth}
          onChange={update('fiscalYearStartMonth')}
          error={shown.fiscalYearStartMonth ?? null}
          disabled={save.pending}
        />
      </div>

      <Select label="Status" options={STATUS_OPTIONS} value={values.isActive} onChange={update('isActive')} disabled={save.pending} />
    </FormModal>
  )
}

export default OrganisationForm
