import { useState } from 'react'
import { createEmployee, fetchEmployees, updateEmployee } from '../../../api/employees.js'
import { fetchBranches, fetchDepartments, fetchPositions } from '../../../api/organisation.js'
import Button from '../../../components/ui/Button.jsx'
import InlineNotice from '../../../components/ui/InlineNotice.jsx'
import Select from '../../../components/ui/Select.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import FormModal from '../../../components/records/FormModal.jsx'
import { useMutation } from '../../../hooks/useMutation.js'
import { optionsFrom, useReferenceOptions } from '../../../hooks/useReferenceOptions.js'
import { useToast } from '../../../hooks/useToast.js'
import { useEmploymentReferences } from '../useEmployees.js'
import {
  buildCreatePayload,
  buildUpdatePayload,
  employeeCategoryOptions,
  employeeValuesFrom,
  emptyEmployeeValues,
  genderOptions,
  maritalStatusOptions,
  statusOptions,
  typeOptions,
} from '../viewModel.js'

/**
 * Add or edit one employee.
 *
 * Contract
 * - props: `record` (a profile to edit, or `null` to create), `onClose`.
 * - the create body names a position and lets the server derive the branch and department from it
 *   (BR-03), so neither is a field. Both are shown as read-only text the moment a position is chosen,
 *   which is the only way to answer "where will this person be?" without offering a control the
 *   server would ignore.
 * - the edit body carries personal details, contact details and the category. Position, employment
 *   type, employment status, manager, hire date and confirmation date are create-only on the API;
 *   changing them is a lifecycle operation on the profile, and the dialog says so rather than showing
 *   fields whose values the server would discard.
 * - employment status and type have no dictionary endpoint, so the pickers offer the values in use
 *   (see `useEmploymentReferences`). When nothing is in use — a deployment with no employees yet —
 *   the field accepts an identifier typed by hand, and says why.
 */
