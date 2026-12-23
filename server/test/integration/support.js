import assert from 'node:assert/strict'
import { test } from 'node:test'

/**
 * Gate for PostgreSQL integration tests.
 *
 * Everything here exists to make one mistake impossible: running a destructive test suite against a
 * database that matters. The suite only runs when `TEST_DATABASE_URL` is set, and it refuses to run
 * when the target does not look disposable.
 *
 * Nothing in this module prints a connection string. A failure names the database and the host,
 * never the credentials.
 */

const MISSING = 'TEST_DATABASE_URL is not set'

export function integrationTarget(source = process.env) {
  const raw = (source.TEST_DATABASE_URL ?? '').trim()
  if (raw === '') return { enabled: false, reason: MISSING }

  if (source.NODE_ENV === 'production') {
    throw new Error('Refusing to run integration tests with NODE_ENV=production')
  }

  let url
  try {
    url = new URL(raw)
  } catch {
    throw new Error('TEST_DATABASE_URL is not a valid URL')
  }

  const database = decodeURIComponent(url.pathname.replace(/^\//, ''))
  if (!/_test$/.test(database)) {
    throw new Error(
      `Refusing to run against database "${database}": its name must end with "_test" so a disposable database is unmistakable`,
    )
  }

  const host = url.hostname
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host) && source.TEST_DATABASE_ALLOW_REMOTE !== '1') {
    throw new Error(
      `Refusing to run against remote host "${host}": set TEST_DATABASE_ALLOW_REMOTE=1 only for a disposable server`,
    )
  }

  return { enabled: true, connectionString: raw, database, host }
}

const target = integrationTarget()

export const integrationEnabled = target.enabled

/** Skips — reported as "skipped", never as "passed" — when no disposable database is configured. */
export function integrationTest(name, fn) {
  return test(name, { skip: target.enabled ? false : target.reason }, fn)
}

export function connectionString() {
  if (!target.enabled) throw new Error(MISSING)
  return target.connectionString
}

export function describeTarget() {
  if (!target.enabled) return target.reason
  return `${target.database} on ${target.host}`
}
