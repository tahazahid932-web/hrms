import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  EMPLOYEE_CATEGORIES,
  EMPLOYEE_CREATE_RULES,
  EMPLOYEE_UPDATE_RULES,
  GENDERS,
  MARITAL_STATUSES,
} from './support/serverContracts.js'
import {
  EMPLOYEE_CATEGORIES as CLIENT_CATEGORIES,
  EMPLOYEE_CATEGORY_LABELS,
  GENDERS as CLIENT_GENDERS,
  GENDER_LABELS,
  MARITAL_STATUSES as CLIENT_MARITAL_STATUSES,
  MARITAL_STATUS_LABELS,
  businessDate,
  buildCreatePayload,
  buildUpdatePayload,
  employeeCategoryOptions,
  employeeValuesFrom,
  emptyEmployeeValues,
  fullName,
  genderOptions,
  knownName,
  maritalStatusOptions,
  referenceLabel,
} from '../src/modules/employees/viewModel.js'
import { formatBusinessDate } from '../src/lib/format.js'

/**
 * The employee form and its write bodies.
 *
 * Three things are worth testing here, and each of them would otherwise be guessed at:
 *
 * - **The vocabularies match the schema.** A gender code the client offers but the enum does not
 *   have is a `400` nobody can explain; the copies are compared against the server's own arrays.
 * - **The bodies match the server's rules.** The create and update rule sets are imported from the
 *   server, so "does this body get accepted?" is answered by the same object the validator uses:
 *   every required field is sent, and no field outside the set is.
 * - **A blank optional field clears a value.** `null`, not `''` and not absent, is how the update
 *   body removes something the record used to hold.
 */

const SCHEMA = readFileSync(new URL('../../server/prisma/schema.prisma', import.meta.url), 'utf8')

/** The members of one Prisma enum, in declaration order. */
function schemaEnum(name) {
  const match = new RegExp(`enum ${name} \\{([^}]*)\\}`, 'u').exec(SCHEMA)
  assert.ok(match !== null, `${name} is not declared in the schema`)
  return match[1]
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('//'))
}

/** A create body that the server would accept, so a test can vary one thing at a time. */
function validCreate() {
  return {
    employeeNumber: 'SW-0001',
    firstName: 'Ada',
    middleName: 'King',
    lastName: 'Lovelace',
    preferredName: 'Ada',
    dateOfBirth: '1815-12-10',
    gender: 'FEMALE',
    maritalStatus: 'MARRIED',
    nationality: 'British',
    personalEmail: 'ada@example.test',
    workEmail: 'ada@systems-workforce.test',
    personalPhone: '+44 20 7946 0000',
    workPhone: '+44 20 7946 0001',
    positionId: 'p-1',
    employmentTypeId: 't-1',
    employmentStatusId: 's-1',
    managerEmployeeId: '',
    hireDate: '2024-01-02',
    confirmationDate: '',
    employeeCategory: 'OFFICE',
  }
}

// ------------------------------------------------------------------ vocabularies

test('the vocabularies are the schema values, in the schema order', () => {
  assert.deepEqual([...CLIENT_GENDERS], schemaEnum('Gender'))
  assert.deepEqual([...CLIENT_MARITAL_STATUSES], schemaEnum('MaritalStatus'))
  assert.deepEqual([...CLIENT_CATEGORIES], schemaEnum('EmployeeCategory'))
  assert.deepEqual([...CLIENT_GENDERS], [...GENDERS])
  assert.deepEqual([...CLIENT_MARITAL_STATUSES], [...MARITAL_STATUSES])
  assert.deepEqual([...CLIENT_CATEGORIES], [...EMPLOYEE_CATEGORIES])
})

test('every enum value has a label that is not just the code', () => {
  for (const [codes, labels] of [
    [CLIENT_GENDERS, GENDER_LABELS],
    [CLIENT_MARITAL_STATUSES, MARITAL_STATUS_LABELS],
    [CLIENT_CATEGORIES, EMPLOYEE_CATEGORY_LABELS],
  ]) {
    for (const code of codes) {
      assert.equal(typeof labels[code], 'string', code)
      assert.notEqual(labels[code], code, code)
    }
  }
})

test('the option lists carry every code with its label', () => {
  assert.deepEqual(genderOptions().map((option) => option.value), [...CLIENT_GENDERS])
  assert.deepEqual(maritalStatusOptions().map((option) => option.value), [...CLIENT_MARITAL_STATUSES])
  assert.deepEqual(employeeCategoryOptions().map((option) => option.value), [...CLIENT_CATEGORIES])
  assert.equal(genderOptions()[3].label, 'Not disclosed')
})

