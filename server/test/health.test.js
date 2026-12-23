import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { createHealthService } from '../src/services/health.service.js'
import { isDatabaseConfigured } from '../src/utils/prisma.js'

async function withServer(app, run) {
  const server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))

  try {
    const { port } = server.address()
    await run(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

function appWithDatabaseStatus(status, { throws = false } = {}) {
  const service = createHealthService({
    checkDatabase: async () => {
      if (throws) throw new Error('driver exploded: postgresql://user:secret@db:5432/app')
      return { status, reachable: status === 'connected', message: 'ignored' }
    },
  })

  return createApp({ healthService: service })
}

test('liveness reports 200 without a database', async () => {
  await withServer(createApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/health`)
    const body = await response.json()

    assert.equal(response.status, 200)
    assert.equal(body.success, true)
    assert.equal(body.status, 'ok')
    assert.equal(typeof body.timestamp, 'string')
  })
})

test('readiness reports 503 when DATABASE_URL is missing', async (t) => {
  if (isDatabaseConfigured()) {
    t.skip('a DATABASE_URL is present in this environment')
    return
  }

  await withServer(createApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/health/ready`)
    const body = await response.json()

    assert.equal(response.status, 503)
    assert.equal(body.success, false)
    assert.equal(body.status, 'not_ready')
    assert.equal(body.checks.database.status, 'not-configured')
  })
})

test('readiness reports 503 when the database is unreachable', async () => {
  await withServer(appWithDatabaseStatus('unreachable'), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/health/ready`)
    const body = await response.json()

    assert.equal(response.status, 503)
    assert.equal(body.checks.database.status, 'unreachable')
  })
})

test('readiness reports 503 when the database check throws', async () => {
  await withServer(appWithDatabaseStatus('connected', { throws: true }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/health/ready`)
    const body = await response.json()

    assert.equal(response.status, 503)
    assert.equal(body.checks.database.status, 'unreachable')
  })
})

test('readiness reports 200 when the database is reachable', async () => {
  await withServer(appWithDatabaseStatus('connected'), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/health/ready`)
    const body = await response.json()

    assert.equal(response.status, 200)
    assert.equal(body.success, true)
    assert.equal(body.status, 'ready')
    assert.equal(body.checks.database.status, 'connected')
  })
})

test('readiness never exposes connection details or stack traces', async () => {
  await withServer(appWithDatabaseStatus('connected', { throws: true }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/health/ready`)
    const raw = await response.text()

    assert.ok(!raw.includes('postgresql://'), 'response leaked a connection string')
    assert.ok(!raw.includes('secret'), 'response leaked a credential')
    assert.ok(!raw.includes('stack'), 'response leaked a stack trace')
    assert.ok(!raw.includes('driver exploded'), 'response leaked an internal error message')
  })
})

test('liveness and readiness are independent endpoints', async () => {
  await withServer(appWithDatabaseStatus('unreachable'), async (baseUrl) => {
    const liveness = await fetch(`${baseUrl}/api/v1/health`)
    const readiness = await fetch(`${baseUrl}/api/v1/health/ready`)

    assert.equal(liveness.status, 200, 'liveness must not depend on the database')
    assert.equal(readiness.status, 503)
  })
})
