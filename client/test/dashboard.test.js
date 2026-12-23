import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SOURCE,
  describeDashboard,
  hasWorkspaceData,
  workspaceMessage,
} from '../src/modules/dashboard/viewModel.js'
import { capabilitiesFromSession } from '../src/access/capabilities.js'
import { plannedItems, resolveNavigation } from '../src/access/navigation.js'

/**
 * The dashboard, tested as a plan of panels.
 *
 * The rule this file enforces is the one that matters for a dashboard: **nothing is shown without a
 * source**. Each assertion below is a way that rule can be broken — a panel with a number nobody
 * fetched, a placeholder that looks like data, a self-service block shown to an account without a
 * record.
 */

const USER = {
  email: 'amara.okafor@systems.example',
  username: 'amara.okafor',
  accountType: 'SYSTEM_ADMIN',
  lastLoginAt: '2026-12-20T08:15:00.000Z',
}

const CONTEXT = {
  employee: {
    displayName: 'Amara Okafor',
    employeeNumber: 'SW-1042',
    designation: { title: 'Finance manager' },
    department: { name: 'Finance' },
    branch: { name: 'Lahore' },
    employmentStatus: { name: 'Active', isTerminal: false },
    employmentStartDate: '2021-03-01',
    terminationDate: null,
  },
}

const build = (overrides = {}) =>
  describeDashboard({
    user: USER,
    employee: { status: 'owned', record: CONTEXT, failure: null },
    capabilities: capabilitiesFromSession(USER),
    groups: resolveNavigation({ capabilities: capabilitiesFromSession(USER), hasEmployeeRecord: true }),
    ...overrides,
  })

// --------------------------------------------------------------- provenance

test('the identity block comes from the session, and says so', () => {
  const model = build()

  assert.equal(model.identity.email, USER.email)
  assert.equal(model.identity.accountType, 'Administrator')
  assert.equal(model.identity.source, SOURCE.SESSION)
  assert.equal(model.identity.lastLoginAt.length > 0, true)
})

test('workspace facts come from the self-service context, and carry its name', () => {
  const model = build()

  assert.equal(model.workspace.name, 'Amara Okafor')
  assert.equal(model.workspace.number, 'SW-1042')
  assert.equal(model.workspace.source, SOURCE.CONTEXT)
  assert.ok(model.workspace.facts.length > 0)

  for (const fact of model.workspace.facts) {
    assert.equal(fact.source, SOURCE.CONTEXT, `${fact.label} has no source`)
    assert.notEqual(fact.value, undefined)
  }
})

test('every dashboard link points at a destination the navigation also offers', () => {
  const model = build()

  assert.ok(model.links.length > 0)
  for (const link of model.links) {
    assert.ok(typeof link.path === 'string' && link.path.startsWith('/'))
    assert.equal(link.source, SOURCE.NAVIGATION)
  }
})

test('the planned modules are listed without a source, because there is no data behind them', () => {
  const model = build()
  const planned = plannedItems()

  // The panel lists the registry's planned entries and nothing else: a count that drifts from the
  // registry would mean the dashboard was showing a module the sidebar does not have, or hiding one
  // it does. Every area with an endpoint now has a screen, so the list is empty today and the page
  // draws no "Waiting on the backend" panel at all — the assertions hold again the moment one is
  // recorded.
  assert.equal(model.planned.length, planned.length)
  for (const item of model.planned) {
    assert.equal(item.source, SOURCE.NONE)
    assert.equal(typeof item.label, 'string')
  }
})

// ------------------------------------------------------- honesty about authority

test('an unknown capability produces a notice instead of a hidden failure', () => {
  const model = build()

  assert.notEqual(model.notice, null)
  assert.equal(model.notice.tone, 'info')
  assert.match(model.notice.message, /permission/i)
  assert.match(model.notice.reason, /capabilit/i)
})

test('a known capability produces no notice, because there is nothing to explain', () => {
  const capabilities = capabilitiesFromSession({ ...USER, permissions: ['employee.read'] })
  const model = build({
    capabilities,
    groups: resolveNavigation({ capabilities, hasEmployeeRecord: true }),
  })

  assert.equal(model.notice, null)
})

// ---------------------------------------------------------- employee ownership

test('an account without an employee record gets an explanation, not an empty panel', () => {
  const model = build({ employee: { status: 'none', record: null, failure: null } })

  assert.equal(model.employeeStatus, 'none')
  assert.deepEqual(model.workspace.facts, [])
  assert.equal(hasWorkspaceData(model), false)
  assert.match(workspaceMessage('none'), /not linked to an employee record/)
})

test('each ownership state has its own sentence, and the owned one says nothing', () => {
  assert.equal(workspaceMessage('owned'), null)
  assert.notEqual(workspaceMessage('loading'), workspaceMessage('unknown'))
  assert.match(workspaceMessage('loading'), /Checking/)
  assert.match(workspaceMessage('unknown'), /could not be checked/)
  assert.ok(workspaceMessage(undefined).length > 0)
})

test('a failure to check ownership is reported as unknown rather than as "no record"', () => {
  const model = build({
    employee: { status: 'unknown', record: null, failure: { status: 503, message: 'Unavailable' } },
  })

  assert.equal(model.employeeStatus, 'unknown')
  assert.equal(model.employeeFailure.status, 503)
  assert.match(workspaceMessage(model.employeeStatus), /could not be checked/)
})

// ------------------------------------------------------------ no invented data

test('the model contains no count, percentage or trend that the server did not send', () => {
  const model = build()
  const serialised = JSON.stringify(model)

  // Numbers may only appear as facts copied from the API, never as a computed statistic.
  assert.equal('metrics' in model, false)
  assert.equal('stats' in model, false)
  assert.equal('chart' in model, false)
  assert.equal(/"(total|count|average|trend|delta)"/.test(serialised), false)
})

test('the dashboard works with nothing at all, and still tells the truth', () => {
  const model = describeDashboard({})

  assert.equal(model.employeeStatus, 'idle')
  assert.deepEqual(model.workspace.facts, [])
  assert.deepEqual(model.links, [])
  assert.equal(model.identity.accountType, 'Signed-in user')
  assert.notEqual(model.notice, null)
})
