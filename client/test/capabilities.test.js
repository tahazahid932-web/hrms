import assert from 'node:assert/strict'
import test from 'node:test'
import { SYSTEM_ROLE_CODES, SYSTEM_ROLE_PERMISSIONS } from '../../server/src/provisioning/roleCatalogue.js'
import {
  CAPABILITY_STATUS,
  can,
  capabilitiesFromSession,
  conflictsOf,
  describeConflicts,
  describeUnknownCapabilities,
  roleCodes,
  scopeFor,
} from '../src/access/capabilities.js'
import { resolveNavigation } from '../src/access/navigation.js'

/**
 * D1: the capability payload the server now sends, as this client reads it.
 *
 * The payload is produced by the server from the account's own role assignments, so these tests use
 * the server's real role catalogue as the input rather than inventing permission lists. What is
 * being proved is that the interface draws exactly what the server said, and that every way of *not*
 * having an answer degrades to "draw nothing that needs a permission" rather than "draw everything"
 * or "claim the user has no rights".
 */

/** What `GET /auth/me` sends for an account holding one role at a global scope. */
function sessionFor(roleCode, { scopes = [{ type: 'GLOBAL' }], conflicts = [] } = {}) {
  const permissions = [...new Set(SYSTEM_ROLE_PERMISSIONS[roleCode])].sort()

  return {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'user@systems.example',
    username: 'user',
    accountType: 'EMPLOYEE',
    mustChangePassword: false,
    capabilities: {
      status: 'known',
      permissions,
      permissionScopes: {},
      roles: [{ code: roleCode, name: roleCode, priority: 100, scopes }],
      conflicts,
      resolvedAt: '2026-12-21T09:00:00.000Z',
    },
  }
}

function visibleIds(capabilities, { includePlanned = true } = {}) {
  return resolveNavigation({ capabilities, hasEmployeeRecord: false, includePlanned })
    .flatMap((group) => group.items.map((item) => item.id))
}

/** The drawn entries that ask for a permission. The dashboard itself needs none, by design. */
function gatedItems(capabilities) {
  return resolveNavigation({ capabilities, hasEmployeeRecord: false, includePlanned: true })
    .flatMap((group) => group.items)
    .filter((item) => item.permission !== null)
}

// ------------------------------------------------------------- reading the payload

test('the payload is read as sent: permissions, scopes, roles and conflicts', () => {
  const capabilities = capabilitiesFromSession({
    capabilities: {
      status: 'known',
      permissions: ['employee.read', 'leave.approve'],
      permissionScopes: {
        'employee.read': [{ type: 'DEPARTMENT', departmentId: 'd1' }],
      },
      roles: [
        { code: 'HR_MANAGER', name: 'HR Manager', priority: 600, scopes: [{ type: 'DEPARTMENT', departmentId: 'd1' }] },
      ],
      conflicts: [],
      resolvedAt: '2026-12-21T09:00:00.000Z',
    },
  })

  assert.equal(capabilities.status, CAPABILITY_STATUS.KNOWN)
  assert.deepEqual(capabilities.permissions, ['employee.read', 'leave.approve'])
  assert.deepEqual(capabilities.roles, [
    {
      code: 'HR_MANAGER',
      name: 'HR Manager',
      priority: 600,
      scopes: [{ type: 'DEPARTMENT', departmentId: 'd1' }],
    },
  ])
  assert.equal(can(capabilities, 'employee.read'), true)
  assert.equal(can(capabilities, 'leave.approve'), true)
  assert.equal(can(capabilities, 'branch.read'), false)
})

test('a permission with no scope entry is held everywhere, while the role names its scope', () => {
  const capabilities = capabilitiesFromSession(
    sessionFor('HR_MANAGER', { scopes: [{ type: 'BRANCH', branchId: 'b1' }] }),
  )

  assert.equal(scopeFor(capabilities, 'employee.read'), null, 'absent from permissionScopes means global')
  assert.deepEqual(capabilities.roles[0].scopes, [{ type: 'BRANCH', branchId: 'b1' }])
})

test('a global grant stays out of permissionScopes, and a scoped grant keeps only its own key', () => {
  const capabilities = capabilitiesFromSession({
    capabilities: {
      status: 'known',
      permissions: ['employee.read', 'leave.approve'],
      permissionScopes: {
        // The server omits a global permission on purpose; send one anyway to prove the reader keeps
        // the identifier belonging to the type and drops the rest.
        'employee.read': [{ type: 'LOCATION', locationId: 'l1', branchId: 'not-this-one' }],
      },
      roles: [],
      conflicts: [],
      resolvedAt: null,
    },
  })

  assert.deepEqual(scopeFor(capabilities, 'employee.read'), [{ type: 'LOCATION', locationId: 'l1' }])
  assert.equal(scopeFor(capabilities, 'leave.approve'), null)
})

