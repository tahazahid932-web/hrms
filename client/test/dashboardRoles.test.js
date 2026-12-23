import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { SYSTEM_ROLE_CODES, SYSTEM_ROLE_PERMISSIONS } from '../../server/src/provisioning/roleCatalogue.js'
import { capabilitiesFromSession } from '../src/access/capabilities.js'
import {
  DASHBOARD_AUDIENCE,
  DASHBOARD_FOR_ROLE,
  RESOLUTION_REASON,
  RESOLUTION_STATUS,
  dashboardAccess,
  resolveDashboard,
  resolutionExplanation,
} from '../src/access/dashboards.js'
import { DASHBOARD_PATHS, DASHBOARD_ROUTES } from '../src/modules/dashboard/paths.js'
import { NAV_GROUPS, resolveNavigation } from '../src/access/navigation.js'
import { GUARD_MODE, resolveGuard, safeRedirect } from '../src/auth/session.js'
import {
  SUMMARY_SECTIONS,
  describeDashboard,
  describeSummary,
  identityRows,
  quickLinks,
  roleLabel,
} from '../src/modules/dashboard/viewModel.js'
import { allItems } from '../src/access/navigation.js'

/**
 * Six dashboards, one per audience.
 *
 * The routing policy is tested as functions, the way the rest of the client's navigation is: which
 * dashboard an account owns, whether it may open the one it asked for, and what happens when the
 * answer is "none of them". What is *not* testable here is whether the numbers are right — that is
 * the server's, and it is covered where the sections are counted.
 */

// --------------------------------------------------------------------- fixtures

/** A session whose capability payload says exactly what the test needs it to say. */
function sessionFor(roles, { status = 'known', permissions = [] } = {}) {
  return capabilitiesFromSession({
    capabilities: {
      status,
      permissions,
      permissionScopes: {},
      roles: roles.map((role) =>
        typeof role === 'string'
          ? { code: role, name: role, priority: 100, scopes: [{ type: 'GLOBAL' }] }
          : role,
      ),
      conflicts: [],
      resolvedAt: '2026-12-21T09:00:00.000Z',
    },
  })
}

/** A session holding one system role, as the server would order it. */
function sessionWithRole(role) {
  const priority = {
    SYSTEM_ADMIN: 900,
    HR_ADMIN: 700,
    HR_MANAGER: 600,
    OPERATIONS_MANAGER: 500,
    DEPARTMENT_MANAGER: 400,
  }[role]

  return sessionFor(
    [{ code: role, name: role, priority, scopes: [{ type: 'GLOBAL' }] }],
    { permissions: SYSTEM_ROLE_PERMISSIONS[role] ?? [] },
  )
}

const UNKNOWN = capabilitiesFromSession({})
const ANONYMOUS = capabilitiesFromSession(null)

// ------------------------------------------------------------------- the map

test('each role has its own dashboard, and no two share an address', () => {
  const paths = Object.values(DASHBOARD_FOR_ROLE).map((entry) => entry.path)

  assert.equal(new Set(paths).size, paths.length, 'two roles point at one dashboard')
  assert.equal(paths.length, SYSTEM_ROLE_CODES.length, 'every system role needs a dashboard')

  for (const path of paths) {
    assert.ok(path.endsWith('/dashboard'), `${path} does not look like a dashboard route`)
  }

  // The self-service dashboard and the neutral page are not role dashboards.
  assert.equal(paths.includes(DASHBOARD_ROUTES.EMPLOYEE_SELF_SERVICE), false)
  assert.equal(paths.includes(DASHBOARD_ROUTES.NEUTRAL), false)
  assert.equal(DASHBOARD_PATHS.length, SYSTEM_ROLE_CODES.length + 2)
})

