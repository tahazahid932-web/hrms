import { createHash } from 'node:crypto'
import { createAuditService } from '../../src/services/audit.service.js'
import { createAuthorizationService } from '../../src/services/authorization.service.js'
import { createRbacService } from '../../src/services/rbac.service.js'
import { createFakeDb } from './fakeDb.js'

/**
 * Fixtures for the authorization tests.
 *
 * Identifiers are derived from a hash so they are stable, unique and readable in a failure, and so
 * a test can refer to a branch or a role without a lookup table.
 */

export const START = new Date('2026-12-22T10:00:00.000Z')
const ONE_DAY = 24 * 60 * 60 * 1000

/** A deterministic, well-formed UUID for a name. */
export function uuidFor(key) {
  const hex = createHash('sha256').update(key).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export const USER = Object.freeze({
  subject: uuidFor('user:subject'),
  admin: uuidFor('user:admin'),
  other: uuidFor('user:other'),
  service: uuidFor('user:service'),
})

export const BRANCH = Object.freeze({
  a: uuidFor('branch:a'),
  b: uuidFor('branch:b'),
})

export const DEPARTMENT = Object.freeze({
  a1: uuidFor('department:a1'),
  a1child: uuidFor('department:a1child'),
  b1: uuidFor('department:b1'),
  orphan: uuidFor('department:orphan'),
})

export const LOCATION = Object.freeze({
  a1: uuidFor('location:a1'),
  a1child: uuidFor('location:a1child'),
  b1: uuidFor('location:b1'),
  detached: uuidFor('location:detached'),
})

export const PERMISSION = Object.freeze({
  branchRead: 'branch.read',
  branchUpdate: 'branch.update',
  departmentRead: 'department.read',
  departmentCreate: 'department.create',
  locationRead: 'location.read',
  designationRead: 'designation.read',
  roleAssign: 'role_assignment.assign',
})

export function permissionRow(code) {
  const [resource, action] = code.split('.')

  return {
    id: uuidFor(`permission:${code}`),
    code,
    module: 'HR',
    resource,
    action: action.toUpperCase(),
    isSensitive: false,
  }
}

export function roleRow({ code, priority = 100, isActive = true, id = null }) {
  return {
    id: id ?? uuidFor(`role:${code}`),
    code,
    name: code,
    priority,
    isActive,
    isSystem: false,
  }
}

export function grantRow(roleCode, permissionCode) {
  return {
    id: uuidFor(`role-permission:${roleCode}:${permissionCode}`),
    roleId: uuidFor(`role:${roleCode}`),
    permissionId: uuidFor(`permission:${permissionCode}`),
  }
}

export function assignmentRow({
  userId = USER.subject,
  roleCode,
  scopeType = 'GLOBAL',
  branchId = null,
  departmentId = null,
  locationId = null,
  effectiveFrom = new Date(START.getTime() - ONE_DAY),
  effectiveTo = null,
  isActive = true,
  id = null,
}) {
  return {
    id: id ?? uuidFor(`assignment:${userId}:${roleCode}:${scopeType}:${branchId ?? ''}${departmentId ?? ''}${locationId ?? ''}`),
    userId,
    roleId: uuidFor(`role:${roleCode}`),
    scopeType,
    branchId,
    departmentId,
    locationId,
    effectiveFrom,
    effectiveTo,
    isActive,
    assignedByUserId: null,
  }
}

/** The organisation tree every scope test uses. */
export function organisationSeed() {
  return {
    branch: [
      { id: BRANCH.a, organizationId: uuidFor('organisation'), code: 'A', name: 'Branch A', branchType: 'HEAD_OFFICE', isActive: true },
      { id: BRANCH.b, organizationId: uuidFor('organisation'), code: 'B', name: 'Branch B', branchType: 'REGIONAL_OFFICE', isActive: true },
    ],
    department: [
      { id: DEPARTMENT.a1, branchId: BRANCH.a, parentDepartmentId: null, code: 'A1', name: 'A1', departmentType: 'FUNCTIONAL', isActive: true },
      { id: DEPARTMENT.a1child, branchId: BRANCH.a, parentDepartmentId: DEPARTMENT.a1, code: 'A1C', name: 'A1 child', departmentType: 'FUNCTIONAL', isActive: true },
      { id: DEPARTMENT.b1, branchId: BRANCH.b, parentDepartmentId: null, code: 'B1', name: 'B1', departmentType: 'FUNCTIONAL', isActive: true },
      { id: DEPARTMENT.orphan, branchId: BRANCH.a, parentDepartmentId: uuidFor('department:missing'), code: 'ORPH', name: 'Orphan', departmentType: 'FUNCTIONAL', isActive: true },
    ],
    location: [
      { id: LOCATION.a1, branchId: BRANCH.a, parentLocationId: null, code: 'LA', name: 'Location A', locationType: 'OFFICE', isActive: true },
      { id: LOCATION.a1child, branchId: null, parentLocationId: LOCATION.a1, code: 'LAC', name: 'Location A child', locationType: 'FLOOR', isActive: true },
      { id: LOCATION.b1, branchId: BRANCH.b, parentLocationId: null, code: 'LB', name: 'Location B', locationType: 'OFFICE', isActive: true },
      { id: LOCATION.detached, branchId: null, parentLocationId: null, code: 'LD', name: 'Detached', locationType: 'SITE', isActive: true },
    ],
  }
}

export function userRows() {
  return [
    { id: USER.subject, email: 'subject@example.com', username: 'subject', passwordHash: 'x', accountType: 'EMPLOYEE', isActive: true },
    { id: USER.admin, email: 'admin@example.com', username: 'admin', passwordHash: 'x', accountType: 'SYSTEM_ADMIN', isActive: true },
    { id: USER.other, email: 'other@example.com', username: 'other', passwordHash: 'x', accountType: 'EMPLOYEE', isActive: true },
    { id: USER.service, email: 'service@example.com', username: 'service', passwordHash: 'x', accountType: 'SERVICE_ACCOUNT', isActive: true },
  ]
}

/**
 * Build a fake database plus the authorization service over it.
 *
 * @param {{ roles?: object[], grants?: Array<[string, string]>, assignments?: object[] }} config
 *   `grants` is a list of `[roleCode, permissionCode]` pairs.
 */
export function createAuthzHarness({
  roles = [],
  grants = [],
  assignments = [],
  permissions = [],
  now = START,
} = {}) {
  let current = new Date(now)

  const codes = [...new Set([...grants.map(([, code]) => code), ...permissions])].sort()

  const db = createFakeDb({
    seed: {
      ...organisationSeed(),
      user: userRows(),
      role: roles,
      permission: codes.map(permissionRow),
      rolePermission: grants.map(([roleCode, code]) => grantRow(roleCode, code)),
      userRoleAssignment: assignments,
    },
  })

  const authz = createAuthorizationService({ getDb: () => db, now: () => current })

  return {
    db,
    authz,
    advance(ms) {
      current = new Date(current.getTime() + ms)
    },
    setClock(date) {
      current = new Date(date)
    },
    now: () => current,
  }
}

/** The same harness plus the audit writer and the configuration service. */
export function createRbacHarness(config = {}) {
  const harness = createAuthzHarness(config)
  const audit = createAuditService({ getDb: () => harness.db })
  const rbac = createRbacService({
    getDb: () => harness.db,
    audit,
    authorization: harness.authz,
    now: harness.now,
  })

  return { ...harness, audit, rbac }
}
