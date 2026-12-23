import assert from 'node:assert/strict'
import test from 'node:test'
import { createInvalidationRegistry, invalidates } from '../src/lib/invalidation.js'

/**
 * Which reads a write makes stale.
 *
 * The registry is the only connection between a mutation and the lists it should refresh, so its
 * matching rule is the whole contract: a bump of `employees` reloads `employees` and
 * `employees:detail:<id>`, and it must not reload `leave:requests`.
 */

test('a bump reloads the same key and everything below it', () => {
  assert.equal(invalidates('employees', 'employees'), true)
  assert.equal(invalidates('employees:detail:e-1', 'employees'), true)
  assert.equal(invalidates('leave:requests', 'employees'), false)
  assert.equal(invalidates('employees-archive', 'employees'), false, 'a prefix is not a path')
})

test('a reader subscribed to everything hears every bump, and a bump of a path is narrower', () => {
  assert.equal(invalidates('*', 'employees'), true)
  assert.equal(invalidates('employees', 'employees:detail:e-1'), false)
})

test('a subscriber is told about a bump that affects it, once', () => {
  const registry = createInvalidationRegistry()
  const heard = []

  registry.subscribe('employees', (key) => heard.push(key))
  registry.bump('employees')

  assert.deepEqual(heard, ['employees'])
  assert.equal(registry.version('employees'), 1)
})

test('a subscriber below the bumped path is told; an unrelated subscriber is not', () => {
  const registry = createInvalidationRegistry()
  const heard = []

  registry.subscribe('employees:detail:e-1', () => heard.push('detail'))
  registry.subscribe('leave:requests', () => heard.push('leave'))

  registry.bump('employees')

  assert.deepEqual(heard, ['detail'])
})

test('unsubscribing stops the notification, and unsubscribing twice is harmless', () => {
  const registry = createInvalidationRegistry()
  let count = 0

  const stop = registry.subscribe('employees', () => {
    count += 1
  })

  registry.bump('employees')
  stop()
  stop()
  registry.bump('employees')

  assert.equal(count, 1)
})

test('one bump can name several resources, which is what a transfer needs', () => {
  const registry = createInvalidationRegistry()
  const heard = []

  registry.subscribe('employees', () => heard.push('employees'))
  registry.subscribe('attendance', () => heard.push('attendance'))

  registry.bump('employees', 'attendance')

  assert.deepEqual(heard.sort(), ['attendance', 'employees'])
})

test('a listener that throws does not turn a successful write into a failed one', () => {
  const registry = createInvalidationRegistry()
  const heard = []

  registry.subscribe('employees', () => {
    throw new Error('this subscriber is broken')
  })
  registry.subscribe('employees', () => heard.push('second subscriber still runs'))

  registry.bump('employees')

  assert.deepEqual(heard, ['second subscriber still runs'])
})

test('a version survives a listener subscribing late, so a reload can see it', () => {
  const registry = createInvalidationRegistry()

  registry.bump('employees')
  assert.equal(registry.version('employees'), 1)

  let notified = 0
  registry.subscribe('employees', () => {
    notified += 1
  })
  registry.bump('employees')

  assert.equal(notified, 1)
  assert.equal(registry.version('employees'), 2)
})

test('reset forgets every version and every listener', () => {
  const registry = createInvalidationRegistry()
  let notified = 0

  registry.subscribe('employees', () => {
    notified += 1
  })
  registry.bump('employees')
  registry.reset()
  registry.bump('employees')

  assert.equal(notified, 1)
  assert.equal(registry.version('employees'), 1)
})

test('a nonsense key or listener is ignored rather than throwing', () => {
  const registry = createInvalidationRegistry()

  assert.doesNotThrow(() => registry.bump('', null, undefined))
  assert.equal(typeof registry.subscribe('', () => {}), 'function')
  assert.equal(registry.version('never-bumped'), 0)
})