test('every system role resolves to its own dashboard, at the address the map names', () => {
  for (const role of SYSTEM_ROLE_CODES) {
    const resolution = resolveDashboard({
      capabilities: sessionWithRole(role),
      hasEmployeeRecord: false,
    })

    assert.equal(resolution.status, RESOLUTION_STATUS.RESOLVED, role)
    assert.equal(resolution.audience, role)
    assert.equal(resolution.path, DASHBOARD_FOR_ROLE[role].path)
    assert.equal(resolution.reason, RESOLUTION_REASON.ROLE)
    assert.deepEqual(resolution.roles, [role])
  }
})

test('a role dashboard is chosen by the server’s order, not by this client', () => {
  // Two roles, ordered highest first as `authorizationService` returns them. The first is the winner.
  const resolution = resolveDashboard({
    capabilities: sessionFor([
      { code: 'HR_ADMIN', name: 'HR Admin', priority: 700, scopes: [] },
      { code: 'HR_MANAGER', name: 'HR Manager', priority: 600, scopes: [] },
    ]),
    hasEmployeeRecord: false,
  })

  assert.equal(resolution.audience, DASHBOARD_AUDIENCE.HR_ADMIN)
  assert.equal(resolution.path, DASHBOARD_ROUTES.HR_ADMIN)
})

test('holding a role and owning an employee record still lands on the role dashboard', () => {
  // Plenty of administrators are also employees. The work they do decides their home; the
  // self-service screens stay reachable from the workspace group.
  const resolution = resolveDashboard({
    capabilities: sessionWithRole('HR_MANAGER'),
    hasEmployeeRecord: true,
  })

  assert.equal(resolution.path, DASHBOARD_ROUTES.HR_MANAGER)
})

// ----------------------------------------------------------- no role at all

test('an account with no role and an employee record belongs in self-service', () => {
  const resolution = resolveDashboard({
    capabilities: sessionFor([]),
    hasEmployeeRecord: true,
  })

  assert.equal(resolution.status, RESOLUTION_STATUS.RESOLVED)
  assert.equal(resolution.audience, DASHBOARD_AUDIENCE.SELF_SERVICE)
  assert.equal(resolution.path, DASHBOARD_ROUTES.EMPLOYEE_SELF_SERVICE)
  assert.equal(resolution.reason, RESOLUTION_REASON.SELF_SERVICE)
})

test('an account with no role and no record has no dashboard, and is told so', () => {
  const resolution = resolveDashboard({ capabilities: sessionFor([]), hasEmployeeRecord: false })

  assert.equal(resolution.status, RESOLUTION_STATUS.UNRESOLVED)
  assert.equal(resolution.audience, DASHBOARD_AUDIENCE.NONE)
  assert.equal(resolution.path, DASHBOARD_ROUTES.NEUTRAL)
  assert.equal(resolution.reason, RESOLUTION_REASON.NO_ROLE)
})

test('an account whose record has not been checked yet is pending, not homeless', () => {
  const resolution = resolveDashboard({ capabilities: sessionFor([]), hasEmployeeRecord: undefined })

  assert.equal(resolution.status, RESOLUTION_STATUS.PENDING)
  assert.equal(resolution.path, null)
})

test('an unreadable capability payload refuses to guess a role', () => {
  // `capabilities: null` is what the server sends when it cannot describe an account. It is not an
  // invitation to infer a role from the account type.
  assert.equal(
    resolveDashboard({ capabilities: UNKNOWN, hasEmployeeRecord: false }).status,
    RESOLUTION_STATUS.UNRESOLVED,
  )
  assert.equal(
    resolveDashboard({ capabilities: UNKNOWN, hasEmployeeRecord: false }).reason,
    RESOLUTION_REASON.CAPABILITIES_UNKNOWN,
  )

  // The one thing that can still be known without permissions is ownership of a record.
  assert.equal(
    resolveDashboard({ capabilities: UNKNOWN, hasEmployeeRecord: true }).audience,
    DASHBOARD_AUDIENCE.SELF_SERVICE,
  )
  assert.equal(
    resolveDashboard({ capabilities: UNKNOWN, hasEmployeeRecord: undefined }).status,
    RESOLUTION_STATUS.PENDING,
  )
})

