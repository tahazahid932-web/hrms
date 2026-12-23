import { createEmploymentService } from '../../src/services/employment.service.js'
import { BRANCH, DEPARTMENT, USER, uuidFor } from './authorizationFixtures.js'
import {
  EMPLOYEE_CREATE,
  EMPLOYEE_READ,
  EMPLOYEE_UPDATE,
  EMPLOYMENT_STATUS,
  POSITION,
  VALID_CREATE_PAYLOAD,
  createEmployeeHarness,
  scopedEmployeeAccess,
} from './employeeFixtures.js'

/**
 * Fixtures for the employment lifecycle tests (A6).
 *
 * The organisation tree, the users and the authorization harness come from
 * `authorizationFixtures.js`/`employeeFixtures.js`, so an A6 test and an A5 test describe the same
 * branch A / branch B world. This module adds what the lifecycle needs and the earlier milestones
 * did not: the designations the seeded positions point at, graded positions for promotion, and a
 * terminal employment status that is still active (the fixture's `RETIRED` is terminal but inactive,
 * so it can never be a target).
 */

/** The business date every lifecycle test uses, matching the injected clock. */
export const TODAY = '2026-12-22'
export const NOW = new Date('2026-12-22T09:00:00.000Z')

export const LIFECYCLE_PERMISSIONS = Object.freeze([
  EMPLOYEE_READ,
  EMPLOYEE_CREATE,
  EMPLOYEE_UPDATE,
  'employee.confirm',
  'employee.transfer',
  'employee.promote',
  'employee.status_update',
  'employee.terminate',
])

/**
 * Statuses the lifecycle tests need beyond the shared fixtures.
 *
 * `terminated` is terminal *and* active, which the fixture's `RETIRED` is not — an inactive target
 * is refused before its category is even considered. `suspended` is the INACTIVE category,
 * `confirmed` is a second ACTIVE status, and `archive` exists so one test can show that two
 * terminal statuses force the caller to name one.
 */
export const STATUS = Object.freeze({
  terminated: uuidFor('employment-status:terminated'),
  archive: uuidFor('employment-status:archived-terminal'),
  suspended: uuidFor('employment-status:suspended'),
  confirmed: uuidFor('employment-status:confirmed'),
})

export const DESIGNATION = Object.freeze({
  base: uuidFor('designation:a'),
  branchB: uuidFor('designation:b'),
  senior: uuidFor('designation:senior'),
  junior: uuidFor('designation:junior'),
})

export const EXTRA_POSITION = Object.freeze({
  senior: uuidFor('position:a1-senior'),
  junior: uuidFor('position:a1-junior'),
  unapproved: uuidFor('position:a1-unapproved'),
  inactive: uuidFor('position:a1-inactive'),
  branchBSenior: uuidFor('position:b1-senior'),
})

/** A department that is soft-deleted, for the transfer negative cases. */
export const DELETED_DEPARTMENT = uuidFor('department:deleted')

function lifecycleSeed() {
  return {
    designation: [
      { id: DESIGNATION.base, code: 'ENG', title: 'Engineer', gradeLevel: 3, jobFamily: 'TECHNOLOGY', isManagerial: false, isActive: true },
      { id: DESIGNATION.branchB, code: 'OPS', title: 'Operations Officer', gradeLevel: 2, jobFamily: 'OPERATIONS', isManagerial: false, isActive: true },
      { id: DESIGNATION.senior, code: 'SRENG', title: 'Senior Engineer', gradeLevel: 5, jobFamily: 'TECHNOLOGY', isManagerial: false, isActive: true },
      { id: DESIGNATION.junior, code: 'JNR', title: 'Junior Engineer', gradeLevel: 1, jobFamily: 'TECHNOLOGY', isManagerial: false, isActive: true },
    ],
    employmentStatus: [
      { id: STATUS.terminated, code: 'TERMINATED', name: 'Terminated', statusCategory: 'TERMINAL', isTerminal: true, isActive: true },
      { id: STATUS.suspended, code: 'SUSPENDED', name: 'Suspended', statusCategory: 'INACTIVE', isTerminal: false, isActive: true },
      { id: STATUS.confirmed, code: 'CONFIRMED', name: 'Confirmed', statusCategory: 'ACTIVE', isTerminal: false, isActive: true },
    ],
    department: [
      { id: DELETED_DEPARTMENT, branchId: BRANCH.a, parentDepartmentId: null, code: 'A1-DEL', name: 'Deleted A1', departmentType: 'FUNCTIONAL', isActive: true, deletedAt: new Date('2026-12-01T00:00:00.000Z') },
    ],
    position: [
      { id: EXTRA_POSITION.senior, departmentId: DEPARTMENT.a1, designationId: DESIGNATION.senior, code: 'POS-A1-SR', titleOverride: null, headcount: 1, isApproved: true, isActive: true },
      { id: EXTRA_POSITION.junior, departmentId: DEPARTMENT.a1, designationId: DESIGNATION.junior, code: 'POS-A1-JR', titleOverride: null, headcount: 1, isApproved: true, isActive: true },
      { id: EXTRA_POSITION.unapproved, departmentId: DEPARTMENT.a1, designationId: DESIGNATION.senior, code: 'POS-A1-UNAPPR', titleOverride: null, headcount: 1, isApproved: false, isActive: true },
      { id: EXTRA_POSITION.inactive, departmentId: DEPARTMENT.a1, designationId: DESIGNATION.base, code: 'POS-A1-OFF', titleOverride: null, headcount: 1, isApproved: true, isActive: false },
      { id: EXTRA_POSITION.branchBSenior, departmentId: DEPARTMENT.b1, designationId: DESIGNATION.senior, code: 'POS-B1-SR', titleOverride: null, headcount: 1, isApproved: true, isActive: true },
    ],
  }
}

