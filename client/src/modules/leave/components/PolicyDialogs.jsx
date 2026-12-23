import { useState } from 'react'
import FormModal from '../../../components/records/FormModal.jsx'
import Checkbox from '../../../components/ui/Checkbox.jsx'
import Select from '../../../components/ui/Select.jsx'
import TextField from '../../../components/ui/TextField.jsx'
import Textarea from '../../../components/ui/Textarea.jsx'
import useMutation from '../../../hooks/useMutation.js'
import {
  assessLeavePolicy,
  createLeaveOverride,
  createLeavePolicy,
  verifyLeavePolicy,
} from '../../../api/leaveAdmin.js'
import { ACCRUAL_FREQUENCIES, accrualFrequencyLabel, unitLabel } from '../viewModel.js'

/**
 * The policy dialogs: create a policy, record statutory verification, record an assessment, and
 * assign a policy to one employee.
 *
 * Contract
 * - **`VERIFIED` is not offered anywhere.** Verification is an evidence-backed call with a reference,
 *   and the server refuses a create body that claims it. The dialog says so instead of leaving the
 *   status out of a list without explanation.
 * - a policy's effective-from date closes the previous active version of the same code the day
 *   before; that is the server's behaviour, so the form asks for a start date and nothing else.
 * - the assignment is a **policy** override, not a day adjustment. It says which policy an employee
 *   follows from a date, and the inflow dialogs next door are what change a number.
 */

const UNIT_OPTIONS = [
  { value: 'WORKING_DAY', label: unitLabel('WORKING_DAY') },
  { value: 'CALENDAR_DAY', label: unitLabel('CALENDAR_DAY') },
]

const FREQUENCY_OPTIONS = ACCRUAL_FREQUENCIES.map((value) => ({
  value,
  label: accrualFrequencyLabel(value),
}))

const ESTABLISHMENT_OPTIONS = [
  { value: '', label: 'Office and factory' },
  { value: 'OFFICE', label: 'Office only' },
  { value: 'FACTORY', label: 'Factory only' },
]

const ASSESSMENT_OPTIONS = [
  { value: 'UNDER_REVIEW', label: 'Under review — nobody has decided yet' },
  { value: 'NOT_APPLICABLE', label: 'No statutory floor applies' },
]

function emptyPolicyValues(leaveTypeId = '') {
  return {
    code: '',
    name: '',
    leaveTypeId,
    establishmentType: '',
    entitlementUnit: 'WORKING_DAY',
    annualEntitlementDays: '',
    statutoryMinimumDays: '',
    statutoryNote: '',
    accrualFrequency: 'MONTHLY',
    accrualAmount: '',
    maxBalanceDays: '',
    carryForwardLimitDays: '',
    carryForwardExpiryMonths: '',
    minServiceDays: '',
    requiresConfirmation: false,
    noticeDays: '',
    maxDaysPerRequest: '',
    allowHalfDay: true,
    requiresDocument: false,
    effectiveFrom: '',
    isActive: true,
  }
}