function EmployeeForm({ record = null, onClose }) {
  const creating = record === null
  const [values, setValues] = useState(() => (creating ? emptyEmployeeValues() : employeeValuesFrom(record)))
  const [errors, setErrors] = useState({})
  const [manualStatus, setManualStatus] = useState(false)
  const [manualType, setManualType] = useState(false)
  const { toast } = useToast()

  const references = useEmploymentReferences()

  const positions = useReferenceOptions({
    key: 'positions:ref',
    load: ({ signal }) => fetchPositions({ pageSize: 100, signal }),
  })
  const departments = useReferenceOptions({
    key: 'departments:ref',
    load: ({ signal }) => fetchDepartments({ pageSize: 100, signal }),
  })
  const branches = useReferenceOptions({
    key: 'branches:ref',
    load: ({ signal }) => fetchBranches({ pageSize: 100, signal }),
  })
  const colleagues = useReferenceOptions({
    key: 'employees:ref',
    load: ({ signal }) => fetchEmployees({ pageSize: 100, sort: 'lastName', order: 'asc', signal }),
  })

  const save = useMutation(
    (payload) => (creating ? createEmployee(payload) : updateEmployee(record.id, payload)),
    {
      invalidates: ['employees'],
      onSuccess: () => {
        toast({ tone: 'success', message: creating ? 'The employee was created.' : 'The employee was saved.' })
        onClose()
      },
    },
  )

  const positionOptions = optionsFrom(positions.rows, (row) =>
    row.titleOverride === null ? row.code : `${row.code} — ${row.titleOverride}`,
  )
  const colleagueOptions = optionsFrom(
    colleagues.rows.filter((row) => row.id !== record?.id),
    (row) => `${row.employeeNumber} — ${row.name.firstName} ${row.name.lastName}`,
  )

  // Where the chosen position puts this person. Read from the position row the server returned, so
  // the sentence and the saved record agree.
  const selectedPosition = positions.rows.find((row) => row.id === values.positionId) ?? null
  const derivedDepartment =
    selectedPosition === null ? null : (departments.rows.find((row) => row.id === selectedPosition.departmentId) ?? null)
  const derivedBranch =
    derivedDepartment === null ? null : (branches.rows.find((row) => row.id === derivedDepartment.branchId) ?? null)

  const derivedSentence =
    selectedPosition === null
      ? 'Choose a position to see the branch and department it belongs to.'
      : `${derivedDepartment?.name ?? 'Department not readable'} · ${derivedBranch?.name ?? 'Branch not readable'}`

  const statusChoices = statusOptions(references.statuses)
  const typeChoices = typeOptions(references.types)
  const noStatusesObserved = references.status === 'ready' && statusChoices.length === 0
  const noTypesObserved = references.status === 'ready' && typeChoices.length === 0

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const submit = async () => {
    const built = creating ? buildCreatePayload(values) : buildUpdatePayload(values)
    setErrors(built.errors)
    if (built.payload === null) return
    await save.run(built.payload)
  }

  const shown = { ...errors, ...save.fieldErrors }
  const disabled = save.pending

  return (
    <FormModal
      open
      title={creating ? 'Add an employee' : `Edit ${record.personal?.firstName ?? ''} ${record.personal?.lastName ?? ''}`.trim()}
      description={
        creating
          ? 'The branch and department follow the position. The employment starts on the hire date, not on a date chosen here.'
          : 'Personal details, contact details and the category. A position or status change is an employment action, taken from the profile.'
      }
      submitLabel={creating ? 'Create employee' : 'Save changes'}
      pending={save.pending}
      failure={save.failure}
      fieldErrors={save.fieldErrors}
      onSubmit={submit}
      onClose={onClose}
      size="lg"
    >
      {creating ? null : (
        <InlineNotice tone="info" title="What this form does not change" className="form-modal__notice">
          <p>
            Position, employment type, employment status, manager, hire date and confirmation date are set when the
            employee is created. Confirmation, transfer, promotion, a status change and termination are employment
            actions on the profile, and each one is recorded with its own effective date.
          </p>
        </InlineNotice>
      )}

      <div className="form-modal__row">
        <TextField
          label="Employee number"
          required
          maxLength={32}
          hint={creating ? 'Permanent. It cannot be changed once the record exists.' : undefined}
          value={values.employeeNumber}
          onChange={update('employeeNumber')}
          error={shown.employeeNumber ?? null}
          disabled={disabled || !creating}
        />
        <Select
          label="Category"
          required
          options={employeeCategoryOptions()}
          placeholder="Choose a category"
          value={values.employeeCategory}
          onChange={update('employeeCategory')}
          error={shown.employeeCategory ?? null}
          disabled={disabled}
        />
      </div>

      <div className="form-modal__row form-modal__row--three">
        <TextField
          label="First name"
          required
          maxLength={80}
          value={values.firstName}
          onChange={update('firstName')}
          error={shown.firstName ?? null}
          disabled={disabled}
        />
        <TextField
          label="Middle name"
          maxLength={80}
          value={values.middleName}
          onChange={update('middleName')}
          error={shown.middleName ?? null}
          disabled={disabled}
        />
        <TextField
          label="Last name"
          required
          maxLength={80}
          value={values.lastName}
          onChange={update('lastName')}
          error={shown.lastName ?? null}
          disabled={disabled}
        />
      </div>

      <div className="form-modal__row form-modal__row--three">
        <TextField
          label="Known as"
          maxLength={80}
          hint="Optional. The name the person is called by."
          value={values.preferredName}
          onChange={update('preferredName')}
          error={shown.preferredName ?? null}
          disabled={disabled}
        />
        <TextField
          label="Date of birth"
          type="date"
          required
          value={values.dateOfBirth}
          onChange={update('dateOfBirth')}
          error={shown.dateOfBirth ?? null}
          disabled={disabled}
        />
        <Select
          label="Gender"
          required
          options={genderOptions()}
          placeholder="Choose"
          value={values.gender}
          onChange={update('gender')}
          error={shown.gender ?? null}
          disabled={disabled}
        />
      </div>

      <div className="form-modal__row form-modal__row--three">
        <Select
          label="Marital status"
          options={maritalStatusOptions()}
          value={values.maritalStatus}
          onChange={update('maritalStatus')}
          error={shown.maritalStatus ?? null}
          disabled={disabled}
        >
          <option value="">Not recorded</option>
        </Select>
        <TextField
          label="Nationality"
          maxLength={80}
          value={values.nationality}
          onChange={update('nationality')}
          error={shown.nationality ?? null}
          disabled={disabled}
        />
      </div>

      <div className="form-modal__row">
        <TextField
          label="Work email"
          type="email"
          maxLength={160}
          value={values.workEmail}
          onChange={update('workEmail')}
          error={shown.workEmail ?? null}
          disabled={disabled}
        />
        <TextField
          label="Work phone"
          maxLength={32}
          value={values.workPhone}
          onChange={update('workPhone')}
          error={shown.workPhone ?? null}
          disabled={disabled}
        />
      </div>

      <div className="form-modal__row">
        <TextField
          label="Personal email"
          type="email"
          maxLength={160}
          value={values.personalEmail}
          onChange={update('personalEmail')}
          error={shown.personalEmail ?? null}
          disabled={disabled}
        />
        <TextField
          label="Personal phone"
          maxLength={32}
          value={values.personalPhone}
          onChange={update('personalPhone')}
          error={shown.personalPhone ?? null}
          disabled={disabled}
        />
      </div>

      {creating ? (
        <>
          <Select
            label="Position"
            required
            options={positionOptions}
            placeholder="Choose a position"
            hint={derivedSentence}
            value={values.positionId}
            onChange={update('positionId')}
            error={shown.positionId ?? null}
            disabled={disabled || positionOptions.length === 0}
          />

          <div className="form-modal__row">
            <ReferenceField
              label="Employment type"
              noun="employment type"
              options={typeChoices}
              value={values.employmentTypeId}
              onChange={update('employmentTypeId')}
              error={shown.employmentTypeId ?? null}
              disabled={disabled}
              manual={manualType || noTypesObserved}
              onToggleManual={() => setManualType((current) => !current)}
              observed={typeChoices.length > 0}
              readStatus={references.status}
            />
            <ReferenceField
              label="Employment status"
              noun="employment status"
              options={statusChoices}
              value={values.employmentStatusId}
              onChange={update('employmentStatusId')}
              error={shown.employmentStatusId ?? null}
              disabled={disabled}
              manual={manualStatus || noStatusesObserved}
              onToggleManual={() => setManualStatus((current) => !current)}
              observed={statusChoices.length > 0}
              readStatus={references.status}
            />
          </div>

          <div className="form-modal__row form-modal__row--three">
            <Select
              label="Manager"
              options={colleagueOptions}
              hint="Optional. The person this employee reports to."
              value={values.managerEmployeeId}
              onChange={update('managerEmployeeId')}
              error={shown.managerEmployeeId ?? null}
              disabled={disabled || colleagueOptions.length === 0}
            >
              <option value="">No manager</option>
            </Select>
            <TextField
              label="Hire date"
              type="date"
              required
              value={values.hireDate}
              onChange={update('hireDate')}
              error={shown.hireDate ?? null}
              disabled={disabled}
            />
            <TextField
              label="Confirmation date"
              type="date"
              hint="Optional. Leave empty while the employee is on probation."
              value={values.confirmationDate}
              onChange={update('confirmationDate')}
              error={shown.confirmationDate ?? null}
              disabled={disabled}
            />
          </div>
        </>
      ) : null}
    </FormModal>
  )
}

