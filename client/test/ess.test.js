import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { ApiError, setAuthErrorHandlers } from '../src/api/client.js'
import { fetchContext, fetchProfile } from '../src/api/ess.js'
import { ESS_PREFIX, ESS_ROUTES, isAdminPath, isEssPath } from '../src/ess/paths.js'
import {
  ESS_FAILURE,
  ESS_STATUS,
  describeContext,
  describeFailure,
  describeProfile,
  formatDate,
} from '../src/ess/viewModel.js'

/**
 * The employee self-service screens, tested as data.
 *
 * The client installs no DOM test environment, so what is tested is everything a screen renders
 * from: the API calls, the view models that turn a response into rows, and the failure mapping.
 * The screens themselves only place those rows on the page.
 *
 * These are not security tests. The API refuses an account that owns no employee record; these
 * tests describe what the browser shows when it does.
 */

const CONTEXT = Object.freeze({
  employee: {
    employeeNumber: 'EMP-9001',
    displayName: 'Grace Hopper',
    firstName: 'Grace',
    lastName: 'Hopper',
    preferredName: null,
    employmentStatus: {
      code: 'ACTIVE',
      name: 'Active',
      statusCategory: 'ACTIVE',
      isTerminal: false,
    },
    branch: { code: 'HQ', name: 'Headquarters' },
    department: { code: 'ENG', name: 'Engineering' },
    designation: { code: 'DES-ENG', title: 'Rear Admiral' },
    employmentStartDate: '2026-02-16T00:00:00.000Z',
    terminationDate: null,
    isActive: true,
  },
  account: { accountType: 'EMPLOYEE', mustChangePassword: false },
})

const PROFILE = Object.freeze({
  identity: {
    employeeNumber: 'EMP-9001',
    displayName: 'Grace Hopper',
    name: {
      firstName: 'Grace',
      middleName: 'Brewster',
      lastName: 'Hopper',
      preferredName: null,
    },
    dateOfBirth: '1906-12-09T00:00:00.000Z',
    gender: 'FEMALE',
    maritalStatus: null,
    nationality: null,
  },
  contact: {
    workEmail: 'grace@example.com',
    workPhone: null,
    personalEmail: 'grace.personal@example.com',
    personalPhone: '+1 555 0142',
  },
  employment: {
    branch: { code: 'HQ', name: 'Headquarters' },
    department: { code: 'ENG', name: 'Engineering' },
    designation: { code: 'DES-ENG', title: 'Rear Admiral' },
    employmentType: { code: 'PERMANENT', name: 'Permanent' },
    employmentStatus: {
      code: 'ACTIVE',
      name: 'Active',
      statusCategory: 'ACTIVE',
      isTerminal: false,
    },
    employeeCategory: 'OFFICE',
    hireDate: '2026-02-16T00:00:00.000Z',
    confirmationDate: null,
    terminationDate: null,
    isActive: true,
  },
  addresses: [
    {
      addressType: 'PERMANENT',
      addressLine1: '1 Compiler Court',
      addressLine2: null,
      city: 'Arlington',
      state: 'VA',
      postalCode: '22201',
      country: 'United States',
      isPrimary: true,
    },
  ],
  emergencyContacts: [
    {
      fullName: 'Mary Campbell',
      relationship: 'Sister',
      phone: '+1 555 0177',
      alternatePhone: null,
      email: null,
      isPrimary: true,
    },
  ],
})

/**
 * Replace `fetch` for one test. The client reads `ok`, `status` and `text()`, so that is all the
 * stub needs to provide.
 */
async function withFetch(handler, run) {
  const original = globalThis.fetch
  const calls = []

  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options })
    const result = await handler(url, options)

    if (result instanceof Error) throw result

    return {
      ok: result.status >= 200 && result.status < 300,
      status: result.status,
      text: async () => (result.body === undefined ? '' : JSON.stringify(result.body)),
    }
  }

  try {
    await run(calls)
  } finally {
    globalThis.fetch = original
  }
}

