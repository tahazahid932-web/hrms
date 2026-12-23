import { createAuditService } from '../../src/services/audit.service.js'
import { createAuthorizationService } from '../../src/services/authorization.service.js'
import { createEmployeeService } from '../../src/services/employee.service.js'
import { createFakeDb } from './fakeDb.js'
import {
  BRANCH,
  DEPARTMENT,
  START,
  USER,
  assignmentRow,
  grantRow,
  organisationSeed,
  permissionRow,
  roleRow,
  userRows,
  uuidFor,
} from './authorizationFixtures.js'

/**
 * Fixtures for the employee tests.
 *
 * The organisation tree, the users and the authorization harness come from
 * `authorizationFixtures.js`, so an employee test and an authorization test describe the same
 * branch A / branch B world.
 */

const ONE_DAY = 24 * 60 * 60 * 1000

export const POSITION = Object.freeze({
  a1: uuidFor('position:a1'),
  a1child: uuidFor('position:a1child'),
  b1: uuidFor('position:b1'),
  inactive: uuidFor('position:inactive'),
})

export const EMPLOYMENT_TYPE = Object.freeze({
  permanent: uuidFor('employment-type:permanent'),
  inactive: uuidFor('employment-type:inactive'),
})

export const EMPLOYMENT_STATUS = Object.freeze({
  active: uuidFor('employment-status:active'),
  probation: uuidFor('employment-status:probation'),
  inactive: uuidFor('employment-status:inactive'),
})

export const EMPLOYEE = Object.freeze({
  a1: uuidFor('employee:a1'),
  a1child: uuidFor('employee:a1child'),
  b1: uuidFor('employee:b1'),
  deleted: uuidFor('employee:deleted'),
})

export const EMPLOYEE_READ = 'employee.read'
export const EMPLOYEE_CREATE = 'employee.create'
export const EMPLOYEE_UPDATE = 'employee.update'

/** A live employee in department A1 of branch A. */
export function employeeRow(overrides = {}) {
  return {
    id: EMPLOYEE.a1,
    employeeNumber: 'EMP-0001',
    firstName: 'Ada',
    middleName: null,
    lastName: 'Lovelace',
    preferredName: null,
    dateOfBirth: new Date('1990-01-01T00:00:00.000Z'),
    gender: 'FEMALE',
    maritalStatus: null,
    nationality: null,
    personalEmail: 'ada.personal@example.com',
    workEmail: 'ada@example.com',
    personalPhone: '+1 555 0100',
    workPhone: null,
    photoAttachmentId: null,
    branchId: BRANCH.a,
    departmentId: DEPARTMENT.a1,
    positionId: POSITION.a1,
    employmentTypeId: EMPLOYMENT_TYPE.permanent,
    employmentStatusId: EMPLOYMENT_STATUS.active,
    managerEmployeeId: null,
    userId: null,
    hireDate: new Date('2026-01-05T00:00:00.000Z'),
    confirmationDate: null,
    terminationDate: null,
    terminationReason: null,
    employeeCategory: 'OFFICE',
    isActive: true,
    deletedAt: null,
    createdAt: new Date(START.getTime() - 10 * ONE_DAY),
    updatedAt: new Date(START.getTime() - 10 * ONE_DAY),
    ...overrides,
  }
}