/**
 * A picker for a value the API publishes no list of.
 *
 * Two states, and the second exists for a reason: a deployment with no employees has no status that
 * could be observed, so a list-only field would make the first record impossible to create. The
 * toggle is a button rather than a text box beside a select, because two controls for one value
 * invites filling in both.
 */
function ReferenceField({
  label,
  noun,
  options,
  value,
  onChange,
  error,
  disabled,
  manual,
  onToggleManual,
  observed,
  readStatus,
}) {
  const hint = observed
    ? `Only ${noun}s already in use are listed. The API publishes no ${noun} list.`
    : readStatus === 'forbidden'
      ? `Your account cannot read employees, so no ${noun} could be discovered. Enter its identifier.`
      : `No ${noun} is in use yet, and the API publishes no ${noun} list. Enter its identifier.`

  return (
    <>
      {manual ? (
        <TextField
          label={label}
          required
          hint={hint}
          value={value}
          onChange={onChange}
          error={error}
          disabled={disabled}
        />
      ) : (
        <Select
          label={label}
          required
          options={options}
          placeholder={`Choose an ${noun}`}
          hint={hint}
          value={value}
          onChange={onChange}
          error={error}
          disabled={disabled || options.length === 0}
        />
      )}
      <p className="form-modal__toggle">
        <Button size="sm" variant="quiet" onClick={onToggleManual} disabled={disabled}>
          {manual ? 'Choose from the list instead' : 'Enter an identifier instead'}
        </Button>
      </p>
    </>
  )
}

export default EmployeeForm