// ------------------------------------------------------------------ API calls

test('GET /ess/context is called with credentials and the envelope is unwrapped', async () => {
  await withFetch(
    () => ({ status: 200, body: { success: true, data: CONTEXT } }),
    async (calls) => {
      const data = await fetchContext()

      assert.deepEqual(data, CONTEXT, 'the caller receives the payload, not the envelope')
      assert.equal(calls.length, 1)
      assert.equal(calls[0].url, '/api/v1/ess/context')
      assert.equal(calls[0].options.method, 'GET')
      assert.equal(calls[0].options.credentials, 'include', 'the session cookie travels with it')
      assert.equal(
        calls[0].options.body,
        undefined,
        'no identifier and no body: ownership is the session',
      )
    },
  )
})

test('GET /ess/profile is called without any employee identifier', async () => {
  await withFetch(
    () => ({ status: 200, body: { success: true, data: PROFILE } }),
    async (calls) => {
      const data = await fetchProfile()

      assert.deepEqual(data, PROFILE)
      assert.equal(calls[0].url, '/api/v1/ess/profile')
      assert.equal(calls[0].url.includes('?'), false, 'no query string names an employee')
    },
  )
})

// ------------------------------------------------------------------ rendering

test('the context renders the values the API returned', () => {
  const view = describeContext(CONTEXT)

  assert.equal(view.displayName, 'Grace Hopper')
  assert.equal(view.employeeNumber, 'EMP-9001')
  assert.equal(view.statusLabel, 'Active')
  assert.equal(view.terminated, false)
  assert.equal(view.isEmpty, false)

  assert.deepEqual(view.rows, [
    { label: 'Employee number', value: 'EMP-9001' },
    { label: 'Job title', value: 'Rear Admiral' },
    { label: 'Department', value: 'Engineering' },
    { label: 'Branch', value: 'Headquarters' },
    { label: 'Employment status', value: 'Active' },
    { label: 'Employment start', value: '16 Feb 2026' },
  ])
})

test('the context invents nothing: absent fields produce no rows', () => {
  const view = describeContext({
    employee: {
      employeeNumber: 'EMP-2',
      displayName: 'Only A Number',
      employmentStatus: null,
      branch: null,
      department: null,
      designation: null,
      employmentStartDate: null,
      terminationDate: null,
    },
    account: { accountType: 'EMPLOYEE', mustChangePassword: false },
  })

  assert.deepEqual(view.rows, [{ label: 'Employee number', value: 'EMP-2' }])
  assert.equal(view.statusLabel, null)
  assert.equal(view.terminated, false)
})

test('an empty context is reported as empty, not as a placeholder employee', () => {
  const view = describeContext({ employee: { employeeNumber: null, displayName: null } })

  assert.equal(view.displayName, null)
  assert.equal(view.isEmpty, true)
  assert.deepEqual(view.rows, [])

  const nothing = describeContext(null)
  assert.equal(nothing.displayName, null)
  assert.equal(nothing.isEmpty, true)
})

test('a terminated employee is flagged so the screen can say the record is read-only', () => {
  const view = describeContext({
    employee: {
      ...CONTEXT.employee,
      employmentStatus: {
        code: 'TERMINATED',
        name: 'Terminated',
        statusCategory: 'TERMINAL',
        isTerminal: true,
      },
      terminationDate: '2026-11-30T00:00:00.000Z',
    },
  })

  assert.equal(view.terminated, true)
  assert.deepEqual(view.rows.at(-1), { label: 'Termination date', value: '30 Nov 2026' })
})

