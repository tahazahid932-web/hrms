import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AUTH_ROUTES,
  AUTH_STATUS,
  GUARD_MODE,
  accountTypeLabel,
  isAuthRoute,
  landingPathFor,
  resolveGuard,
  safeRedirect,
} from '../src/auth/session.js'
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

function decide(overrides) {
  return resolveGuard({
    mode: GUARD_MODE.PROTECTED,
    status: IN,
    mustChangePassword: false,
    from: '/admin/dashboard',
    accountType: 'SYSTEM_ADMIN',
    ...overrides,
  })
}

// ------------------------------------------------------------------ landing paths

test('each account type lands on its own dashboard', () => {
  assert.equal(landingPathFor('SYSTEM_ADMIN'), '/admin/dashboard')
  assert.equal(landingPathFor('EMPLOYEE'), '/employee/dashboard')
  assert.equal(landingPathFor('SERVICE_ACCOUNT'), AUTH_ROUTES.HOME)
  assert.equal(landingPathFor(undefined), AUTH_ROUTES.HOME)
  assert.equal(landingPathFor('SOMETHING_ELSE'), AUTH_ROUTES.HOME)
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
  assert.deepEqual(decide({ mode: GUARD_MODE.PASSWORD_CHANGE, mustChangePassword: false }), {
    action: 'navigate',
    to: '/admin/dashboard',
  })
})

test('the change screen requires a session', () => {
  const decision = decide({ mode: GUARD_MODE.PASSWORD_CHANGE, status: OUT, from: '/change-password' })

  assert.deepEqual(decision, { action: 'navigate', to: AUTH_ROUTES.LOGIN, state: undefined })
})

test('a signed-in user does not see the sign-in screen', () => {
  assert.deepEqual(
    decide({ mode: GUARD_MODE.ANONYMOUS_ONLY, from: null }),
    { action: 'navigate', to: '/admin/dashboard' },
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
      accountType: 'EMPLOYEE',
    }),
    { action: 'navigate', to: '/employee/dashboard' },
  )
})

test('the sign-in screen never redirects off-site after signing in', () => {
  assert.deepEqual(
    decide({
      mode: GUARD_MODE.ANONYMOUS_ONLY,
      from: '//evil.example',
      accountType: 'EMPLOYEE',
    }),
    { action: 'navigate', to: '/employee/dashboard' },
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