function organisationRows() {
  return {
    ...organisationSeed(),
    position: [
      { id: POSITION.a1, departmentId: DEPARTMENT.a1, designationId: uuidFor('designation:a'), code: 'POS-A1', titleOverride: 'Engineer', headcount: 1, isApproved: true, isActive: true },
      { id: POSITION.a1child, departmentId: DEPARTMENT.a1child, designationId: uuidFor('designation:a'), code: 'POS-A1C', titleOverride: null, headcount: 1, isApproved: true, isActive: true },
      { id: POSITION.b1, departmentId: DEPARTMENT.b1, designationId: uuidFor('designation:b'), code: 'POS-B1', titleOverride: null, headcount: 1, isApproved: true, isActive: true },
      { id: POSITION.inactive, departmentId: DEPARTMENT.a1, designationId: uuidFor('designation:a'), code: 'POS-OFF', titleOverride: null, headcount: 1, isApproved: true, isActive: false },
    ],
    employmentType: [
      { id: EMPLOYMENT_TYPE.permanent, code: 'PERMANENT', name: 'Permanent', isActive: true },
      { id: EMPLOYMENT_TYPE.inactive, code: 'LEGACY', name: 'Legacy', isActive: false },
    ],
    employmentStatus: [
      { id: EMPLOYMENT_STATUS.active, code: 'ACTIVE', name: 'Active', statusCategory: 'ACTIVE', isTerminal: false, isActive: true },
      { id: EMPLOYMENT_STATUS.probation, code: 'PROBATION', name: 'Probation', statusCategory: 'ACTIVE', isTerminal: false, isActive: true },
      { id: EMPLOYMENT_STATUS.inactive, code: 'RETIRED', name: 'Retired', statusCategory: 'TERMINAL', isTerminal: true, isActive: false },
    ],
  }
}

/**
 * Build a fake database, the authorization service, the audit writer and the employee service.
 *
 * `extra` appends rows to a seeded model (for example a deleted department, or a position in a
 * branch the caller cannot reach), so a test can describe the reference states it needs without
 * editing the shared organisation tree.
 *
 * @param {{ grants?: Array<[string, string]>, assignments?: object[], roles?: object[], employees?: object[], extra?: object }} config
 */
export function createEmployeeHarness({
  grants = [],
  assignments = [],
  roles = [],
  employees = [employeeRow()],
  extra = {},
} = {}) {
  const codes = [...new Set(grants.map(([, code]) => code))].sort()

  const organisation = organisationRows()
  const withExtra = Object.fromEntries(
    Object.entries(extra).map(([model, rows]) => [model, [...(organisation[model] ?? []), ...rows]]),
  )

  const db = createFakeDb({
    seed: {
      ...organisation,
      ...withExtra,
      user: userRows(),
      role: roles,
      permission: codes.map(permissionRow),
      rolePermission: grants.map(([roleCode, code]) => grantRow(roleCode, code)),
      userRoleAssignment: assignments,
      employee: employees,
    },
  })

  const authz = createAuthorizationService({ getDb: () => db, now: () => START })
  const audit = createAuditService({ getDb: () => db })
  const employeesService = createEmployeeService({ getDb: () => db, audit, authorization: authz })

  return { db, authz, audit, employees: employeesService }
}

/**
 * A role holding employee permissions at one scope.
 *
 * @param {{ code?: string, scopeType?: string, branchId?: string|null, departmentId?: string|null, userId?: string, permissions?: string[], priority?: number }} options
 */
export function scopedEmployeeAccess({
  code = 'HR_TEAM',
  scopeType = 'GLOBAL',
  branchId = null,
  departmentId = null,
  locationId = null,
  userId = USER.subject,
  permissions = [EMPLOYEE_READ, EMPLOYEE_CREATE, EMPLOYEE_UPDATE],
  priority = 100,
} = {}) {
  return {
    roles: [roleRow({ code, priority })],
    grants: permissions.map((permission) => [code, permission]),
    assignments: [
      assignmentRow({ userId, roleCode: code, scopeType, branchId, departmentId, locationId }),
    ],
  }
}

export const VALID_CREATE_PAYLOAD = Object.freeze({
  employeeNumber: 'EMP-1000',
  firstName: 'Grace',
  lastName: 'Hopper',
  dateOfBirth: '1985-12-09',
  gender: 'FEMALE',
  positionId: POSITION.a1,
  employmentTypeId: EMPLOYMENT_TYPE.permanent,
  employmentStatusId: EMPLOYMENT_STATUS.active,
  hireDate: '2026-02-01',
  employeeCategory: 'OFFICE',
  workEmail: 'grace@example.com',
})