test('a signed-out session resolves to nothing at all', () => {
  const resolution = resolveDashboard({ capabilities: ANONYMOUS, hasEmployeeRecord: true })

  assert.equal(resolution.status, RESOLUTION_STATUS.UNRESOLVED)
  assert.equal(resolution.reason, RESOLUTION_REASON.NO_SESSION)
})

// ------------------------------------------------------------- the hard cases

test('two roles at the same priority leave no dashboard, rather than the alphabetically first one', () => {
  const resolution = resolveDashboard({
    capabilities: sessionFor([
      { code: 'HR_MANAGER', name: 'HR Manager', priority: 600, scopes: [] },
      { code: 'SOMETHING_CUSTOM', name: 'Custom', priority: 600, scopes: [] },
    ]),
    hasEmployeeRecord: false,
  })

  assert.equal(resolution.status, RESOLUTION_STATUS.UNRESOLVED)
  assert.equal(resolution.reason, RESOLUTION_REASON.AMBIGUOUS_ROLES)
  assert.equal(resolution.path, DASHBOARD_ROUTES.NEUTRAL)
  assert.deepEqual(resolution.roles, ['HR_MANAGER', 'SOMETHING_CUSTOM'])
})

test('a role this build has no dashboard for never falls back to the administrator’s', () => {
  const withRecord = resolveDashboard({
    capabilities: sessionFor([{ code: 'FACILITIES_COORDINATOR', name: 'Facilities', priority: 300, scopes: [] }]),
    hasEmployeeRecord: true,
  })
  const withoutRecord = resolveDashboard({
    capabilities: sessionFor([{ code: 'FACILITIES_COORDINATOR', name: 'Facilities', priority: 300, scopes: [] }]),
    hasEmployeeRecord: false,
  })

  assert.equal(withRecord.audience, DASHBOARD_AUDIENCE.SELF_SERVICE)
  assert.equal(withoutRecord.status, RESOLUTION_STATUS.UNRESOLVED)
  assert.equal(withoutRecord.reason, RESOLUTION_REASON.UNKNOWN_ROLE)
  assert.notEqual(withoutRecord.path, DASHBOARD_ROUTES.SYSTEM_ADMIN)
})

test('every unresolved resolution has a sentence explaining it', () => {
  for (const reason of Object.values(RESOLUTION_REASON)) {
    const resolution = { status: RESOLUTION_STATUS.UNRESOLVED, reason }
    const explanation = resolutionExplanation(resolution)

    assert.equal(typeof explanation, 'string')
    assert.ok(explanation.length > 20, `${reason} explains itself in a sentence`)
  }

  assert.equal(resolutionExplanation({ status: RESOLUTION_STATUS.RESOLVED }), null)
})

// ------------------------------------------------------------ opening a screen

test('a dashboard opens for its own audience and redirects everybody else', () => {
  for (const role of SYSTEM_ROLE_CODES) {
    const resolution = resolveDashboard({
      capabilities: sessionWithRole(role),
      hasEmployeeRecord: false,
    })

    assert.deepEqual(dashboardAccess({ audience: role, resolution }), { action: 'render' })

    for (const other of SYSTEM_ROLE_CODES.filter((code) => code !== role)) {
      assert.deepEqual(
        dashboardAccess({ audience: other, resolution }),
        { action: 'redirect', to: DASHBOARD_FOR_ROLE[role].path },
        `${role} was allowed onto ${other}'s dashboard`,
      )
    }
  }
})

test('a self-service account cannot open any role dashboard', () => {
  const resolution = resolveDashboard({
    capabilities: UNKNOWN,
    hasEmployeeRecord: true,
  })

  for (const role of SYSTEM_ROLE_CODES) {
    assert.deepEqual(dashboardAccess({ audience: role, resolution }), {
      action: 'redirect',
      to: DASHBOARD_ROUTES.EMPLOYEE_SELF_SERVICE,
    })
  }

  assert.deepEqual(
    dashboardAccess({ audience: DASHBOARD_AUDIENCE.SELF_SERVICE, resolution }),
    { action: 'render' },
  )
})

