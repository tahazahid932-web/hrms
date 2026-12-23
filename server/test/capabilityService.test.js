import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SYSTEM_ROLES,
  SYSTEM_ROLE_PERMISSIONS,
} from '../src/provisioning/roleCatalogue.js'
import { createCapabilityService } from '../src/services/capability.service.js'
import {
  BRANCH,
  DEPARTMENT,
  LOCATION,
  PERMISSION,
  START,
  USER,
  assignmentRow,
  createAuthzHarness,
  grantRow,
  permissionRow,
  roleRow,
} from './support/authorizationFixtures.js'

/**
 * D1: the capability payload.
 *
 * The property that matters is not the shape but the agreement: what this payload says a principal
 * may do has to be exactly what the authorization service would allow, including the scope. Every
 * test below therefore compares the description against the resolver rather than against a literal
 * copied from the implementation.
 */

const DAY = 24 * 60 * 60 * 1000

/** Not in the shared fixture's small `PERMISSION` map, but central to these assertions. */
const EMPLOYEE_READ = 'employee.read'

function describeWith(config) {
  const harness = createAuthzHarness(config)
  const capabilities = createCapabilityService({
    authorization: harness.authz,
    now: harness.now,
  })

  return { harness, capabilities }
}

/** The catalogue's permissions for a role, deduplicated: the catalogue spreads overlapping groups. */
function cataloguePermissions(roleCode) {
  return [...new Set(SYSTEM_ROLE_PERMISSIONS[roleCode])].sort()
}

test('every system role resolves to exactly the permissions the catalogue grants it', async () => {
  assert.equal(SYSTEM_ROLES.length, 5, 'the platform has five system roles')

  for (const role of SYSTEM_ROLES) {
    const granted = cataloguePermissions(role.code)
    const { capabilities } = describeWith({
      roles: [roleRow({ code: role.code, priority: role.priority })],
      grants: granted.map((code) => [role.code, code]),
      assignments: [assignmentRow({ roleCode: role.code, scopeType: 'GLOBAL' })],
    })

    const described = await capabilities.describeFor(USER.subject)

    assert.equal(described.status, 'known')
    assert.deepEqual(described.permissions, granted, `${role.code} permissions`)
    assert.deepEqual(described.roles.map((entry) => entry.code), [role.code])
    assert.deepEqual(described.conflicts, [])
    assert.deepEqual(described.permissionScopes, {}, 'a global grant needs no scope detail')
  }
})

