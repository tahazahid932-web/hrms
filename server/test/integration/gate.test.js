import assert from 'node:assert/strict'
import { test } from 'node:test'
import { integrationTarget } from './support.js'

/**
 * The gate that stands between a test suite and a database that matters.
 *
 * These cases need no server: they assert the refusal rules, which are the part that must never
 * regress. A gate that silently allows the wrong target is worse than no gate, because it invites
 * trust.
 */

test('without TEST_DATABASE_URL the suite is skipped, not failed', () => {
  assert.deepEqual(integrationTarget({}), { enabled: false, reason: 'TEST_DATABASE_URL is not set' })
  assert.equal(integrationTarget({ TEST_DATABASE_URL: '   ' }).enabled, false)
})

test('a database whose name does not end with _test is refused', () => {
  assert.throws(
    () => integrationTarget({ TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/systems_workforce' }),
    /must end with "_test"/,
  )
})

test('a remote host is refused unless explicitly allowed', () => {
  assert.throws(
    () => integrationTarget({ TEST_DATABASE_URL: 'postgresql://u:p@db.internal:5432/sw_test' }),
    /Refusing to run against remote host "db\.internal"/,
  )

  assert.equal(
    integrationTarget({
      TEST_DATABASE_URL: 'postgresql://u:p@db.internal:5432/sw_test',
      TEST_DATABASE_ALLOW_REMOTE: '1',
    }).enabled,
    true,
  )
})

test('production is refused even with a disposable-looking name', () => {
  assert.throws(
    () =>
      integrationTarget({
        TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/sw_test',
        NODE_ENV: 'production',
      }),
    /NODE_ENV=production/,
  )
})

test('a malformed URL is refused rather than ignored', () => {
  assert.throws(() => integrationTarget({ TEST_DATABASE_URL: 'sw-test' }), /not a valid URL/)
})

test('the refusal message never contains the password', () => {
  try {
    integrationTarget({ TEST_DATABASE_URL: 'postgresql://user:sup3rsecret@localhost:5432/production_db' })
    assert.fail('expected a refusal')
  } catch (error) {
    assert.equal(error.message.includes('sup3rsecret'), false)
  }
})
