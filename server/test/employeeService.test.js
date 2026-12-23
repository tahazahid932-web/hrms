import assert from 'node:assert/strict'
import test from 'node:test'
import { createEmployeeService } from '../src/services/employee.service.js'
import { AuditWriteError } from '../src/services/audit.service.js'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../src/utils/AppError.js'
import { BRANCH, DEPARTMENT, USER } from './support/authorizationFixtures.js'
import {
  EMPLOYEE,
  EMPLOYMENT_STATUS,
  EMPLOYMENT_TYPE,
  POSITION,
  VALID_CREATE_PAYLOAD,
  createEmployeeHarness,
  employeeRow,
  scopedEmployeeAccess,
} from './support/employeeFixtures.js'

async function expectRejection(promise, Type) {
  let caught = null
  try {
    await promise
  } catch (error) {
    caught = error
  }

  assert.ok(caught instanceof Type, `expected ${Type.name}, got ${caught?.name}: ${caught?.message}`)
  return caught
}

const GLOBAL_ACTOR = { userId: USER.subject, ipAddress: '203.0.113.9', userAgent: 'node-test' }

function globalHarness(overrides = {}) {
  return createEmployeeHarness({ ...scopedEmployeeAccess(), ...overrides })
}

test('creates an employee, derives its structure from the position and writes the HIRE row', async () => {
  const { db, employees } = globalHarness()

  const created = await employees.create(VALID_CREATE_PAYLOAD, GLOBAL_ACTOR)

  assert.equal(created.employeeNumber, 'EMP-1000')
  assert.equal(created.personal.firstName, 'Grace')
  assert.equal(created.personal.dateOfBirth.toISOString(), '1985-12-09T00:00:00.000Z')
  assert.equal(created.contact.workEmail, 'grace@example.com')

  // BR-03: the branch and department come from the position, not from the payload.
  assert.equal(created.organisationalAssignment.branch.id, BRANCH.a)
  assert.equal(created.organisationalAssignment.department.id, DEPARTMENT.a1)
  assert.equal(created.organisationalAssignment.position.id, POSITION.a1)
  assert.equal(created.organisationalAssignment.position.title, 'Engineer')

  assert.equal(created.employment.employmentStatus.code, 'ACTIVE')
  assert.equal(created.employment.isActive, true)
  assert.equal(created.employment.userId, null, 'no authentication account is created')

  const [row] = db.$store.employee.filter((entry) => entry.employeeNumber === 'EMP-1000')
  assert.equal(row.branchId, BRANCH.a)
  assert.equal(row.departmentId, DEPARTMENT.a1)

  const [history] = db.$store.employmentHistory
  assert.equal(db.$store.employmentHistory.length, 1)
  assert.equal(history.employeeId, created.id)
  assert.equal(history.changeType, 'HIRE')
  assert.equal(history.effectiveFrom.toISOString(), '2026-02-01T00:00:00.000Z')
  assert.equal(history.departmentId, DEPARTMENT.a1)
})

test('the create audit event names the authenticated actor and masks personal data', async () => {
  const { db, employees } = globalHarness()

  const created = await employees.create(VALID_CREATE_PAYLOAD, GLOBAL_ACTOR)

  const [event] = db.$store.auditLog
  assert.equal(event.actorType, 'USER')
  assert.equal(event.actorUserId, USER.subject)
  assert.equal(event.action, 'CREATE')
  assert.equal(event.module, 'HR')
  assert.equal(event.entityType, 'hr_employee')
  assert.equal(event.entityId, created.id)
  assert.equal(event.ipAddress, '203.0.113.9')

  assert.equal(event.afterData.dateOfBirth, '***')
  assert.equal(event.afterData.gender, '***')
  assert.equal(event.afterData.workEmail, '***')
  assert.equal(event.afterData.personalEmail, null, 'not supplied, so nothing to mask')
  assert.equal(event.afterData.employeeNumber, 'EMP-1000', 'the identifier stays readable')

  const serialised = JSON.stringify(event)
  assert.equal(serialised.includes('1985-12-09'), false)
  assert.equal(serialised.includes('grace@example.com'), false)
})