test('a screen waiting on the session renders nothing and redirects nowhere yet', () => {
  const resolution = resolveDashboard({ capabilities: sessionFor([]), hasEmployeeRecord: undefined })

  for (const role of SYSTEM_ROLE_CODES) {
    assert.deepEqual(dashboardAccess({ audience: role, resolution }), { action: 'wait' })
  }
})

test('an unresolved, malformed or forgotten audience ends at the neutral page', () => {
  const unresolved = resolveDashboard({ capabilities: sessionFor([]), hasEmployeeRecord: false })

  assert.deepEqual(dashboardAccess({ audience: DASHBOARD_AUDIENCE.HR_ADMIN, resolution: unresolved }), {
    action: 'redirect',
    to: DASHBOARD_ROUTES.NEUTRAL,
  })

  // Shapes this function does not recognise: no resolution, an empty one, and a resolution whose
  // status is a string nobody defined. All three refuse rather than pick a dashboard.
  for (const resolution of [null, undefined, {}, { status: 'nonsense', path: null }]) {
    assert.deepEqual(
      dashboardAccess({ audience: DASHBOARD_AUDIENCE.SYSTEM_ADMIN, resolution }),
      { action: 'redirect', to: DASHBOARD_ROUTES.NEUTRAL },
    )
  }

  // A screen asking for an audience this build has no route for still redirects a resolved session
  // to the dashboard that session owns, which is the only safe answer left.
  const resolved = resolveDashboard({ capabilities: sessionWithRole('HR_ADMIN'), hasEmployeeRecord: false })
  assert.deepEqual(dashboardAccess({ audience: 'SOMETHING_ELSE', resolution: resolved }), {
    action: 'redirect',
    to: DASHBOARD_ROUTES.HR_ADMIN,
  })
})

// -------------------------------------------------------------- sign-in flow

test('signing in with another role’s dashboard in the URL lands on your own', () => {
  for (const role of SYSTEM_ROLE_CODES) {
    const decision = resolveGuard({
      mode: GUARD_MODE.ANONYMOUS_ONLY,
      status: 'authenticated',
      mustChangePassword: false,
      from: DASHBOARD_ROUTES.SYSTEM_ADMIN,
      dashboard: resolveDashboard({ capabilities: sessionWithRole(role), hasEmployeeRecord: false }),
    })

    assert.deepEqual(decision, { action: 'navigate', to: DASHBOARD_FOR_ROLE[role].path })
  }
})

test('a hostile destination is still refused, whatever dashboard the account owns', () => {
  const dashboard = resolveDashboard({ capabilities: sessionWithRole('HR_ADMIN'), hasEmployeeRecord: false })

  for (const hostile of ['//evil.example', 'https://evil.example/x', 'javascript:alert(1)', '/\\evil.example']) {
    assert.equal(safeRedirect(hostile, dashboard.path), dashboard.path)
  }
})

// ---------------------------------------------------------------- the routes

const DASHBOARD_ROUTE_SOURCE = readFileSync(
  new URL('../src/app/routes/dashboardRoutes.jsx', import.meta.url),
  'utf8',
)