test('the profile renders every section from the response', () => {
  const view = describeProfile(PROFILE)

  assert.equal(view.displayName, 'Grace Hopper')
  assert.deepEqual(view.name, [
    { label: 'First name', value: 'Grace' },
    { label: 'Middle name', value: 'Brewster' },
    { label: 'Last name', value: 'Hopper' },
  ])

  assert.deepEqual(view.identity, [
    { label: 'Employee number', value: 'EMP-9001' },
    { label: 'Date of birth', value: '9 Dec 1906' },
    { label: 'Gender', value: 'FEMALE' },
  ])

  assert.deepEqual(view.contact, [
    { label: 'Work email', value: 'grace@example.com' },
    { label: 'Personal email', value: 'grace.personal@example.com' },
    { label: 'Personal phone', value: '+1 555 0142' },
  ])

  assert.deepEqual(
    view.employment.map((row) => row.label),
    [
      'Job title',
      'Department',
      'Branch',
      'Employment type',
      'Employment status',
      'Employee category',
      'Employment start',
    ],
  )

  assert.deepEqual(view.addresses, [
    {
      heading: 'Permanent address',
      isPrimary: true,
      lines: ['1 Compiler Court', 'Arlington, VA, 22201', 'United States'],
    },
  ])

  assert.deepEqual(view.emergencyContacts, [
    {
      heading: 'Mary Campbell',
      relationship: 'Sister',
      isPrimary: true,
      lines: ['+1 555 0177'],
    },
  ])
})

test('a profile with no addresses or contacts reports empty lists', () => {
  const view = describeProfile({
    ...PROFILE,
    addresses: [],
    emergencyContacts: [],
    contact: { workEmail: null, workPhone: null, personalEmail: null, personalPhone: null },
  })

  assert.deepEqual(view.addresses, [])
  assert.deepEqual(view.emergencyContacts, [])
  assert.deepEqual(view.contact, [], 'no contact row is invented for a null field')
})

test('no employee data is hardcoded: a different response renders different values', () => {
  const first = describeContext(CONTEXT)
  const second = describeContext({
    employee: { ...CONTEXT.employee, displayName: 'Katherine Johnson', employeeNumber: 'EMP-9002' },
  })

  assert.notEqual(first.displayName, second.displayName)
  assert.notEqual(first.employeeNumber, second.employeeNumber)

  const firstProfile = describeProfile(PROFILE)
  const secondProfile = describeProfile({
    ...PROFILE,
    identity: { ...PROFILE.identity, displayName: 'Katherine Johnson', employeeNumber: 'EMP-9002' },
  })

  assert.notEqual(firstProfile.displayName, secondProfile.displayName)

  const empty = describeProfile(null)
  assert.equal(empty.displayName, null)
  assert.deepEqual(empty.addresses, [])
  assert.deepEqual(empty.employment, [])
})

test('dates are formatted from the value, and an unusable value produces no row', () => {
  assert.equal(formatDate('2026-02-16T00:00:00.000Z'), '16 Feb 2026')
  assert.equal(formatDate('2026-12-31T00:00:00.000Z'), '31 Dec 2026')
  assert.equal(formatDate(null), null)
  assert.equal(formatDate('not a date'), null)
  assert.equal(formatDate(''), null)
})

// ------------------------------------------------------------------ failures

test('a 401 is reported as an ended session that needs a sign-in', () => {
  const failure = describeFailure(new ApiError('Your session has ended.', { status: 401 }))

  assert.equal(failure.kind, ESS_FAILURE.SESSION_EXPIRED)
  assert.equal(failure.signInRequired, true)
  assert.equal(failure.retryable, false)
})

test('a 403 means this account owns no employee record, and retrying will not help', () => {
  const failure = describeFailure(new ApiError('Forbidden', { status: 403 }))

  assert.equal(failure.kind, ESS_FAILURE.NOT_LINKED)
  assert.equal(failure.retryable, false)
  assert.equal(failure.signInRequired, false)
  assert.match(failure.message, /not linked to an employee record/)
})