// ------------------------------------------------------------------ names

test('a name is read the way the API sends it, with the preferred name kept apart', () => {
  const name = { firstName: 'Ada', middleName: 'King', lastName: 'Lovelace', preferredName: 'Ada' }

  assert.equal(fullName(name), 'Ada Lovelace')
  assert.equal(knownName(name), 'Ada')
  assert.equal(fullName({ firstName: 'Ada', lastName: null, middleName: null, preferredName: null }), 'Ada')
  assert.equal(fullName({}), null)
  assert.equal(fullName(null), null)
})

test('a reference the account may not read has no label at all', () => {
  assert.equal(referenceLabel({ id: 'b-1', code: 'HQ', name: 'Head office' }), 'Head office')
  assert.equal(referenceLabel({ id: 'p-1', code: 'POS-1', title: 'Engineer' }), 'Engineer')
  assert.equal(referenceLabel({ id: 'b-1' }), null)
  assert.equal(referenceLabel(null), null)
})

// ------------------------------------------------------------------ dates

test('a business date survives the shape a `@db.Date` column arrives in', () => {
  assert.equal(businessDate('2024-01-02T00:00:00.000Z'), '2024-01-02')
  assert.equal(businessDate('2024-01-02'), '2024-01-02')
  assert.equal(businessDate(''), null)
  assert.equal(businessDate(null), null)

  // The renderer must not move the day for a browser west of the business zone.
  assert.equal(formatBusinessDate(businessDate('2024-01-02T00:00:00.000Z')), '2 Jan 2024')
})

// ------------------------------------------------------------------ create body

test('a created employee sends exactly the fields the create rules accept', () => {
  const { payload, errors } = buildCreatePayload(validCreate())

  assert.deepEqual(errors, {})
  assert.ok(payload !== null)

  const accepted = new Set(Object.keys(EMPLOYEE_CREATE_RULES))
  for (const field of Object.keys(payload)) {
    assert.ok(accepted.has(field), `${field} is not in EMPLOYEE_CREATE_RULES`)
  }
  for (const [field, rule] of Object.entries(EMPLOYEE_CREATE_RULES)) {
    if (rule.required === true) assert.ok(Object.hasOwn(payload, field), `${field} is required and was not sent`)
  }

  assert.equal(payload.employeeNumber, 'SW-0001')
  assert.equal(payload.gender, 'FEMALE')
  assert.equal(payload.hireDate, '2024-01-02')
})

test('a create body never carries a field the server owns or derives', () => {
  const { payload } = buildCreatePayload(validCreate())

  for (const field of ['branchId', 'departmentId', 'userId', 'isActive', 'id', 'createdAt', 'updatedAt', 'deletedAt']) {
    assert.equal(Object.hasOwn(payload, field), false, field)
  }
})

test('an empty optional field is left out of a create body, not sent as null', () => {
  const { payload } = buildCreatePayload(validCreate())

  assert.equal(Object.hasOwn(payload, 'managerEmployeeId'), false)
  assert.equal(Object.hasOwn(payload, 'confirmationDate'), false)
})

test('the create body refuses what the server would refuse, before it is sent', () => {
  const missing = buildCreatePayload({ ...validCreate(), firstName: '  ', positionId: '' })
  assert.equal(missing.payload, null)
  assert.match(missing.errors.firstName, /Enter a first name/)
  assert.match(missing.errors.positionId, /Choose a position/)

  const badEnum = buildCreatePayload({ ...validCreate(), employeeCategory: 'TEMPORARY' })
  assert.equal(badEnum.payload, null)
  assert.match(badEnum.errors.employeeCategory, /listed category values/)

  const badDate = buildCreatePayload({ ...validCreate(), hireDate: '02/01/2024' })
  assert.equal(badDate.payload, null)
  assert.match(badDate.errors.hireDate, /must be a date/)

  const longReason = buildCreatePayload({ ...validCreate(), nationality: 'x'.repeat(81) })
  assert.equal(longReason.payload, null)
  assert.match(longReason.errors.nationality, /at most 80 characters/)

  const badEmail = buildCreatePayload({ ...validCreate(), workEmail: 'ada AT example' })
  assert.equal(badEmail.payload, null)
  assert.match(badEmail.errors.workEmail, /must be an email address/)
})