test('the router declares every dashboard, each behind the guard for its own audience', () => {
  for (const role of Object.keys(DASHBOARD_FOR_ROLE)) {
    assert.ok(
      DASHBOARD_ROUTE_SOURCE.includes(`path: DASHBOARD_ROUTES.${role},`),
      `${role} has no route`,
    )
  }
  assert.ok(DASHBOARD_ROUTE_SOURCE.includes('path: DASHBOARD_ROUTES.NEUTRAL,'))

  // Five role pages plus the neutral page; employee self-service lives with its own screens.
  assert.equal((DASHBOARD_ROUTE_SOURCE.match(/path: DASHBOARD_ROUTES\./g) ?? []).length, 6)

  // Each role dashboard is wrapped in a guard naming the same audience the map gives it.
  for (const role of Object.keys(DASHBOARD_FOR_ROLE)) {
    const guarded = new RegExp(
      `path: DASHBOARD_ROUTES\\.${role},[\\s\\S]{0,400}?audience=\\{DASHBOARD_AUDIENCE\\.${role}\\}`,
    )
    assert.match(DASHBOARD_ROUTE_SOURCE, guarded, `${role}'s route is not guarded for its audience`)
  }

  // The neutral page is not behind a dashboard guard: it is where a refused session is sent.
  const neutralBlock = DASHBOARD_ROUTE_SOURCE.slice(
    DASHBOARD_ROUTE_SOURCE.indexOf('path: DASHBOARD_ROUTES.NEUTRAL'),
    DASHBOARD_ROUTE_SOURCE.indexOf('path: DASHBOARD_ROUTES.SYSTEM_ADMIN'),
  )
  assert.doesNotMatch(neutralBlock, /RequireDashboard/)
})

test('the self-service dashboard is declared with the self-service screens, not with the roles', () => {
  const ess = readFileSync(new URL('../src/app/routes/essRoutes.jsx', import.meta.url), 'utf8')

  assert.match(ess, /path: ESS_ROUTES\.DASHBOARD/)
  assert.doesNotMatch(ess, /DASHBOARD_ROUTES\.SYSTEM_ADMIN|DASHBOARD_ROUTES\.HR_ADMIN/)
  assert.doesNotMatch(DASHBOARD_ROUTE_SOURCE, /EMPLOYEE_SELF_SERVICE/)
})

// ------------------------------------------------------- navigation emphasis

test('the sidebar points at the dashboard the account owns', () => {
  for (const role of SYSTEM_ROLE_CODES) {
    const groups = resolveNavigation({
      capabilities: sessionWithRole(role),
      hasEmployeeRecord: false,
    })
    const item = groups.flatMap((group) => group.items).find((entry) => entry.id === 'dashboard')

    assert.equal(item.path, DASHBOARD_FOR_ROLE[role].path, `${role}'s sidebar link is wrong`)
    assert.equal(groups[0].id, 'overview', 'the dashboard stays the first group')
  }
})

test('an employee’s sidebar does not offer the same screen twice', () => {
  const groups = resolveNavigation({ capabilities: UNKNOWN, hasEmployeeRecord: true })
  const ids = groups.flatMap((group) => group.items.map((item) => item.id))

  assert.equal(ids.includes('dashboard'), false)
  assert.deepEqual(groups.map((group) => group.id), ['workspace'])
})

test('each role reads the groups it uses first, and every group is placed once', () => {
  const registryIds = NAV_GROUPS.map((group) => group.id)

  for (const role of SYSTEM_ROLE_CODES) {
    const ids = resolveNavigation({
      capabilities: sessionWithRole(role),
      hasEmployeeRecord: true,
    }).map((group) => group.id)

    assert.equal(new Set(ids).size, ids.length, `${role} has a duplicated group`)
    for (const id of ids) assert.ok(registryIds.includes(id), `${role} invented the group ${id}`)
    assert.equal(ids[0], 'overview')
    assert.equal(ids[1], 'workspace')
  }

  // Two roles with different jobs read the sidebar differently.
  const admin = resolveNavigation({ capabilities: sessionWithRole('SYSTEM_ADMIN'), hasEmployeeRecord: false })
  const department = resolveNavigation({
    capabilities: sessionWithRole('DEPARTMENT_MANAGER'),
    hasEmployeeRecord: false,
  })

  assert.notDeepEqual(
    admin.map((group) => group.id),
    department.map((group) => group.id),
  )
})

// ----------------------------------------------------------------- scope copy