test('a scoped grant reports its scope, and a global grant reports none', async () => {
  const { capabilities } = describeWith({
    roles: [roleRow({ code: 'HR_MANAGER', priority: 600 }), roleRow({ code: 'READER', priority: 100 })],
    grants: [
      ['HR_MANAGER', EMPLOYEE_READ],
      // A second permission granted only by a role assigned globally.
      ['READER', PERMISSION.branchRead],
    ],
    assignments: [
      assignmentRow({ roleCode: 'HR_MANAGER', scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
      assignmentRow({ roleCode: 'HR_MANAGER', scopeType: 'BRANCH', branchId: BRANCH.a }),
      assignmentRow({ roleCode: 'READER', scopeType: 'GLOBAL' }),
    ],
  })

  const described = await capabilities.describeFor(USER.subject)

  assert.deepEqual(described.permissions, [PERMISSION.branchRead, EMPLOYEE_READ].sort())
  assert.deepEqual(described.permissionScopes[EMPLOYEE_READ], [
    { type: 'BRANCH', branchId: BRANCH.a },
    { type: 'DEPARTMENT', departmentId: DEPARTMENT.a1 },
  ])
  assert.equal(
    Object.hasOwn(described.permissionScopes, PERMISSION.branchRead),
    false,
    'the only role granting branch.read is global, so nothing narrows it',
  )
})

test('the description agrees with the resolver, permission by permission', async () => {
  const { harness, capabilities } = describeWith({
    roles: [
      roleRow({ code: 'HR_MANAGER', priority: 600 }),
      roleRow({ code: 'READER', priority: 100 }),
    ],
    grants: [
      ['HR_MANAGER', EMPLOYEE_READ],
      ['HR_MANAGER', PERMISSION.departmentCreate],
      ['READER', PERMISSION.branchRead],
    ],
    assignments: [
      assignmentRow({ roleCode: 'HR_MANAGER', scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
      assignmentRow({ roleCode: 'READER', scopeType: 'GLOBAL' }),
    ],
  })

  const described = await capabilities.describeFor(USER.subject)

  const candidates = [
    EMPLOYEE_READ,
    PERMISSION.departmentCreate,
    PERMISSION.branchRead,
    PERMISSION.locationRead,
  ]

  for (const code of candidates) {
    const resolver = await harness.authz.permissionScopes(USER.subject, code)
    const listed = described.permissions.includes(code)

    assert.equal(listed, resolver.granted === true, `${code}: listing matches the resolver`)

    if (listed) {
      assert.deepEqual(
        described.permissionScopes[code] ?? [{ type: 'GLOBAL' }],
        resolver.scopes,
        `${code}: the reported scope is the winning scope`,
      )
    }
  }
})

test('the higher-priority grant decides, and a lower one does not widen it', async () => {
  const { capabilities } = describeWith({
    roles: [
      roleRow({ code: 'HR_MANAGER', priority: 600 }),
      roleRow({ code: 'READER', priority: 100 }),
    ],
    grants: [
      ['HR_MANAGER', EMPLOYEE_READ],
      ['READER', EMPLOYEE_READ],
    ],
    assignments: [
      assignmentRow({ roleCode: 'HR_MANAGER', scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
      assignmentRow({ roleCode: 'READER', scopeType: 'GLOBAL' }),
    ],
  })

  const described = await capabilities.describeFor(USER.subject)

  assert.deepEqual(described.permissions, [EMPLOYEE_READ])
  assert.deepEqual(
    described.permissionScopes[EMPLOYEE_READ],
    [{ type: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }],
    'the global grant from the lower-priority role does not widen the answer',
  )
  // Both roles are still reported: the account does hold both, one of them simply loses here.
  assert.deepEqual(
    described.roles.map((role) => role.code),
    ['HR_MANAGER', 'READER'],
  )
})

test('a permission granted at one priority by two roles is denied and reported as a conflict', async () => {
  const { capabilities } = describeWith({
    roles: [
      roleRow({ code: 'ALPHA', priority: 500 }),
      roleRow({ code: 'BETA', priority: 500 }),
    ],
    grants: [
      ['ALPHA', EMPLOYEE_READ],
      ['BETA', EMPLOYEE_READ],
      ['ALPHA', PERMISSION.branchRead],
    ],
    assignments: [
      assignmentRow({ roleCode: 'ALPHA', scopeType: 'GLOBAL' }),
      assignmentRow({ roleCode: 'BETA', scopeType: 'GLOBAL' }),
    ],
  })

  const described = await capabilities.describeFor(USER.subject)

  assert.deepEqual(described.conflicts, [EMPLOYEE_READ])
  assert.equal(
    described.permissions.includes(EMPLOYEE_READ),
    false,
    'a conflict fails closed, so the permission is not claimed',
  )
  assert.deepEqual(described.permissions, [PERMISSION.branchRead])
})

test('inactive, expired and future-dated assignments grant nothing', async () => {
  const cases = [
    ['inactive assignment', assignmentRow({ roleCode: 'HR_MANAGER', scopeType: 'GLOBAL', isActive: false })],
    [
      'expired assignment',
      assignmentRow({
        roleCode: 'HR_MANAGER',
        scopeType: 'GLOBAL',
        effectiveTo: new Date(START.getTime() - DAY),
      }),
    ],
    [
      'future assignment',
      assignmentRow({
        roleCode: 'HR_MANAGER',
        scopeType: 'GLOBAL',
        effectiveFrom: new Date(START.getTime() + DAY),
      }),
    ],
  ]

  for (const [label, assignment] of cases) {
    const { capabilities } = describeWith({
      roles: [roleRow({ code: 'HR_MANAGER', priority: 600 })],
      grants: [['HR_MANAGER', EMPLOYEE_READ]],
      assignments: [assignment],
    })

    const described = await capabilities.describeFor(USER.subject)

    assert.deepEqual(described.permissions, [], `${label} grants no permission`)
    assert.deepEqual(described.roles, [], `${label} is not a role the account holds`)
    assert.equal(described.status, 'known', `${label} is still a known answer`)
  }
})

test('an inactive role grants nothing even while its assignment is in force', async () => {
  const { capabilities } = describeWith({
    roles: [roleRow({ code: 'HR_MANAGER', priority: 600, isActive: false })],
    grants: [['HR_MANAGER', EMPLOYEE_READ]],
    assignments: [assignmentRow({ roleCode: 'HR_MANAGER', scopeType: 'GLOBAL' })],
  })

  const described = await capabilities.describeFor(USER.subject)

  assert.deepEqual(described.permissions, [])
  assert.deepEqual(described.roles, [])
})

test('an account with no assignments gets a known and empty description', async () => {
  const { capabilities } = describeWith({ roles: [], grants: [], assignments: [] })

  const described = await capabilities.describeFor(USER.subject)

  assert.deepEqual(described, {
    status: 'known',
    permissions: [],
    permissionScopes: {},
    roles: [],
    conflicts: [],
    resolvedAt: START.toISOString(),
  })
})

test('a missing account id describes nothing rather than failing', async () => {
  const { capabilities } = describeWith({ roles: [], grants: [], assignments: [] })

  for (const userId of ['', null, undefined]) {
    const described = await capabilities.describeFor(userId)
    assert.deepEqual(described.permissions, [])
    assert.deepEqual(described.roles, [])
  }
})

test('a scope carries its type and its own identifier, and nothing else', async () => {
  const { capabilities } = describeWith({
    roles: [roleRow({ code: 'READER', priority: 100 })],
    grants: [
      ['READER', PERMISSION.branchRead],
      ['READER', PERMISSION.departmentRead],
      ['READER', PERMISSION.locationRead],
    ],
    assignments: [
      assignmentRow({ roleCode: 'READER', scopeType: 'BRANCH', branchId: BRANCH.a }),
      assignmentRow({ roleCode: 'READER', scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
      assignmentRow({ roleCode: 'READER', scopeType: 'LOCATION', locationId: LOCATION.a1 }),
    ],
  })

  const described = await capabilities.describeFor(USER.subject)

  for (const scopes of Object.values(described.permissionScopes)) {
    for (const scope of scopes) {
      const expected = { BRANCH: 'branchId', DEPARTMENT: 'departmentId', LOCATION: 'locationId' }[
        scope.type
      ]
      assert.deepEqual(Object.keys(scope).sort(), ['type', expected].sort())
    }
  }

  assert.deepEqual(described.roles[0].scopes, [
    { type: 'BRANCH', branchId: BRANCH.a },
    { type: 'DEPARTMENT', departmentId: DEPARTMENT.a1 },
    { type: 'LOCATION', locationId: LOCATION.a1 },
  ])
})

test('the payload never claims a permission the resolver would refuse', async () => {
  // A department manager who is also a reader: every listed code must be answerable with `true` on
  // the real resolver, and no code outside the list may be.
  const { harness, capabilities } = describeWith({
    roles: [roleRow({ code: 'DEPARTMENT_MANAGER', priority: 400 })],
    grants: cataloguePermissions('DEPARTMENT_MANAGER').map((code) => ['DEPARTMENT_MANAGER', code]),
    assignments: [
      assignmentRow({
        roleCode: 'DEPARTMENT_MANAGER',
        scopeType: 'DEPARTMENT',
        departmentId: DEPARTMENT.a1,
      }),
    ],
    permissions: [PERMISSION.roleAssign],
  })

  const described = await capabilities.describeFor(USER.subject)

  for (const code of described.permissions) {
    assert.equal(
      await harness.authz.hasPermission(USER.subject, code),
      true,
      `${code} is held according to the guard`,
    )
  }

  assert.equal(described.permissions.includes(PERMISSION.roleAssign), false)
  assert.equal(
    await harness.authz.hasPermission(USER.subject, PERMISSION.roleAssign),
    false,
    'a permission the account does not hold is absent from both',
  )
})

test('resolvedAt is the clock it was resolved at, in ISO form', async () => {
  const harness = createAuthzHarness({
    roles: [roleRow({ code: 'READER', priority: 100 })],
    grants: [['READER', PERMISSION.branchRead]],
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'GLOBAL' })],
  })
  const capabilities = createCapabilityService({ authorization: harness.authz, now: harness.now })

  const later = new Date(START.getTime() + 5 * DAY)
  harness.setClock(later)

  const described = await capabilities.describeFor(USER.subject)
  assert.equal(described.resolvedAt, later.toISOString())
})

test('a permission row the account cannot see is not invented', async () => {
  // The role grants a permission code that has no `permission` row: the resolver skips it, so the
  // payload must not claim it either.
  const harness = createAuthzHarness({
    roles: [roleRow({ code: 'READER', priority: 100 })],
    grants: [['READER', PERMISSION.branchRead]],
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'GLOBAL' })],
    permissions: [],
  })
  harness.db.$store.rolePermission.push({
    id: '00000000-0000-4000-8000-0000000000ff',
    roleId: roleRow({ code: 'READER' }).id,
    permissionId: '00000000-0000-4000-8000-0000000000ee',
  })

  const capabilities = createCapabilityService({ authorization: harness.authz, now: harness.now })
  const described = await capabilities.describeFor(USER.subject)

  assert.deepEqual(described.permissions, [PERMISSION.branchRead])
  assert.deepEqual(described.conflicts, [])
  assert.deepEqual(permissionRow(PERMISSION.branchRead).code, PERMISSION.branchRead)
  assert.deepEqual(roleRow({ code: 'READER' }).code, 'READER')
  assert.deepEqual(grantRow('READER', PERMISSION.branchRead).roleId, roleRow({ code: 'READER' }).id)
})