test('rejects a duplicate employee number and a duplicate live work email', async () => {
  const { db, employees } = globalHarness()

  const duplicateNumber = await expectRejection(
    employees.create({ ...VALID_CREATE_PAYLOAD, employeeNumber: 'EMP-0001' }, GLOBAL_ACTOR),
    ConflictError,
  )
  assert.match(duplicateNumber.message, /EMP-0001/)

  const duplicateEmail = await expectRejection(
    employees.create({ ...VALID_CREATE_PAYLOAD, workEmail: 'ada@example.com' }, GLOBAL_ACTOR),
    ConflictError,
  )
  assert.match(duplicateEmail.message, /ada@example\.com/)

  assert.equal(db.$store.employee.length, 1, 'nothing was written')
})

test('a soft-deleted employee releases its work email and employee number stays permanent', async () => {
  const deleted = employeeRow({
    id: EMPLOYEE.deleted,
    employeeNumber: 'EMP-0002',
    workEmail: 'released@example.com',
    deletedAt: new Date('2026-12-01T00:00:00.000Z'),
  })
  const { employees } = globalHarness({ employees: [deleted] })

  const created = await employees.create(
    { ...VALID_CREATE_PAYLOAD, workEmail: 'released@example.com' },
    GLOBAL_ACTOR,
  )
  assert.equal(created.contact.workEmail, 'released@example.com')

  await expectRejection(
    employees.create({ ...VALID_CREATE_PAYLOAD, employeeNumber: 'EMP-0002', workEmail: null }, GLOBAL_ACTOR),
    ConflictError,
  )
})

test('validates referenced records before writing', async () => {
  const { employees } = globalHarness()

  await expectRejection(
    employees.create({ ...VALID_CREATE_PAYLOAD, positionId: '99999999-9999-4999-8999-999999999999' }, GLOBAL_ACTOR),
    NotFoundError,
  )
  await expectRejection(
    employees.create({ ...VALID_CREATE_PAYLOAD, positionId: POSITION.inactive }, GLOBAL_ACTOR),
    ConflictError,
  )
  await expectRejection(
    employees.create({ ...VALID_CREATE_PAYLOAD, employmentTypeId: EMPLOYMENT_TYPE.inactive }, GLOBAL_ACTOR),
    ConflictError,
  )
  await expectRejection(
    employees.create({ ...VALID_CREATE_PAYLOAD, employmentStatusId: EMPLOYMENT_STATUS.inactive }, GLOBAL_ACTOR),
    ConflictError,
  )
  await expectRejection(
    employees.create({ ...VALID_CREATE_PAYLOAD, managerEmployeeId: EMPLOYEE.b1 }, GLOBAL_ACTOR),
    NotFoundError,
  )
})

test('rejects a confirmation date before the hire date', async () => {
  const { employees } = globalHarness()

  const error = await expectRejection(
    employees.create({ ...VALID_CREATE_PAYLOAD, confirmationDate: '2025-12-31' }, GLOBAL_ACTOR),
    ValidationError,
  )
  assert.equal(error.details[0].field, 'confirmationDate')
})

test('rejects server-controlled and unknown fields', async () => {
  const { db, employees } = globalHarness()

  for (const field of ['branchId', 'departmentId', 'userId', 'isActive', 'deletedAt', 'id']) {
    const error = await expectRejection(
      employees.create({ ...VALID_CREATE_PAYLOAD, [field]: 'x' }, GLOBAL_ACTOR),
      ValidationError,
    )
    assert.equal(error.details[0].field, field)
    assert.equal(error.details[0].message, 'is not a writable field')
  }

  assert.equal(db.$store.employee.length, 1)
})

test('rejects malformed values', async () => {
  const { employees } = globalHarness()

  const cases = [
    [{ firstName: '' }, 'firstName'],
    [{ lastName: undefined }, 'lastName'],
    [{ gender: 'ROBOT' }, 'gender'],
    [{ dateOfBirth: '1990-02-30' }, 'dateOfBirth'],
    [{ hireDate: '05/01/2026' }, 'hireDate'],
    [{ employeeCategory: 'CONTRACTOR' }, 'employeeCategory'],
    [{ workEmail: 'not-an-email' }, 'workEmail'],
    [{ employeeNumber: 'x'.repeat(33) }, 'employeeNumber'],
    [{ positionId: 'not-a-uuid' }, 'positionId'],
  ]

  for (const [override, field] of cases) {
    const error = await expectRejection(
      employees.create({ ...VALID_CREATE_PAYLOAD, ...override }, GLOBAL_ACTOR),
      ValidationError,
    )
    assert.ok(
      error.details.some((detail) => detail.field === field),
      `expected a validation error on ${field}`,
    )
  }
})