/**
 * Build the employee harness with the lifecycle seed plus an employment service bound to the same
 * database, authorization resolver and audit writer, and a fixed clock.
 *
 * @param {{ grants?: Array<[string, string]>, assignments?: object[], roles?: object[], employees?: object[], extra?: object, seedOverrides?: object, now?: Date }} config
 *   `seedOverrides` replaces one model's lifecycle seed wholesale, which is how a test describes a
 *   database with no terminal status, or with more than one.
 */
export function createEmploymentHarness({
  grants,
  assignments,
  roles,
  employees,
  extra = {},
  seedOverrides = {},
  now = NOW,
} = {}) {
  const access =
    grants === undefined && assignments === undefined && roles === undefined
      ? scopedEmployeeAccess({ permissions: [...LIFECYCLE_PERMISSIONS] })
      : { grants, assignments, roles }

  const seed = { ...lifecycleSeed(), ...seedOverrides }
  const models = new Set([...Object.keys(seed), ...Object.keys(extra)])

  const harness = createEmployeeHarness({
    ...access,
    ...(employees === undefined ? {} : { employees }),
    extra: Object.fromEntries(
      [...models].map((model) => [model, [...(seed[model] ?? []), ...(extra[model] ?? [])]]),
    ),
  })

  // A mutable clock: only one transition per employee per business date is allowed, so a test that
  // chains two operations has to move the day forward, exactly as an operator would.
  const clock = { now }

  const employment = createEmploymentService({
    getDb: () => harness.db,
    audit: harness.audit,
    authorization: harness.authz,
    now: () => clock.now,
  })

  return {
    ...harness,
    employment,
    clock,
    /** Move the business clock, keeping midnight UTC so the business date is unambiguous. */
    setBusinessDate(date) {
      clock.now = new Date(`${date}T09:00:00.000Z`)
    },
  }
}

export const ACTOR = Object.freeze({ userId: USER.subject })

/**
 * Hire an employee through the A5 create operation, so the record and its open `HIRE` period are
 * consistent — the state every lifecycle operation expects to find.
 */
export async function hire(harness, overrides = {}) {
  const created = await harness.employees.create(
    {
      ...VALID_CREATE_PAYLOAD,
      employmentStatusId: EMPLOYMENT_STATUS.active,
      ...overrides,
    },
    ACTOR,
  )

  return created.id
}

/** Hire an employee in probation, the only state confirmation accepts. */
export function hireInProbation(harness, overrides = {}) {
  return hire(harness, {
    employeeNumber: 'EMP-2000',
    workEmail: 'probation@example.com',
    employmentStatusId: EMPLOYMENT_STATUS.probation,
    ...overrides,
  })
}

/** The open history period of an employee, straight from the store. */
export function openPeriod(db, employeeId) {
  return db.$store.employmentHistory.find(
    (row) => row.employeeId === employeeId && row.effectiveTo === null,
  )
}

/** Every history row of an employee, oldest first. */
export function historyOf(db, employeeId) {
  return db.$store.employmentHistory
    .filter((row) => row.employeeId === employeeId)
    .sort((left, right) => left.effectiveFrom - right.effectiveFrom)
}

export function employeeOf(db, employeeId) {
  return db.$store.employee.find((row) => row.id === employeeId)
}

export { POSITION, EMPLOYMENT_STATUS }