test('every way of not having an answer is "unknown", never "no permissions"', () => {
  const cases = [
    ['capabilities is null', { capabilities: null }],
    ['capabilities is a string', { capabilities: 'employee.read' }],
    ['capabilities has no status', { capabilities: { permissions: [] } }],
    ['capabilities has an unknown status', { capabilities: { status: 'pending', permissions: [] } }],
    ['capabilities has no permission list', { capabilities: { status: 'known' } }],
    ['nothing at all', {}],
  ]

  for (const [label, session] of cases) {
    const capabilities = capabilitiesFromSession(session)

    assert.equal(capabilities.status, CAPABILITY_STATUS.UNKNOWN, label)
    assert.equal(can(capabilities, 'employee.read'), undefined, `${label}: not "no"`)
    assert.deepEqual(roleCodes(capabilities), [], label)
    for (const item of gatedItems(capabilities)) {
      assert.fail(`${label}: ${item.id} needs ${item.permission} and must not be drawn`)
    }
  }

  assert.equal(capabilitiesFromSession(null).status, CAPABILITY_STATUS.ANONYMOUS)
  assert.match(describeUnknownCapabilities(), /could not be determined/)
})

test('an empty but known payload is a real answer: the account holds nothing', () => {
  const capabilities = capabilitiesFromSession({
    capabilities: {
      status: 'known',
      permissions: [],
      permissionScopes: {},
      roles: [],
      conflicts: [],
      resolvedAt: '2026-12-21T09:00:00.000Z',
    },
  })

  assert.equal(capabilities.status, CAPABILITY_STATUS.KNOWN)
  assert.equal(can(capabilities, 'employee.read'), false)
  assert.deepEqual(gatedItems(capabilities), [])
})

test('a malformed role or conflict entry is dropped rather than half-read', () => {
  const capabilities = capabilitiesFromSession({
    capabilities: {
      status: 'known',
      permissions: ['employee.read', '', null],
      permissionScopes: { 'employee.read': 'not-a-list' },
      roles: [{ code: '' }, { code: 'HR_ADMIN', priority: 'high' }, null, { name: 'no code' }],
      conflicts: ['leave.approve', ''],
      resolvedAt: '2026-12-21T09:00:00.000Z',
    },
  })

  assert.deepEqual(capabilities.permissions, ['employee.read'])
  assert.equal(scopeFor(capabilities, 'employee.read'), null)
  assert.deepEqual(capabilities.roles, [
    { code: 'HR_ADMIN', name: null, priority: null, scopes: [] },
  ])
  assert.deepEqual(conflictsOf(capabilities), ['leave.approve'])
})

test('a conflict is explained, and it hides the permission it blocks', () => {
  const session = sessionFor('HR_ADMIN', { conflicts: ['employee.read'] })
  // The server fails closed: a conflicted code is not in `permissions`, only in `conflicts`.
  session.capabilities.permissions = session.capabilities.permissions.filter(
    (code) => code !== 'employee.read',
  )

  const capabilities = capabilitiesFromSession(session)

  assert.equal(can(capabilities, 'employee.read'), false)
  assert.equal(visibleIds(capabilities).includes('employees'), false)
  assert.match(describeConflicts(capabilities), /employee\.read/)
  assert.match(describeConflicts(capabilities), /administrator/)
})

test('there is no conflict sentence when there is no conflict', () => {
  assert.equal(describeConflicts(capabilitiesFromSession(sessionFor('SYSTEM_ADMIN'))), null)
  assert.equal(describeConflicts(capabilitiesFromSession(null)), null)
})

// ------------------------------------------------------- what each role may draw

test('every system role draws exactly the areas its own permission list opens', () => {
  for (const role of SYSTEM_ROLE_CODES) {
    const capabilities = capabilitiesFromSession(sessionFor(role))
    const visible = visibleIds(capabilities)

    assert.ok(visible.includes('dashboard'), `${role} can always open the dashboard`)

    const groups = resolveNavigation({ capabilities, hasEmployeeRecord: false, includePlanned: true })
    for (const item of groups.flatMap((group) => group.items)) {
      if (item.permission === null) continue
      assert.equal(
        capabilities.permissions.includes(item.permission),
        true,
        `${role} draws ${item.id}, which needs ${item.permission}`,
      )
    }
  }
})