test('a confirmation date before the hire date is refused here, and the server never sees it', () => {
  const built = buildCreatePayload({ ...validCreate(), confirmationDate: '2023-12-31' })

  assert.equal(built.payload, null)
  assert.match(built.errors.confirmationDate, /must not be before the hire date/)
})

test('a confirmation date on or after the hire date travels', () => {
  const built = buildCreatePayload({ ...validCreate(), confirmationDate: '2024-07-02' })

  assert.equal(built.errors.confirmationDate, undefined)
  assert.equal(built.payload.confirmationDate, '2024-07-02')
})

// ------------------------------------------------------------------ update body

test('an update sends the personal block, the contact block and the category, and nothing else', () => {
  const { payload, errors } = buildUpdatePayload({ ...validCreate(), employeeNumber: 'IGNORED' })

  assert.deepEqual(errors, {})
  const accepted = new Set(Object.keys(EMPLOYEE_UPDATE_RULES))
  for (const field of Object.keys(payload)) {
    assert.ok(accepted.has(field), `${field} is not in EMPLOYEE_UPDATE_RULES`)
  }

  assert.equal(Object.hasOwn(payload, 'employeeNumber'), false, 'the number is permanent')
  for (const field of ['positionId', 'employmentStatusId', 'employmentTypeId', 'managerEmployeeId', 'hireDate', 'confirmationDate']) {
    assert.equal(Object.hasOwn(payload, field), false, `${field} is create-only`)
  }
})

test('clearing an optional value sends null, which is how the server removes it', () => {
  const { payload } = buildUpdatePayload({
    ...validCreate(),
    middleName: '',
    preferredName: '  ',
    maritalStatus: '',
    nationality: '',
    personalEmail: '',
    workEmail: '',
    personalPhone: '',
    workPhone: '',
  })

  assert.equal(payload.middleName, null)
  assert.equal(payload.preferredName, null)
  assert.equal(payload.maritalStatus, null)
  assert.equal(payload.nationality, null)
  assert.equal(payload.workEmail, null)
})

// ------------------------------------------------------------------ form values

test('a profile fills the edit form without inventing a value it does not have', () => {
  const profile = {
    employeeNumber: 'SW-0001',
    personal: {
      firstName: 'Ada',
      middleName: null,
      lastName: 'Lovelace',
      preferredName: null,
      dateOfBirth: '1815-12-10T00:00:00.000Z',
      gender: 'FEMALE',
      maritalStatus: null,
      nationality: null,
    },
    contact: { workEmail: 'ada@systems-workforce.test', workPhone: null, personalEmail: null, personalPhone: null },
    organisationalAssignment: {
      position: { id: 'p-1', code: 'POS-1', title: 'Engineer' },
      manager: { id: 'e-9', employeeNumber: 'SW-0009', firstName: 'Grace', lastName: 'Hopper' },
    },
    employment: {
      employmentType: { id: 't-1', code: 'PERM', name: 'Permanent' },
      employmentStatus: { id: 's-1', code: 'ACTIVE', name: 'Active', statusCategory: 'ACTIVE' },
      employeeCategory: 'OFFICE',
      hireDate: '2024-01-02T00:00:00.000Z',
      confirmationDate: null,
    },
  }

  const values = employeeValuesFrom(profile)

  assert.equal(values.dateOfBirth, '1815-12-10')
  assert.equal(values.hireDate, '2024-01-02')
  assert.equal(values.confirmationDate, '')
  assert.equal(values.middleName, '')
  assert.equal(values.maritalStatus, '')
  assert.equal(values.positionId, 'p-1')
  assert.equal(values.managerEmployeeId, 'e-9')
  assert.equal(values.employeeCategory, 'OFFICE')

  // Round trip: what the edit form would send is what the update rules accept.
  const { payload, errors } = buildUpdatePayload(values)
  assert.deepEqual(errors, {})
  assert.equal(payload.firstName, 'Ada')
  assert.equal(payload.employeeCategory, 'OFFICE')
})

test('an empty form is empty, and says so rather than defaulting a value nobody chose', () => {
  const values = emptyEmployeeValues()

  assert.equal(values.gender, '')
  assert.equal(values.employeeCategory, '')
  assert.equal(values.dateOfBirth, '')
  assert.deepEqual(buildCreatePayload(values).payload, null)
  assert.equal(Object.keys(buildCreatePayload(values).errors).length > 0, true)
})