/** An empty string means "not set", which the API models as `null`, never as zero. */
function optionalNumber(value) {
  const trimmed = String(value ?? '').trim()
  if (trimmed === '') return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

function optionalInteger(value) {
  const parsed = optionalNumber(value)
  return parsed === null ? null : Math.trunc(parsed)
}

function buildPolicyPayload(values) {
  const errors = {}

  if (values.code.trim().length < 2) errors.code = 'A code of 2 to 32 characters, such as ANNUAL-OFFICE.'
  if (values.name.trim().length < 2) errors.name = 'A name of 2 to 120 characters.'
  if (values.leaveTypeId === '') errors.leaveTypeId = 'Choose the leave type this policy belongs to.'

  const entitlement = optionalNumber(values.annualEntitlementDays)
  if (entitlement === null || entitlement < 0 || entitlement > 366) {
    errors.annualEntitlementDays = 'A full-year grant between 0 and 366 days.'
  }

  const accrual = optionalNumber(values.accrualAmount)
  if (accrual === null || accrual < 0 || accrual > 366) {
    errors.accrualAmount = 'Days per period, between 0 and 366. Zero is legitimate for a type that does not accrue.'
  }

  if (values.effectiveFrom.trim() === '') errors.effectiveFrom = 'The day this policy starts applying.'

  if (Object.keys(errors).length > 0) return { payload: null, errors }

  return {
    errors: {},
    payload: {
      code: values.code.trim().toUpperCase(),
      name: values.name.trim(),
      leaveTypeId: values.leaveTypeId,
      establishmentType: values.establishmentType === '' ? null : values.establishmentType,
      entitlementUnit: values.entitlementUnit,
      annualEntitlementDays: entitlement,
      statutoryMinimumDays: optionalNumber(values.statutoryMinimumDays),
      statutoryNote: values.statutoryNote.trim() === '' ? null : values.statutoryNote.trim(),
      accrualFrequency: values.accrualFrequency,
      accrualAmount: accrual,
      maxBalanceDays: optionalNumber(values.maxBalanceDays),
      carryForwardLimitDays: optionalNumber(values.carryForwardLimitDays),
      carryForwardExpiryMonths: optionalInteger(values.carryForwardExpiryMonths),
      minServiceDays: optionalInteger(values.minServiceDays),
      requiresConfirmation: values.requiresConfirmation === true,
      noticeDays: optionalInteger(values.noticeDays),
      maxDaysPerRequest: optionalNumber(values.maxDaysPerRequest),
      allowHalfDay: values.allowHalfDay === true,
      requiresDocument: values.requiresDocument === true,
      effectiveFrom: values.effectiveFrom.trim(),
      isActive: values.isActive === true,
    },
  }
}

function PolicyDialog({ leaveTypes, defaultLeaveTypeId = '', onClose }) {
  const [values, setValues] = useState(() => emptyPolicyValues(defaultLeaveTypeId))
  const [errors, setErrors] = useState({})

  const save = useMutation(createLeavePolicy, { invalidates: ['leave'], onSuccess: onClose })

  const update = (field) => (event) => {
    const { value, type, checked } = event.target
    setValues((current) => ({ ...current, [field]: type === 'checkbox' ? checked : value }))
  }

  const submit = async () => {
    const built = buildPolicyPayload(values)
    setErrors(built.errors)
    if (built.payload === null) return
    await save.run(built.payload)
  }

  const shown = { ...errors, ...save.fieldErrors }

  return (
    <FormModal
      open
      size="lg"
      title="Add a leave policy"
      description="A versioned entitlement: who it applies to, how much it grants, and how it accrues. Saving closes the previous version of the same code the day before it starts."
      submitLabel="Create policy"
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
          hint="Reusing a code creates the next version of that policy."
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
          label="Leave type"
          required
          options={leaveTypes.map((type) => ({ value: type.id, label: `${type.name} (${type.code})` }))}
          placeholder="Choose a leave type"
          value={values.leaveTypeId}
          onChange={update('leaveTypeId')}
          error={shown.leaveTypeId ?? null}
          disabled={save.pending}
        />
        <Select
          label="Applies to"
          options={ESTABLISHMENT_OPTIONS}
          value={values.establishmentType}
          onChange={update('establishmentType')}
          hint="A policy with an establishment applies only to employees in it."
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <Select
          label="Counted in"
          required
          options={UNIT_OPTIONS}
          value={values.entitlementUnit}
          onChange={update('entitlementUnit')}
          disabled={save.pending}
        />
        <TextField
          label="Full-year grant"
          type="number"
          required
          step="0.01"
          min={0}
          max={366}
          value={values.annualEntitlementDays}
          onChange={update('annualEntitlementDays')}
          error={shown.annualEntitlementDays ?? null}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <Select
          label="Accrual"
          required
          options={FREQUENCY_OPTIONS}
          value={values.accrualFrequency}
          onChange={update('accrualFrequency')}
          disabled={save.pending}
        />
        <TextField
          label="Days per period"
          type="number"
          required
          step="0.01"
          min={0}
          max={366}
          hint="0 for a type that carries no entitlement, such as unpaid leave."
          value={values.accrualAmount}
          onChange={update('accrualAmount')}
          error={shown.accrualAmount ?? null}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <TextField
          label="Highest balance"
          type="number"
          step="0.01"
          min={0}
          max={366}
          hint="Optional cap. Empty means no ceiling."
          value={values.maxBalanceDays}
          onChange={update('maxBalanceDays')}
          error={shown.maxBalanceDays ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Carried forward at most"
          type="number"
          step="0.01"
          min={0}
          max={366}
          hint="Optional. Empty means nothing carries over."
          value={values.carryForwardLimitDays}
          onChange={update('carryForwardLimitDays')}
          error={shown.carryForwardLimitDays ?? null}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <TextField
          label="Carry expires after"
          type="number"
          min={1}
          max={24}
          hint="Months. Optional."
          value={values.carryForwardExpiryMonths}
          onChange={update('carryForwardExpiryMonths')}
          error={shown.carryForwardExpiryMonths ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Notice required"
          type="number"
          min={0}
          max={365}
          hint="Days of notice. Optional."
          value={values.noticeDays}
          onChange={update('noticeDays')}
          error={shown.noticeDays ?? null}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <TextField
          label="Longest single request"
          type="number"
          step="0.01"
          min={0}
          max={366}
          hint="Optional, in the unit above."
          value={values.maxDaysPerRequest}
          onChange={update('maxDaysPerRequest')}
          error={shown.maxDaysPerRequest ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Minimum service"
          type="number"
          min={0}
          max={3650}
          hint="Days before this type is available. Optional."
          value={values.minServiceDays}
          onChange={update('minServiceDays')}
          error={shown.minServiceDays ?? null}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <TextField
          label="Statutory minimum"
          type="number"
          step="0.01"
          min={0}
          max={366}
          hint="The legal floor, kept apart from the company grant. Empty when none is established."
          value={values.statutoryMinimumDays}
          onChange={update('statutoryMinimumDays')}
          error={shown.statutoryMinimumDays ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Applies from"
          type="date"
          required
          value={values.effectiveFrom}
          onChange={update('effectiveFrom')}
          error={shown.effectiveFrom ?? null}
          disabled={save.pending}
        />
      </div>

      <Textarea
        label="Statutory note"
        rows={2}
        maxLength={300}
        hint="Optional. A figure nobody has verified is recorded as awaiting verification with this note beside it."
        value={values.statutoryNote}
        onChange={update('statutoryNote')}
        error={shown.statutoryNote ?? null}
        disabled={save.pending}
      />

      <div className="form-modal__row">
        <Checkbox
          label="Half days allowed"
          checked={values.allowHalfDay}
          onChange={update('allowHalfDay')}
          disabled={save.pending}
        />
        <Checkbox
          label="A document is required"
          checked={values.requiresDocument}
          onChange={update('requiresDocument')}
          disabled={save.pending}
        />
      </div>

      <div className="form-modal__row">
        <Checkbox
          label="Only after confirmation"
          checked={values.requiresConfirmation}
          onChange={update('requiresConfirmation')}
          disabled={save.pending}
          hint="The employee must have passed probation."
        />
        <Checkbox
          label="In force"
          checked={values.isActive}
          onChange={update('isActive')}
          disabled={save.pending}
        />
      </div>
    </FormModal>
  )
}

function VerifyPolicyDialog({ policy, onClose }) {
  const [values, setValues] = useState({ reference: '', note: '', statutoryMinimumDays: '' })
  const [errors, setErrors] = useState({})

  const save = useMutation(verifyLeavePolicy, { invalidates: ['leave'], onSuccess: onClose })

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const submit = async () => {
    const found = {}
    if (values.reference.trim().length < 8) found.reference = 'The evidence this figure rests on, in at least 8 characters.'
    if (values.note.trim().length > 300) found.note = 'Keep the note to 300 characters or fewer.'

    setErrors(found)
    if (Object.keys(found).length > 0) return

    await save.run(policy.id, {
      reference: values.reference.trim(),
      note: values.note.trim() === '' ? undefined : values.note.trim(),
      statutoryMinimumDays: values.statutoryMinimumDays.trim() === '' ? undefined : Number(values.statutoryMinimumDays),
    })
  }

  const shown = { ...errors, ...save.fieldErrors }

  return (
    <FormModal
      open
      title="Record statutory verification"
      description={`${policy.name} — the figure becomes VERIFIED against the evidence recorded here.`}
      submitLabel="Record verification"
      pending={save.pending}
      failure={save.failure}
      fieldErrors={save.fieldErrors}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField
        label="Evidence reference"
        required
        maxLength={120}
        hint="A gazette number, a counsel opinion, a dated circular."
        value={values.reference}
        onChange={update('reference')}
        error={shown.reference ?? null}
        disabled={save.pending}
      />

      <TextField
        label="Confirmed floor"
        type="number"
        step="0.01"
        min={0}
        max={366}
        hint="Only when the policy carries no statutory figure yet."
        value={values.statutoryMinimumDays}
        onChange={update('statutoryMinimumDays')}
        error={shown.statutoryMinimumDays ?? null}
        disabled={save.pending}
      />

      <Textarea
        label="Note"
        rows={3}
        maxLength={300}
        value={values.note}
        onChange={update('note')}
        error={shown.note ?? null}
        disabled={save.pending}
      />
    </FormModal>
  )
}

function AssessmentDialog({ policy, onClose }) {
  const [values, setValues] = useState({ status: 'UNDER_REVIEW', note: '' })
  const [errors, setErrors] = useState({})

  const save = useMutation(assessLeavePolicy, { invalidates: ['leave'], onSuccess: onClose })

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const submit = async () => {
    const found = {}
    const note = values.note.trim()

    if (note.length < 10) found.note = 'Say what was assessed, in at least 10 characters.'
    else if (note.length > 300) found.note = 'Keep the note to 300 characters or fewer.'

    setErrors(found)
    if (Object.keys(found).length > 0) return

    await save.run(policy.id, { status: values.status, note })
  }

  const shown = { ...errors, ...save.fieldErrors }

  return (
    <FormModal
      open
      title="Record a statutory assessment"
      description={`${policy.name} — whether a legal floor applies at all. This is not verification: no figure is confirmed here.`}
      submitLabel="Record the assessment"
      pending={save.pending}
      failure={save.failure}
      fieldErrors={save.fieldErrors}
      onSubmit={submit}
      onClose={onClose}
    >
      <Select
        label="Assessment"
        required
        options={ASSESSMENT_OPTIONS}
        value={values.status}
        onChange={update('status')}
        disabled={save.pending}
      />

      <Textarea
        label="What was assessed"
        required
        rows={3}
        maxLength={300}
        value={values.note}
        onChange={update('note')}
        error={shown.note ?? null}
        disabled={save.pending}
      />
    </FormModal>
  )
}

function OverrideDialog({ employees, policies, onClose }) {
  const [values, setValues] = useState({ employeeId: '', leavePolicyId: '', effectiveFrom: '', effectiveTo: '', overrideReason: '' })
  const [errors, setErrors] = useState({})

  const save = useMutation(createLeaveOverride, { invalidates: ['leave'], onSuccess: onClose })

  const update = (field) => (event) => {
    const { value } = event.target
    setValues((current) => ({ ...current, [field]: value }))
  }

  const submit = async () => {
    const found = {}
    if (values.employeeId === '') found.employeeId = 'Choose the employee.'
    if (values.leavePolicyId === '') found.leavePolicyId = 'Choose the policy they follow.'
    if (values.effectiveFrom.trim() === '') found.effectiveFrom = 'The day the assignment starts.'

    setErrors(found)
    if (Object.keys(found).length > 0) return

    await save.run({
      employeeId: values.employeeId,
      leavePolicyId: values.leavePolicyId,
      effectiveFrom: values.effectiveFrom.trim(),
      effectiveTo: values.effectiveTo.trim() === '' ? null : values.effectiveTo.trim(),
      overrideReason: values.overrideReason.trim() === '' ? null : values.overrideReason.trim(),
    })
  }

  const shown = { ...errors, ...save.fieldErrors }

  return (
    <FormModal
      open
      size="lg"
      title="Assign a policy to an employee"
      description="Which policy one employee follows, from which day. This is a policy assignment, not a correction to their balance."
      submitLabel="Assign the policy"
      pending={save.pending}
      failure={save.failure}
      fieldErrors={save.fieldErrors}
      onSubmit={submit}
      onClose={onClose}
    >
      <Select
        label="Employee"
        required
        options={employees.map((row) => ({
          value: row.id,
          label: `${[row.firstName, row.lastName].filter(Boolean).join(' ')} — ${row.employeeNumber}`,
        }))}
        placeholder="Choose an employee"
        value={values.employeeId}
        onChange={update('employeeId')}
        error={shown.employeeId ?? null}
        disabled={save.pending}
      />

      <Select
        label="Policy"
        required
        options={policies.map((policy) => ({
          value: policy.id,
          label: `${policy.name} (${policy.code} v${policy.version})`,
        }))}
        placeholder="Choose a policy"
        value={values.leavePolicyId}
        onChange={update('leavePolicyId')}
        error={shown.leavePolicyId ?? null}
        disabled={save.pending}
      />

      <div className="form-modal__row">
        <TextField
          label="From"
          type="date"
          required
          value={values.effectiveFrom}
          onChange={update('effectiveFrom')}
          error={shown.effectiveFrom ?? null}
          disabled={save.pending}
        />
        <TextField
          label="Until"
          type="date"
          hint="Optional. Empty means it stays in force."
          value={values.effectiveTo}
          onChange={update('effectiveTo')}
          error={shown.effectiveTo ?? null}
          disabled={save.pending}
        />
      </div>

      <Textarea
        label="Why this employee"
        rows={2}
        maxLength={300}
        hint="Optional, and the only place the reason is kept."
        value={values.overrideReason}
        onChange={update('overrideReason')}
        error={shown.overrideReason ?? null}
        disabled={save.pending}
      />
    </FormModal>
  )
}

export { AssessmentDialog, OverrideDialog, PolicyDialog, VerifyPolicyDialog }

export default PolicyDialog
