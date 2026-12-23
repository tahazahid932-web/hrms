import assert from 'node:assert/strict'
import test from 'node:test'
import { IMPLEMENTED_PERMISSION_CODES } from '../../server/src/provisioning/permissionCatalogue.js'
import { SYSTEM_ROLE_CODES, SYSTEM_ROLE_PERMISSIONS } from '../../server/src/provisioning/roleCatalogue.js'
import {
  IMPLEMENTED_PERMISSIONS,
  PERMISSIONS,
  ROLE_LABELS,
  isKnownPermission,
} from '../src/auth/permissions.js'
import {
  CAPABILITY_STATUS,
  can,
  canAll,
  canAny,
  capabilitiesFromSession,
  isPermitted,
  scopeFor,
} from '../src/access/capabilities.js'
import {
  ITEM_STATE,
  NAV_GROUPS,
  allItems,
  defaultDestination,
  isItemActive,
  plannedItems,
  readyItems,
  resolveNavigation,
} from '../src/access/navigation.js'
import { ESS_ROUTES } from '../src/ess/paths.js'
import { DASHBOARD_PATHS, DASHBOARD_ROUTES } from '../src/modules/dashboard/paths.js'
import { ATTENDANCE_ROUTES } from '../src/modules/attendance/paths.js'
import { SCHEDULE_ROUTES } from '../src/modules/schedule/paths.js'
import { LEAVE_ROUTES } from '../src/modules/leave/paths.js'
import { EMPLOYEE_ROUTES } from '../src/modules/employees/paths.js'
import { ORGANISATION_ROUTES } from '../src/modules/organisation/paths.js'
import { PEOPLE_ROUTES } from '../src/modules/people/paths.js'

/**
 * The access model, checked against the server's own catalogues.
 *
 * The client owns no authority: the API refuses what it refuses. What the client owns is a *copy* of
 * the permission list, used to decide what to draw. That copy is the thing that rots, so these tests
 * import the server's catalogues directly and fail when the two disagree.
 *
 * They also check the behaviour the shell depends on: three capability states (`known`, `unknown`,
 * `anonymous`), a navigation resolver that never guesses, and the five roles each seeing the areas
 * their permissions actually allow.
 */

const SESSION_WITH = (permissions) => ({ email: 'user@systems.example', permissions })

// ------------------------------------------------------- catalogue agreement

test('the client permission list is exactly the server list, in the same order', () => {
  assert.deepEqual([...IMPLEMENTED_PERMISSIONS], [...IMPLEMENTED_PERMISSION_CODES])
})

test('every grouped permission constant is a code the server implements', () => {
  const codes = Object.values(PERMISSIONS).flatMap((group) => Object.values(group))

  assert.ok(codes.length > 0)
  for (const code of codes) {
    assert.equal(isKnownPermission(code), true, `${code} is not in the server catalogue`)
  }
})

test('the client knows a label for each of the five system roles, and no invented role', () => {
  assert.deepEqual([...SYSTEM_ROLE_CODES].sort(), Object.keys(ROLE_LABELS).sort())
  assert.equal(Object.keys(ROLE_LABELS).length, 5)
  assert.equal('EMPLOYEE' in ROLE_LABELS, false, 'EMPLOYEE is an account type, not a role')
})

test('every permission a navigation entry asks for exists on the server', () => {
  for (const item of allItems()) {
    if (item.permission === null) continue
    assert.equal(isKnownPermission(item.permission), true, `${item.id} asks for unknown permission ${item.permission}`)
  }
})

// --------------------------------------------------------- capability states

test('a session without a permission list is "unknown", never "no permissions"', () => {
  const capabilities = capabilitiesFromSession({ email: 'user@systems.example' })

  assert.equal(capabilities.status, CAPABILITY_STATUS.UNKNOWN)
  assert.deepEqual(capabilities.permissions, [])
  assert.ok(capabilities.reason.length > 0)
  assert.equal(can(capabilities, PERMISSIONS.EMPLOYEE.READ), undefined)
  assert.equal(isPermitted(capabilities, PERMISSIONS.EMPLOYEE.READ), false)
})

test('no session is "anonymous", which is a different state from unknown', () => {
  assert.equal(capabilitiesFromSession(null).status, CAPABILITY_STATUS.ANONYMOUS)
  assert.equal(capabilitiesFromSession(undefined).status, CAPABILITY_STATUS.ANONYMOUS)
})

test('a session that carries permissions is "known", and answers true and false', () => {
  const capabilities = capabilitiesFromSession(SESSION_WITH(['employee.read']))

  assert.equal(capabilities.status, CAPABILITY_STATUS.KNOWN)
  assert.equal(can(capabilities, 'employee.read'), true)
  assert.equal(can(capabilities, 'leave.approve'), false)
  assert.equal(isPermitted(capabilities, 'employee.read'), true)
  assert.equal(isPermitted(capabilities, 'leave.approve'), false)
})

