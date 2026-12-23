import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'

/**
 * What the release does *not* expose.
 *
 * Section 2 of the closure brief lists things the system must not claim: unreleased payslips, a
 * direct cancellation of approved leave, and an ESS write that is not behind the own-employee
 * guard. Reading the route table is the cheapest way to hold those claims still: a service test
 * cannot notice a new route, and a route added without its guard is exactly the defect this file
 * is meant to catch.
 *
 * The app is built with empty services because the route table is assembled from the router
 * factories; no handler runs here.
 */

const ESS_PREFIX = '/api/v1/ess'

/** Every mounted route, as `METHOD /full/path`, with the handler names that run for it. */
function routeTable(app) {
  const routes = []

  const walk = (stack, prefix) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const [method, mounted] of Object.entries(layer.route.methods ?? {})) {
          if (mounted !== true) continue
          routes.push({
            method: method.toUpperCase(),
            path: `${prefix}${layer.route.path}`,
            handlers: (layer.route.stack ?? []).map((handler) => handler.name),
          })
        }
        continue
      }

      // Express 5 keeps the mount path on `rawPath`; sub-routers have no `route`.
      if (layer.name === 'router' && Array.isArray(layer.handle?.stack)) {
        const mount = typeof layer.rawPath === 'string' ? layer.rawPath : ''
        walk(layer.handle.stack, `${prefix}${mount.replace(/\/$/, '')}`)
      }
    }
  }

  walk(app.router.stack, '')

  return routes
}

const routes = routeTable(createApp({ services: {} }))

test('no payslip or payroll-run surface is mounted', () => {
  const payrollRoutes = routes
    .filter((route) => /payroll|payslip/i.test(route.path))
    .map((route) => `${route.method} ${route.path}`)

  // The one payroll-named route is the leave quantity report (days per employee). The boundary
  // decision is in `docs/backend/LEAVE_MANAGEMENT.md`: valuation, rates and payslips belong to a
  // Payroll slice that has not been built, so a second route matching this name means something
  // was published before it was decided.
  assert.deepEqual(payrollRoutes, ['GET /api/v1/leave/reports/payroll-inputs'])
})

test('every ESS write is behind the own-employee guard', () => {
  const writes = routes.filter((route) => route.method !== 'GET' && route.path.startsWith(ESS_PREFIX))

  assert.ok(writes.length > 0, 'the ESS surface must have writes for this test to mean anything')

  for (const route of writes) {
    assert.equal(
      route.handlers[0],
      'ownEmployeeGuard',
      `${route.method} ${route.path} is an ESS write without the self-service guard`,
    )
  }
})

test('the ESS surface can request a cancellation but cannot cancel an approved leave itself', () => {
  const cancellationRoutes = routes
    .filter((route) => route.path.startsWith(ESS_PREFIX))
    .filter((route) => /cancel/i.test(route.path))
    .map((route) => `${route.method} ${route.path}`)
    .sort()

  // Filing a request and withdrawing one that is still pending. Nothing here changes an approved
  // application: that transition is HR's decision and runs through `leaveService.cancelWithin`.
  assert.deepEqual(cancellationRoutes, [
    `GET ${ESS_PREFIX}/leave/cancellations/`,
    `GET ${ESS_PREFIX}/leave/cancellations/:id`,
    `GET ${ESS_PREFIX}/leave/cancellations/eligible`,
    `POST ${ESS_PREFIX}/leave/cancellations/`,
    `POST ${ESS_PREFIX}/leave/cancellations/:id/withdraw`,
  ])
})

test('the payroll input report is readable and nothing else', () => {
  const payrollInputs = routes.filter((route) => route.path === '/api/v1/leave/reports/payroll-inputs')

  assert.deepEqual(payrollInputs.map((route) => route.method), ['GET'])
})