test('a role that has a scope is never described as having none', () => {
  // `scopeSummary` already holds the sentence ("everywhere", "3 departments"). Running the describer
  // over it a second time turned every scope into "No scope recorded" on two dashboards, which reads
  // as "your grants cover nothing" — the opposite of the truth.
  const capabilities = sessionWithRole('DEPARTMENT_MANAGER')
  const model = describeDashboard({ user: null, employee: null, capabilities, groups: [] })

  assert.equal(model.identity.scopeSummary.length, 1)
  assert.equal(model.identity.scopeSummary[0].scopes, 'everywhere')
})

test('no dashboard page re-describes a scope it was already given', () => {
  for (const file of [
    '../src/modules/dashboard/AdminDashboard.jsx',
    '../src/modules/dashboard/HrAdminDashboard.jsx',
    '../src/modules/dashboard/HrManagerDashboard.jsx',
    '../src/modules/dashboard/OperationsDashboard.jsx',
    '../src/modules/dashboard/DepartmentDashboard.jsx',
  ]) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8')
    assert.doesNotMatch(source, /describeScopes\(entry\.scopes\)/, `${file} double-describes its scope`)
  }
})

// ------------------------------------------------------- the summary selection

const SUMMARY = {
  generatedAt: '2026-12-21T09:00:00.000Z',
  sections: [
    { key: 'workforce', included: true, data: { employees: 12 } },
    { key: 'attendanceToday', included: true, data: { records: 3, byStatus: { PRESENT: 3 }, date: '2026-12-21' } },
    { key: 'leave', included: true, data: { pendingApprovals: 2 } },
    { key: 'leaveCancellations', included: false, reason: 'PERMISSION_NOT_HELD' },
    { key: 'attendanceCorrections', included: true, data: { pendingCorrections: 1 } },
    { key: 'profileChanges', included: true, data: { pendingProfileChanges: 0 } },
    { key: 'leaveBalances', included: true, data: { balances: 4, availableDays: 40, periodYear: 2026 } },
  ],
}

test('a dashboard reads the sections it asks for, in the order it asks for them', () => {
  const model = describeSummary(SUMMARY, {
    selection: ['leave', 'workforce', 'attendanceCorrections'],
  })

  assert.deepEqual(model.blocks.map((block) => block.key), ['leave', 'workforce', 'attendanceCorrections'])
  assert.deepEqual(model.counts, { available: 3, reported: 3 })
})

test('a section the page leaves out is not reported as a refusal', () => {
  // The operations dashboard reads one section. The other six are not "missing": this page does not
  // ask for them, and printing six permission notices would be six pieces of noise.
  const model = describeSummary(SUMMARY, { selection: ['attendanceToday'] })

  assert.deepEqual(model.blocks.map((block) => block.key), ['attendanceToday'])
  assert.deepEqual(model.omissions, [])
  assert.deepEqual(model.counts, { available: 1, reported: 1 })
})

test('a section the page asks for and the server withholds is still an omission', () => {
  const model = describeSummary(SUMMARY, {
    selection: ['workforce', 'leaveCancellations'],
  })

  assert.deepEqual(model.blocks.map((block) => block.key), ['workforce'])
  assert.equal(model.omissions.length, 1)
  assert.deepEqual(model.omissions[0].sections.map((section) => section.key), ['leaveCancellations'])
  assert.deepEqual(model.counts, { available: 1, reported: 2 })
})

test('a selection this client cannot read is ignored rather than invented', () => {
  const model = describeSummary(SUMMARY, { selection: ['notARealSection', 'workforce', 'workforce'] })

  assert.deepEqual(model.blocks.map((block) => block.key), ['workforce'])
})

// --------------------------------------------------------------- quick links