test('a malformed permission list is treated as missing, not as empty', () => {
  assert.equal(capabilitiesFromSession({ permissions: 'employee.read' }).status, CAPABILITY_STATUS.UNKNOWN)
  assert.equal(capabilitiesFromSession({ permissions: { read: true } }).status, CAPABILITY_STATUS.UNKNOWN)
  assert.equal(capabilitiesFromSession({ permissions: null }).status, CAPABILITY_STATUS.UNKNOWN)
})

test('blank codes are dropped and scopes are keyed by permission', () => {
  const capabilities = capabilitiesFromSession({
    permissions: ['employee.read', '', 'leave.read'],
    scopes: [
      { permission: 'employee.read', scope: { type: 'DEPARTMENT', departmentId: 'd1' } },
      { permission: '', scope: { type: 'GLOBAL' } },
    ],
  })

  assert.deepEqual(capabilities.permissions, ['employee.read', 'leave.read'])
  // A legacy flat scope is normalised to the same list shape the current payload uses, so a screen
  // never has to know which server version answered.
  assert.deepEqual(scopeFor(capabilities, 'employee.read'), [
    { type: 'DEPARTMENT', departmentId: 'd1' },
  ])
  assert.equal(scopeFor(capabilities, 'leave.read'), null)
  assert.equal(scopeFor(capabilitiesFromSession({}), 'employee.read'), null)
})

test('all-of, any-of and single checks keep "unknown" separate from "no"', () => {
  const known = capabilitiesFromSession(SESSION_WITH(['employee.read', 'employee.update']))
  const unknown = capabilitiesFromSession({})
  const denied = capabilitiesFromSession(SESSION_WITH(['leave.read']))

  assert.equal(canAll(known, ['employee.read', 'employee.update']), true)
  assert.equal(canAll(known, ['employee.read', 'leave.approve']), false)
  assert.equal(canAll(unknown, ['employee.read']), undefined)
  assert.equal(canAny(known, ['leave.approve', 'employee.update']), true)
  assert.equal(canAny(denied, ['employee.read', 'leave.approve']), false)
  assert.equal(canAny(unknown, ['employee.read']), undefined)
  assert.equal(can(known, ''), undefined)
  assert.equal(can(known, null), undefined)
})

// --------------------------------------------------------------- navigation

test('an unknown capability draws only what needs no permission, and says nothing it cannot prove', () => {
  // An unknown capability cannot name a role, so the only navigation left is the one that needs no
  // permission: employee self-service, which the record itself unlocks. The Overview entry is absent
  // because it would point at this same screen under a second name.
  const groups = resolveNavigation({
    capabilities: capabilitiesFromSession({}),
    hasEmployeeRecord: true,
  })

  const ids = groups.flatMap((group) => group.items.map((item) => item.id))

  assert.deepEqual(ids, ['my-dashboard', 'my-attendance', 'my-schedule', 'my-requests', 'my-corrections', 'my-documents', 'my-profile', 'my-profile-changes', 'my-cancellations', 'my-notifications'])
  assert.equal(ids.includes('employees'), false)
  assert.equal(ids.includes('leave-queue'), false)
})

test('a signed-out session has no navigation at all', () => {
  assert.deepEqual(resolveNavigation({ capabilities: capabilitiesFromSession(null), hasEmployeeRecord: undefined }), [])
})

test('employee self-service is ownership-based, so it needs the record rather than a permission', () => {
  const capabilities = capabilitiesFromSession({})

  const withoutRecord = resolveNavigation({ capabilities, hasEmployeeRecord: false })
  const unknownRecord = resolveNavigation({ capabilities, hasEmployeeRecord: undefined })
  const withRecord = resolveNavigation({ capabilities, hasEmployeeRecord: true })

  // Without a record (and without a role) there is no workspace group; the Overview entry survives
  // because it now points at the neutral page, which explains the account instead of guessing.
  assert.deepEqual(withoutRecord.map((group) => group.id), ['overview'])
  assert.deepEqual(unknownRecord.map((group) => group.id), ['overview'])
  assert.deepEqual(withRecord.map((group) => group.id), ['workspace'])
})