test('returns the profile with the documented groups and never the raw row', async () => {
  const { employees } = globalHarness()

  const profile = await employees.getById(EMPLOYEE.a1, { userId: USER.subject })

  assert.deepEqual(Object.keys(profile).sort(), [
    'contact',
    'createdAt',
    'deletedAt',
    'employeeNumber',
    'employment',
    'id',
    'organisationalAssignment',
    'personal',
    'updatedAt',
  ])
  assert.equal(profile.personal.maritalStatus, null)
  assert.equal(profile.contact.personalPhone, '+1 555 0100')
  assert.equal(profile.organisationalAssignment.manager, null)
  assert.equal(profile.employment.hireDate.toISOString(), '2026-01-05T00:00:00.000Z')
})

test('a missing or soft-deleted employee is not found', async () => {
  const deleted = employeeRow({ id: EMPLOYEE.deleted, deletedAt: new Date('2026-12-01T00:00:00.000Z') })
  const { employees } = globalHarness({ employees: [deleted] })

  await expectRejection(employees.getById(EMPLOYEE.deleted, { userId: USER.subject }), NotFoundError)
  await expectRejection(
    employees.getById('99999999-9999-4999-8999-999999999999', { userId: USER.subject }),
    NotFoundError,
  )
  await expectRejection(employees.getById('not-a-uuid', { userId: USER.subject }), ValidationError)
})

test('the directory paginates, searches, filters and sorts, and hides personal data', async () => {
  const second = employeeRow({
    id: EMPLOYEE.b1,
    employeeNumber: 'EMP-0003',
    firstName: 'Alan',
    lastName: 'Turing',
    workEmail: 'alan@example.com',
    branchId: BRANCH.b,
    departmentId: DEPARTMENT.b1,
    positionId: POSITION.b1,
  })
  const deleted = employeeRow({ id: EMPLOYEE.deleted, employeeNumber: 'EMP-0004', lastName: 'Byron', deletedAt: new Date('2026-12-01T00:00:00.000Z') })

  const { employees } = globalHarness({ employees: [employeeRow(), second, deleted] })

  const all = await employees.list({}, { userId: USER.subject })
  assert.equal(all.pagination.total, 2, 'the soft-deleted record is excluded')
  assert.deepEqual(all.data.map((row) => row.employeeNumber), ['EMP-0001', 'EMP-0003'])

  const page = await employees.list({ page: '2', pageSize: '1' }, { userId: USER.subject })
  assert.equal(page.data.length, 1)
  assert.equal(page.data[0].employeeNumber, 'EMP-0003')
  assert.equal(page.pagination.totalPages, 2)

  const search = await employees.list({ q: 'turing' }, { userId: USER.subject })
  assert.deepEqual(search.data.map((row) => row.employeeNumber), ['EMP-0003'])

  const filtered = await employees.list({ branchId: BRANCH.a }, { userId: USER.subject })
  assert.deepEqual(filtered.data.map((row) => row.employeeNumber), ['EMP-0001'])

  const sorted = await employees.list({ sort: 'employeeNumber', order: 'desc' }, { userId: USER.subject })
  assert.deepEqual(sorted.data.map((row) => row.employeeNumber), ['EMP-0003', 'EMP-0001'])

  const [entry] = all.data
  assert.equal(entry.personal, undefined, 'the directory carries no personal block')
  assert.equal(entry.dateOfBirth, undefined)
  assert.equal(entry.contact.personalEmail, undefined)
  assert.equal(entry.contact.workEmail, 'ada@example.com')
  assert.equal(entry.organisationalAssignment.department.id, DEPARTMENT.a1)
})

test('rejects a sort field outside the allowlist and an unknown filter value', async () => {
  const { employees } = globalHarness()

  const sort = await expectRejection(employees.list({ sort: 'passwordHash' }, { userId: USER.subject }), ValidationError)
  assert.equal(sort.details[0].field, 'sort')

  const order = await expectRejection(employees.list({ order: 'sideways' }, { userId: USER.subject }), ValidationError)
  assert.equal(order.details[0].field, 'order')

  const filter = await expectRejection(employees.list({ employeeCategory: 'ROBOT' }, { userId: USER.subject }), ValidationError)
  assert.equal(filter.details[0].field, 'employeeCategory')
})

