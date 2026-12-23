import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AUTH_ROUTES,
  AUTH_STATUS,
  GUARD_MODE,
  accountTypeLabel,
  isAuthRoute,
  isDashboardPath,
  resolveGuard,
  safeRedirect,
} from '../src/auth/session.js'
import { DASHBOARD_AUDIENCE, resolveDashboard } from '../src/access/dashboards.js'
import { capabilitiesFromSession } from '../src/access/capabilities.js'
import { DASHBOARD_ROUTES } from '../src/modules/dashboard/paths.js'
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  passwordProblems,
} from '../src/auth/passwordPolicy.js'

/**
 * The client's routing policy, tested as functions.
 *
 * These are navigation rules, not security controls — the API refuses what it refuses — so the
 * tests describe where a user is sent, and that no crafted destination can send them off-site.
 */

const LOADING = AUTH_STATUS.LOADING
const IN = AUTH_STATUS.AUTHENTICATED
const OUT = AUTH_STATUS.ANONYMOUS

/** The dashboard resolution for one role, as the guard receives it. */
function dashboardFor(role) {
  return resolveDashboard({
    capabilities: capabilitiesFromSession({
      capabilities: {
        status: 'known',
        permissions: [],
        permissionScopes: {},
        roles: [{ code: role, name: role, priority: 100, scopes: [{ type: 'GLOBAL' }] }],
        conflicts: [],
        resolvedAt: '2026-12-21T09:00:00.000Z',
      },
    }),
    hasEmployeeRecord: false,
  })
}

const ADMIN_DASHBOARD = dashboardFor('SYSTEM_ADMIN')
const EMPLOYEE_DASHBOARD = resolveDashboard({
  capabilities: capabilitiesFromSession({
    capabilities: {
      status: 'known',
      permissions: [],
      permissionScopes: {},
      roles: [],
      conflicts: [],
      resolvedAt: '2026-12-21T09:00:00.000Z',
    },
  }),
  hasEmployeeRecord: true,
})

function decide(overrides) {
  return resolveGuard({
    mode: GUARD_MODE.PROTECTED,
    status: IN,
    mustChangePassword: false,
    from: '/employees',
    dashboard: ADMIN_DASHBOARD,
    ...overrides,
  })
}

// ------------------------------------------------------------------ landing paths

test('a dashboard path is recognised, with or without a query string', () => {
  assert.equal(isDashboardPath('/admin/dashboard'), true)
  assert.equal(isDashboardPath('/hr/dashboard'), true)
  assert.equal(isDashboardPath('/employees?page=2'), false)
  assert.equal(isDashboardPath('/employees'), false)
  assert.equal(isDashboardPath(null), false)
})

test('account types have display labels and never look like permissions', () => {
  assert.equal(accountTypeLabel('SYSTEM_ADMIN'), 'Administrator')
  assert.equal(accountTypeLabel('EMPLOYEE'), 'Employee')
  assert.equal(accountTypeLabel('UNKNOWN'), 'Signed-in user')
})

// ---------------------------------------------------------------- redirect safety

test('a post-login destination is accepted only when it is a path in this application', () => {
  const fallback = '/admin/dashboard'

  assert.equal(safeRedirect('/employee/dashboard', fallback), '/employee/dashboard')
  assert.equal(safeRedirect('/employees?page=2', fallback), '/employees?page=2')

  for (const authRoute of ['/login', '/change-password', '/login?next=/employees']) {
    assert.equal(safeRedirect(authRoute, fallback), fallback, `refused: ${authRoute}`)
  }

  for (const hostile of [
    'https://evil.example/steal',
    '//evil.example/steal',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '/\\evil.example',
    '',
    null,
    undefined,
    42,
    {},
  ]) {
    assert.equal(safeRedirect(hostile, fallback), fallback, `refused: ${String(hostile)}`)
  }
})

test('the authentication screens are recognised by path alone', () => {
  assert.equal(isAuthRoute(AUTH_ROUTES.LOGIN), true)
  assert.equal(isAuthRoute(AUTH_ROUTES.CHANGE_PASSWORD), true)
  assert.equal(isAuthRoute('/admin/dashboard'), false)
  assert.equal(isAuthRoute('/'), false)
})

// --------------------------------------------------------------------- the guards

test('a loading session renders neither the screen nor a redirect', () => {
  for (const mode of [GUARD_MODE.PROTECTED, GUARD_MODE.PASSWORD_CHANGE, GUARD_MODE.ANONYMOUS_ONLY]) {
    assert.deepEqual(decide({ mode, status: LOADING }), { action: 'wait' })
  }
})

test('a signed-out visitor is sent to the sign-in screen and brought back afterwards', () => {
  const decision = decide({ status: OUT, from: '/employees?page=2' })

  assert.equal(decision.action, 'navigate')
  assert.equal(decision.to, AUTH_ROUTES.LOGIN)
  assert.deepEqual(decision.state, { from: '/employees?page=2' })
})

test('the sign-in screen does not remember itself as the destination', () => {
  const decision = decide({ status: OUT, from: AUTH_ROUTES.LOGIN })
  assert.deepEqual(decision, { action: 'navigate', to: AUTH_ROUTES.LOGIN, state: undefined })
})

test('a pending password change outranks the requested screen', () => {
  const decision = decide({ mustChangePassword: true })

  assert.deepEqual(decision, { action: 'navigate', to: AUTH_ROUTES.CHANGE_PASSWORD })
})

test('a completed password change allows the requested screen', () => {
  assert.deepEqual(decide({}), { action: 'render' })
})