test('quick links follow the order the page asks for and drop what the session cannot reach', () => {
  const groups = resolveNavigation({ capabilities: sessionWithRole('DEPARTMENT_MANAGER'), hasEmployeeRecord: false })
  const links = quickLinks(groups, ['leave-queue', 'employees', 'leave-accrual', 'not-a-screen'])

  assert.deepEqual(links.map((link) => link.id), ['leave-queue', 'employees'])
  for (const link of links) {
    assert.ok(link.path.startsWith('/'))
    assert.equal(typeof link.groupLabel, 'string')
  }
})

test('no dashboard offers a screen that does not exist, or one its role cannot open', () => {
  // A shortcut list is a promise. Every kebab-case id in a dashboard page is a navigation id, so the
  // registry must know it and the role must reach it — otherwise the page is advertising a 404 or a
  // 403 in a friendly font.
  const sources = {
    SYSTEM_ADMIN: '../src/modules/dashboard/AdminDashboard.jsx',
    HR_ADMIN: '../src/modules/dashboard/HrAdminDashboard.jsx',
    HR_MANAGER: '../src/modules/dashboard/HrManagerDashboard.jsx',
    OPERATIONS_MANAGER: '../src/modules/dashboard/OperationsDashboard.jsx',
    DEPARTMENT_MANAGER: '../src/modules/dashboard/DepartmentDashboard.jsx',
  }

  const known = new Set(allItems().map((item) => item.id))
  const kebab = /'([a-z]+(?:-[a-z]+)+)'/g

  for (const [role, file] of Object.entries(sources)) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8')
    const ids = [...source.matchAll(kebab)].map((match) => match[1])
    const reachable = new Set(
      resolveNavigation({ capabilities: sessionWithRole(role), hasEmployeeRecord: false }).flatMap(
        (group) => group.items.map((item) => item.id),
      ),
    )

    assert.ok(ids.length > 0, `${role} offers no shortcut at all`)
    for (const id of ids) {
      assert.ok(known.has(id), `${role} offers "${id}", which is not a navigation destination`)
      assert.ok(reachable.has(id), `${role} offers "${id}", which its roles cannot open`)
    }
  }
})

test('the six pages ask for different readings of the same seven sections', () => {
  const pages = [
    '../src/modules/dashboard/AdminDashboard.jsx',
    '../src/modules/dashboard/HrAdminDashboard.jsx',
    '../src/modules/dashboard/HrManagerDashboard.jsx',
    '../src/modules/dashboard/OperationsDashboard.jsx',
    '../src/modules/dashboard/DepartmentDashboard.jsx',
  ]

  const selections = pages.map((file) => {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8')
    const list = source.match(/\[([\s\S]*?)\]/g) ?? []
    return list
      .flatMap((group) => [...group.matchAll(/'([a-zA-Z]+)'/g)].map((match) => match[1]))
      .filter((key) => SUMMARY_SECTIONS[key] !== undefined)
  })

  for (const selection of selections) {
    for (const key of selection) {
      assert.ok(SUMMARY_SECTIONS[key] !== undefined, `${key} is not a section the server sends`)
    }
  }

  const signatures = selections.map((selection) => [...new Set(selection)].sort().join('|'))
  assert.equal(new Set(signatures).size >= 4, true, 'the dashboards read the same sections in the same way')
})

// ------------------------------------------------------------------- identity

test('the session rows name what the payload really holds', () => {
  const capabilities = sessionWithRole('HR_ADMIN')
  const groups = resolveNavigation({ capabilities, hasEmployeeRecord: false })
  const model = describeDashboard({
    user: { email: 'hr@systems.example', accountType: 'SYSTEM_ADMIN' },
    employee: null,
    capabilities,
    groups,
  })
  const rows = identityRows(model, capabilities)

  assert.deepEqual(rows.map((row) => row.label), [
    'Signed in as',
    'Email',
    'Account type',
    'Roles',
    'Permissions held',
    'Last sign-in',
  ])
  assert.equal(rows.find((row) => row.label === 'Roles').value, roleLabel('HR_ADMIN'))
  assert.equal(rows.find((row) => row.label === 'Last sign-in').value, 'Not recorded on this session')
})
