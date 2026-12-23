import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'

/**
 * These tests run in child processes because `DATABASE_URL` is read once, when the
 * environment module is first imported. A child process gives each scenario a clean,
 * deterministic environment and proves the module is safe to import without a database.
 */

const moduleUrl = new URL('../src/utils/prisma.js', import.meta.url).href

function runInChildProcess(script, environment) {
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, NODE_ENV: 'test', ...environment },
    encoding: 'utf8',
  })

  return JSON.parse(output)
}

function scriptFor(body) {
  return `
import {
  isDatabaseConfigured,
  getPrismaClient,
  checkDatabaseConnection,
  disconnectPrisma,
} from ${JSON.stringify(moduleUrl)}

const result = { configured: isDatabaseConfigured() }
${body}
console.log(JSON.stringify(result))
`
}

test('importing the client module without DATABASE_URL does not throw', () => {
  const result = runInChildProcess(
    scriptFor(`
result.check = await checkDatabaseConnection()
await disconnectPrisma()
result.disconnectResolved = true
`),
    { DATABASE_URL: '' },
  )

  assert.equal(result.configured, false)
  assert.equal(result.check.status, 'not-configured')
  assert.equal(result.check.reachable, false)
  assert.equal(result.disconnectResolved, true)
})

test('requesting the client without DATABASE_URL fails with a clear, value-free error', () => {
  const result = runInChildProcess(
    scriptFor(`
try {
  getPrismaClient()
  result.error = null
} catch (error) {
  result.error = { name: error.name, message: error.message }
}
`),
    { DATABASE_URL: '' },
  )

  assert.equal(result.error.name, 'DatabaseConfigurationError')
  assert.match(result.error.message, /DATABASE_URL is not configured/)
  assert.ok(!result.error.message.includes('postgresql://'))
})

test('creates one client per process and does not connect while constructing it', () => {
  // Nothing listens on port 65535; constructing the client must not attempt a connection.
  const result = runInChildProcess(
    scriptFor(`
const first = getPrismaClient()
const second = getPrismaClient()
result.sameInstance = first === second
result.hasQueryRaw = typeof first.$queryRaw === 'function'
await disconnectPrisma()
result.disconnectResolved = true
`),
    { DATABASE_URL: 'postgresql://tester:secret@127.0.0.1:65535/systems_workforce' },
  )

  assert.equal(result.configured, true)
  assert.equal(result.sameInstance, true)
  assert.equal(result.hasQueryRaw, true)
  assert.equal(result.disconnectResolved, true)
})

test('disconnect is a safe no-op when no client was ever created', () => {
  const result = runInChildProcess(
    scriptFor(`
await disconnectPrisma()
await disconnectPrisma()
result.disconnectResolved = true
`),
    { DATABASE_URL: '' },
  )

  assert.equal(result.disconnectResolved, true)
})