test('updates a profile, audits the change and masks the values it carries', async () => {
  const { db, employees } = globalHarness()

  const updated = await employees.update(
    EMPLOYEE.a1,
    { firstName: 'Augusta', personalPhone: '+1 555 0199', workEmail: 'Ada.Lovelace@Example.com' },
    GLOBAL_ACTOR,
  )

  assert.equal(updated.personal.firstName, 'Augusta')
  assert.equal(updated.contact.personalPhone, '+1 555 0199')
  assert.equal(updated.contact.workEmail, 'ada.lovelace@example.com', 'the address is normalised')

  const [event] = db.$store.auditLog
  assert.equal(event.action, 'UPDATE')
  assert.equal(event.actorUserId, USER.subject)
  assert.equal(event.entityId, EMPLOYEE.a1)
  assert.deepEqual([...event.changedFields].sort(), ['firstName', 'personalPhone', 'workEmail'])
  assert.equal(event.beforeData.firstName, 'Ada')
  assert.equal(event.afterData.firstName, 'Augusta')
  assert.equal(event.beforeData.personalPhone, '***')
  assert.equal(event.afterData.personalPhone, '***')
  assert.equal(event.beforeData.workEmail, '***')
})

test('an update with no effective change writes nothing and no audit row', async () => {
  const { db, employees } = globalHarness()

  const result = await employees.update(EMPLOYEE.a1, { firstName: 'Ada' }, GLOBAL_ACTOR)

  assert.equal(result.personal.firstName, 'Ada')
  assert.equal(db.$store.auditLog.length, 0)
})

test('an update cannot reach a soft-deleted employee or a field outside the profile', async () => {
  const deleted = employeeRow({ id: EMPLOYEE.deleted, deletedAt: new Date('2026-12-01T00:00:00.000Z') })
  const { employees } = globalHarness({ employees: [deleted] })

  await expectRejection(
    employees.update(EMPLOYEE.deleted, { firstName: 'Ghost' }, GLOBAL_ACTOR),
    NotFoundError,
  )

  for (const field of ['positionId', 'employmentStatusId', 'branchId', 'employeeNumber', 'isActive']) {
    const error = await expectRejection(
      employees.update(EMPLOYEE.a1, { [field]: 'x' }, GLOBAL_ACTOR),
      ValidationError,
    )
    assert.equal(error.details[0].message, 'is not a writable field')
  }
})

test('an update cannot take another live employee work email', async () => {
  const second = employeeRow({ id: EMPLOYEE.b1, employeeNumber: 'EMP-0003', workEmail: 'alan@example.com', branchId: BRANCH.b, departmentId: DEPARTMENT.b1, positionId: POSITION.b1 })
  const { employees } = globalHarness({ employees: [employeeRow(), second] })

  const error = await expectRejection(
    employees.update(EMPLOYEE.a1, { workEmail: 'alan@example.com' }, GLOBAL_ACTOR),
    ConflictError,
  )
  assert.match(error.message, /alan@example\.com/)
})

test('a create outside the caller scope is refused', async () => {
  const { db, employees } = createEmployeeHarness(
    scopedEmployeeAccess({ scopeType: 'BRANCH', branchId: BRANCH.a }),
  )

  await expectRejection(
    employees.create({ ...VALID_CREATE_PAYLOAD, positionId: POSITION.b1 }, GLOBAL_ACTOR),
    ForbiddenError,
  )
  assert.equal(db.$store.employee.length, 1, 'nothing was written')
})

test('a failed audit write rolls the employee change back', async () => {
  const { db, authz } = globalHarness()

  const failingAudit = {
    async record() {
      throw new AuditWriteError(new Error('audit insert failed'))
    },
  }
  const employees = createEmployeeService({ getDb: () => db, audit: failingAudit, authorization: authz })

  await expectRejection(employees.create(VALID_CREATE_PAYLOAD, GLOBAL_ACTOR), AuditWriteError)
  assert.equal(db.$store.employee.length, 1, 'the new row was rolled back')
  assert.equal(db.$store.employmentHistory.length, 0, 'the history row was rolled back')

  await expectRejection(employees.update(EMPLOYEE.a1, { firstName: 'Augusta' }, GLOBAL_ACTOR), AuditWriteError)
  assert.equal(db.$store.employee[0].firstName, 'Ada', 'the update was rolled back')
})