test('a 404, an unreachable service and an unexpected status are retryable', () => {
  const notFound = describeFailure(new ApiError('Employee record not found', { status: 404 }))
  assert.equal(notFound.kind, ESS_FAILURE.NOT_FOUND)
  assert.equal(notFound.retryable, true)

  const unavailable = describeFailure(new ApiError('Service unavailable', { status: 0 }))
  assert.equal(unavailable.kind, ESS_FAILURE.UNAVAILABLE)
  assert.equal(unavailable.retryable, true)

  const unavailable503 = describeFailure(new ApiError('Service unavailable', { status: 503 }))
  assert.equal(unavailable503.kind, ESS_FAILURE.UNAVAILABLE)

  const unexpected = describeFailure(new ApiError('The request failed.', { status: 500 }))
  assert.equal(unexpected.kind, ESS_FAILURE.UNKNOWN)
  assert.equal(unexpected.message, 'The request failed.')
})

test('an ESS read that fails with 401 tells the auth layer the session ended', async () => {
  const events = []
  setAuthErrorHandlers({ unauthenticated: () => events.push('unauthenticated') })

  try {
    await withFetch(
      () => ({ status: 401, body: { success: false, message: 'Authentication required' } }),
      async () => {
        await assert.rejects(fetchContext(), (error) => {
          assert.equal(error.status, 401)
          assert.equal(error.isUnauthenticated, true)
          return true
        })
      },
    )
  } finally {
    setAuthErrorHandlers()
  }

  assert.deepEqual(events, ['unauthenticated'], 'the provider marks the client anonymous')
})

test('a 403 on the profile tells the auth layer to re-check the session', async () => {
  const events = []
  setAuthErrorHandlers({ forbidden: () => events.push('forbidden') })

  try {
    await withFetch(
      () => ({ status: 403, body: { success: false, message: 'Forbidden' } }),
      async () => {
        await assert.rejects(fetchProfile(), (error) => {
          assert.equal(error.status, 403)
          assert.equal(describeFailure(error).kind, ESS_FAILURE.NOT_LINKED)
          return true
        })
      },
    )
  } finally {
    setAuthErrorHandlers()
  }

  assert.deepEqual(events, ['forbidden'])
})

test('a request that never reaches the API is reported as unavailable', async () => {
  await withFetch(
    () => new TypeError('fetch failed'),
    async () => {
      await assert.rejects(fetchProfile(), (error) => {
        assert.equal(error.status, 0)
        assert.equal(describeFailure(error).kind, ESS_FAILURE.UNAVAILABLE)
        return true
      })
    },
  )
})

// ------------------------------------------------------------------ routes

test('employee self-service routes are separate from the administration routes', () => {
  for (const path of Object.values(ESS_ROUTES)) {
    assert.equal(isEssPath(path), true, `${path} is a self-service path`)
    assert.equal(isAdminPath(path), false, `${path} is not an administration path`)
    assert.equal(path.startsWith(ESS_PREFIX), true)
  }

  assert.equal(isAdminPath('/admin/dashboard'), true)
  assert.equal(isEssPath('/admin/dashboard'), false)
  assert.equal(isEssPath('/employee'), true)
  assert.equal(isEssPath('/employees'), false, 'the directory is not the self-service area')
  assert.equal(isEssPath(null), false)
})

test('the self-service screens link only inside employee self-service', async () => {
  for (const file of [
    '../src/modules/dashboard/EmployeeDashboard.jsx',
    '../src/modules/ess/EmployeeProfilePage.jsx',
  ]) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8')

    assert.equal(source.includes('/admin'), false, `${file} links nowhere near administration`)
    assert.equal(source.includes('/employees'), false, `${file} never opens the employee directory`)
    assert.match(source, /ESS_ROUTES\./, `${file} builds its links from the shared route table`)
    assert.equal(
      /@example\.com/.test(source),
      false,
      `${file} contains no hardcoded employee data`,
    )
  }
})

test('the status constants used by the screens are the ones the view model defines', () => {
  assert.deepEqual(Object.values(ESS_STATUS).sort(), ['error', 'loading', 'ready'])
})