test('the change screen is left as soon as the change is done', () => {
  assert.deepEqual(decide({ mode: GUARD_MODE.PASSWORD_CHANGE, mustChangePassword: true }), {
    action: 'render',
  })
  // The requested screen was `/change-password`, which is never a destination after the change, so
  // the account lands on the dashboard its own role owns.
  assert.deepEqual(
    decide({
      mode: GUARD_MODE.PASSWORD_CHANGE,
      mustChangePassword: false,
      from: AUTH_ROUTES.CHANGE_PASSWORD,
    }),
    { action: 'navigate', to: DASHBOARD_ROUTES.SYSTEM_ADMIN },
  )
})

test('the change screen requires a session', () => {
  const decision = decide({ mode: GUARD_MODE.PASSWORD_CHANGE, status: OUT, from: '/change-password' })

  assert.deepEqual(decision, { action: 'navigate', to: AUTH_ROUTES.LOGIN, state: undefined })
})

test('a signed-in user does not see the sign-in screen', () => {
  assert.deepEqual(
    decide({ mode: GUARD_MODE.ANONYMOUS_ONLY, from: null }),
    { action: 'navigate', to: DASHBOARD_ROUTES.SYSTEM_ADMIN },
  )

  assert.deepEqual(decide({ mode: GUARD_MODE.ANONYMOUS_ONLY, from: '/employees' }), {
    action: 'navigate',
    to: '/employees',
  })

  assert.deepEqual(
    decide({ mode: GUARD_MODE.ANONYMOUS_ONLY, from: '/employees', mustChangePassword: true }),
    { action: 'navigate', to: AUTH_ROUTES.CHANGE_PASSWORD },
  )
})

test('a signed-out visitor sees the sign-in screen', () => {
  assert.deepEqual(decide({ mode: GUARD_MODE.ANONYMOUS_ONLY, status: OUT }), { action: 'render' })
})

test('signing in from the change screen lands on the dashboard, not back on the change screen', () => {
  // A user who signs in while the URL is /change-password has already changed the password, so the
  // destination must not be that screen: the guard would bounce them out of it again.
  assert.deepEqual(
    decide({
      mode: GUARD_MODE.ANONYMOUS_ONLY,
      from: AUTH_ROUTES.CHANGE_PASSWORD,
      dashboard: EMPLOYEE_DASHBOARD,
    }),
    { action: 'navigate', to: DASHBOARD_ROUTES.EMPLOYEE_SELF_SERVICE },
  )
})

test('the sign-in screen never redirects off-site after signing in', () => {
  assert.deepEqual(
    decide({
      mode: GUARD_MODE.ANONYMOUS_ONLY,
      from: '//evil.example',
      dashboard: EMPLOYEE_DASHBOARD,
    }),
    { action: 'navigate', to: DASHBOARD_ROUTES.EMPLOYEE_SELF_SERVICE },
  )
})

test('a requested dashboard that is not your own is replaced by your own', () => {
  // Somebody signs in with `/admin/dashboard` still in the URL while holding the HR manager role.
  // The requested path is a dashboard, so it is not honoured as a destination: the account is sent
  // to the dashboard its role owns, and the administrator's route never renders on the way.
  const decision = decide({
    mode: GUARD_MODE.ANONYMOUS_ONLY,
    from: DASHBOARD_ROUTES.SYSTEM_ADMIN,
    dashboard: dashboardFor('HR_MANAGER'),
  })

  assert.deepEqual(decision, { action: 'navigate', to: DASHBOARD_ROUTES.HR_MANAGER })
})

test('an ordinary screen is still the destination after signing in', () => {
  assert.deepEqual(
    decide({ mode: GUARD_MODE.ANONYMOUS_ONLY, from: '/employees?page=2' }),
    { action: 'navigate', to: '/employees?page=2' },
  )
})

test('nothing is rendered or redirected while the dashboard is still being resolved', () => {
  // The employee-record check is a second request. Until it answers, an account with no role has no
  // known home, so the guard waits instead of sending it to the neutral page and taking it back.
  assert.deepEqual(
    decide({ dashboard: { status: 'pending', path: null } }),
    { action: 'wait' },
  )
  assert.deepEqual(
    decide({ mode: GUARD_MODE.ANONYMOUS_ONLY, dashboard: { status: 'pending', path: null } }),
    { action: 'wait' },
  )
})

test('an unresolved dashboard still lands somewhere, and it is the neutral page', () => {
  assert.deepEqual(
    decide({
      mode: GUARD_MODE.ANONYMOUS_ONLY,
      from: null,
      dashboard: { status: 'unresolved', path: DASHBOARD_ROUTES.NEUTRAL, audience: DASHBOARD_AUDIENCE.NONE },
    }),
    { action: 'navigate', to: DASHBOARD_ROUTES.NEUTRAL },
  )
})

// ------------------------------------------------------------- password policy

test('the password policy mirrors the server rule', () => {
  assert.equal(PASSWORD_MIN_LENGTH, 15)
  assert.equal(PASSWORD_MAX_LENGTH, 128)

  assert.deepEqual(passwordProblems('a'.repeat(PASSWORD_MIN_LENGTH)), [])
  assert.deepEqual(passwordProblems('a'.repeat(PASSWORD_MAX_LENGTH)), [])
  assert.equal(passwordProblems('a'.repeat(PASSWORD_MIN_LENGTH - 1)).length, 1)
  assert.equal(passwordProblems('a'.repeat(PASSWORD_MAX_LENGTH + 1)).length, 1)
})

test('the password policy refuses an empty or all-space password', () => {
  assert.deepEqual(passwordProblems(''), ['Enter a new password'])
  assert.equal(passwordProblems('               ').length, 1)
  assert.equal(passwordProblems(null).length, 1)
  assert.equal(passwordProblems(42).length, 1)
})