test('the five roles are told apart by the areas they open', () => {
  const admin = visibleIds(capabilitiesFromSession(sessionFor('SYSTEM_ADMIN')))
  const hrAdmin = visibleIds(capabilitiesFromSession(sessionFor('HR_ADMIN')))
  const hrManager = visibleIds(capabilitiesFromSession(sessionFor('HR_MANAGER')))
  const operations = visibleIds(capabilitiesFromSession(sessionFor('OPERATIONS_MANAGER')))
  const department = visibleIds(capabilitiesFromSession(sessionFor('DEPARTMENT_MANAGER')))

  // The administrator holds every implemented code, so no area is hidden from it.
  assert.ok(admin.includes('employees'))
  assert.ok(admin.includes('profile-changes'))
  assert.ok(admin.includes('leave-queue'))
  assert.ok(admin.includes('branches'))
  assert.ok(admin.includes('attendance-records'))

  // HR administration owns people and leave, and reads the structure above it.
  assert.ok(hrAdmin.includes('employees'))
  assert.ok(hrAdmin.includes('profile-changes'), 'employee.update is part of the HR admin role')
  assert.ok(hrAdmin.includes('leave-queue'))
  assert.ok(hrAdmin.includes('branches'), 'branch.read is held, branch.update is not needed to see it')

  // A department-scoped HR manager maintains the profiles in its departments and approves leave.
  assert.ok(hrManager.includes('employees'))
  assert.ok(hrManager.includes('profile-changes'))
  assert.ok(hrManager.includes('leave-queue'))

  // Operations owns locations and reads the structure, but holds no employee.read and no
  // leave.approve: the directory and the approval queue stay closed to it while leave requests,
  // which it may read, do not.
  assert.ok(operations.includes('locations'))
  assert.ok(operations.includes('branches'))
  assert.ok(operations.includes('leave-requests'))
  assert.equal(operations.includes('employees'), false, 'employee.read is not in the operations role')
  assert.equal(operations.includes('leave-queue'), false, 'leave.approve is not in the operations role')
  assert.equal(operations.includes('profile-changes'), false)

  // A department manager reads the directory and decides leave, and carries no write permission.
  assert.ok(department.includes('employees'))
  assert.ok(department.includes('leave-requests'))
  assert.ok(department.includes('leave-queue'))
  assert.equal(department.includes('profile-changes'), false, 'employee.update is not held')
})

test('an account with no role sees only the areas that need no permission', () => {
  const capabilities = capabilitiesFromSession({
    capabilities: {
      status: 'known',
      permissions: [],
      permissionScopes: {},
      roles: [],
      conflicts: [],
      resolvedAt: '2026-12-21T09:00:00.000Z',
    },
  })

  const groups = resolveNavigation({ capabilities, hasEmployeeRecord: true, includePlanned: true })
  const items = groups.flatMap((group) => group.items)

  assert.equal(items.length > 0, true, 'self-service is not permission-gated')
  for (const item of items) assert.equal(item.permission, null)
})

test('the ready navigation follows the permissions each shipped screen names', () => {
  // The organisation, attendance, schedule-configuration and leave screens are live, so their
  // entries are ready and what a role sees is decided by its own grants. The two roles agree on the
  // structure, attendance and schedule groups because both hold every read permission there. They
  // part company on leave, which is the point: `DEPARTMENT_MANAGER` approves leave and reads
  // balances, and holds neither `leave.update` (the cancellation queue) nor `leave_accrual.execute`
  // (the accrual runs), so two leave screens are an administrator's.
  const structure = ['branches', 'locations', 'departments', 'designations', 'positions']
  const time = ['attendance-records', 'attendance-report', 'attendance-corrections']
  const schedule = ['schedule-setup', 'shifts', 'work-schedules', 'schedule-assignments', 'holidays']
  const sharedLeave = ['leave-requests', 'leave-queue', 'leave-balances', 'leave-configuration', 'leave-reports']

  const manager = visibleIds(capabilitiesFromSession(sessionFor('DEPARTMENT_MANAGER')), { includePlanned: false })
  const admin = visibleIds(capabilitiesFromSession(sessionFor('SYSTEM_ADMIN')), { includePlanned: false })

  // The order is each role's emphasis (see `NAV_EMPHASIS`), so the administrator reads structure
  // first while a department manager reads their people and their leave queue first. Membership is
  // what the grants decide; only the reading order is a product choice.
  assert.deepEqual(admin, [
    'dashboard',
    ...structure,
    'employees',
    'profile-changes',
    ...time,
    ...schedule,
    'leave-requests',
    'leave-queue',
    'leave-cancellations',
    'leave-balances',
    'leave-configuration',
    'leave-reports',
    'leave-accrual',
  ])
  assert.deepEqual(manager, [
    'dashboard',
    'employees',
    ...sharedLeave,
    ...time,
    ...schedule,
    ...structure,
  ])
})

test('each structure screen is drawn for the permission it names, not for the group', () => {
  // One read permission, one screen. A group that appeared as a block would give an account holding
  // `branch.read` five destinations, four of which answer 403.
  const capabilities = capabilitiesFromSession({
    capabilities: {
      status: 'known',
      permissions: ['branch.read'],
      permissionScopes: {},
      roles: [],
      conflicts: [],
      resolvedAt: '2026-12-21T09:00:00.000Z',
    },
  })

  assert.deepEqual(visibleIds(capabilities, { includePlanned: false }), ['dashboard', 'branches'])
})