test('the administrator sees every area the server grants, and the operations manager does not see the employee directory', () => {
  const navigationFor = (role) =>
    resolveNavigation({
      capabilities: capabilitiesFromSession(SESSION_WITH(SYSTEM_ROLE_PERMISSIONS[role])),
      hasEmployeeRecord: false,
      includePlanned: true,
    }).flatMap((group) => group.items.map((item) => item.id))

  const admin = navigationFor('SYSTEM_ADMIN')
  const hrAdmin = navigationFor('HR_ADMIN')
  const hrManager = navigationFor('HR_MANAGER')
  const operations = navigationFor('OPERATIONS_MANAGER')
  const department = navigationFor('DEPARTMENT_MANAGER')

  // Everybody reaches the dashboard.
  for (const ids of [admin, hrAdmin, hrManager, operations, department]) {
    assert.ok(ids.includes('dashboard'))
  }

  // The employee directory needs employee.read, which OPERATIONS_MANAGER does not hold.
  assert.ok(admin.includes('employees'))
  assert.ok(hrAdmin.includes('employees'))
  assert.ok(hrManager.includes('employees'))
  assert.ok(department.includes('employees'))
  assert.equal(operations.includes('employees'), false)

  // The leave approval queue needs leave.approve, held by four of the five roles.
  assert.equal(operations.includes('leave-queue'), false)
  assert.ok(department.includes('leave-queue'))

  // Writing organisation data is an administrator's job.
  assert.ok(admin.includes('designations'))
  assert.equal(operations.includes('designations'), true) // read is granted to all five
  assert.ok(admin.includes('leave-cancellations')) // leave.update
  assert.equal(operations.includes('leave-cancellations'), false) // no leave.update
})

test('no role-gated entry is drawn for a permission the role does not hold', () => {
  for (const role of SYSTEM_ROLE_CODES) {
    const held = new Set(SYSTEM_ROLE_PERMISSIONS[role])
    const items = resolveNavigation({
      capabilities: capabilitiesFromSession(SESSION_WITH([...held])),
      hasEmployeeRecord: true,
      includePlanned: true,
    }).flatMap((group) => group.items)

    for (const item of items) {
      if (item.permission === null) continue
      assert.ok(held.has(item.permission), `${role} was shown ${item.id}, which needs ${item.permission}`)
    }
  }
})

test('planned modules are recorded but never rendered', () => {
  const renderedByDefault = resolveNavigation({
    capabilities: capabilitiesFromSession(SESSION_WITH([...IMPLEMENTED_PERMISSIONS])),
    hasEmployeeRecord: true,
  }).flatMap((group) => group.items)

  // Every area with an endpoint now has a screen, so the registry holds no planned entry today and
  // the loop below checks nothing. It stays because the rule is what matters: the moment an area is
  // recorded ahead of its screen, this test proves the sidebar still does not offer it.
  for (const planned of plannedItems()) {
    assert.equal(
      renderedByDefault.some((item) => item.id === planned.id),
      false,
      `${planned.id} is planned but was rendered`,
    )
  }
  for (const item of renderedByDefault) {
    assert.equal(item.state, ITEM_STATE.READY, `${item.id} is planned but was rendered`)
  }
  assert.equal(renderedByDefault.some((item) => item.state === ITEM_STATE.PLANNED), false)
})

test('the registry is internally consistent: unique ids, a path for everything ready, no path for anything planned', () => {
  const ids = allItems().map((item) => item.id)

  assert.equal(new Set(ids).size, ids.length, 'two navigation entries share an id')

  for (const item of readyItems()) {
    assert.equal(typeof item.path, 'string')
    assert.ok(item.path.startsWith('/'), `${item.id} has a relative path`)
    assert.equal(item.state, ITEM_STATE.READY)
  }

  for (const item of plannedItems()) {
    assert.equal(item.path === null || item.state === ITEM_STATE.PLANNED, true)
  }

  assert.ok(NAV_GROUPS.length >= 4)
  for (const group of NAV_GROUPS) {
    assert.equal(typeof group.id, 'string')
    assert.equal(typeof group.label, 'string')
    assert.ok(group.items.length > 0)
  }
})

test('every ready destination is a route this build actually declares', () => {
  const declared = new Set([
    ...DASHBOARD_PATHS,
    ...Object.values(ESS_ROUTES),
    ...Object.values(ORGANISATION_ROUTES),
    ...Object.values(EMPLOYEE_ROUTES),
    ...Object.values(PEOPLE_ROUTES),
    ...Object.values(ATTENDANCE_ROUTES),
    ...Object.values(SCHEDULE_ROUTES),
    ...Object.values(LEAVE_ROUTES),
  ])

  for (const item of readyItems()) {
    assert.ok(declared.has(item.path), `${item.id} points at ${item.path}, which no route declares`)
  }
})

test('an entry stays active on its own children but not on a sibling with a similar name', () => {
  const requests = readyItems().find((item) => item.id === 'my-requests')

  assert.equal(isItemActive('/employee/requests', requests), true)
  assert.equal(isItemActive('/employee/requests/leave/abc', requests), true)
  assert.equal(isItemActive('/employee/requests-archive', requests), false)
  assert.equal(isItemActive('/employee/dashboard', requests), false)
  assert.equal(isItemActive('/employee/dashboard', null), false)
})

test('the fallback destination is the neutral route, never the dashboard of one role', () => {
  // A 404 page, an access-denied page and an error page all offer "go home" without knowing who is
  // reading them. `/dashboard` reads the session and forwards, so the fallback cannot be a screen
  // that belongs to one audience.
  assert.equal(defaultDestination(), DASHBOARD_ROUTES.NEUTRAL)
  assert.equal(DASHBOARD_PATHS.includes(defaultDestination()), true)
})
