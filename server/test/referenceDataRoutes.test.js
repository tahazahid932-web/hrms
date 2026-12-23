import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { createBranchService } from '../src/services/branch.service.js'
import { createLocationService } from '../src/services/location.service.js'
import { createOrganisationService } from '../src/services/organisation.service.js'
import { NotFoundError } from '../src/utils/AppError.js'
import { isDatabaseConfigured } from '../src/utils/prisma.js'
import { createFakeDb } from './support/fakeDb.js'
import { TEST_SESSION_COOKIE, appWithServices, withServer } from './support/http.js'

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const LOCATION_ID = '11111111-1111-4111-8111-111111111101'
const MISSING_ID = '99999999-9999-4999-8999-999999999999'

/**
 * Every reference-data route now requires a session. These tests are about the reference-data
 * behaviour, so they send the stub session cookie the permissive auth stub accepts.
 */
function api(url, options = {}) {
  return fetch(url, {
    ...options,
    headers: { cookie: TEST_SESSION_COOKIE, ...(options.headers ?? {}) },
  })
}

function branchDb() {
  return createFakeDb({
    seed: {
      organization: [{ id: ORG_ID, legalName: 'Systems Limited', displayName: 'Systems' }],
      branch: [
        {
          id: BRANCH_ID,
          organizationId: ORG_ID,
          code: 'HQ',
          name: 'Head Office',
          branchType: 'HEAD_OFFICE',
          addressLocationId: null,
          timezone: null,
          costCenterCode: null,
          isActive: true,
        },
      ],
      location: [
        { id: LOCATION_ID, code: 'SITE', name: 'Site', locationType: 'SITE', parentLocationId: null },
      ],
    },
  })
}

function branchApp() {
  const db = branchDb()
  return appWithServices({ branch: createBranchService({ getDb: () => db }) })
}

test('GET /api/v1/branches returns data with pagination', async () => {
  await withServer(branchApp(), async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/branches`)
    const body = await response.json()

    assert.equal(response.status, 200)
    assert.equal(body.success, true)
    assert.equal(body.data.length, 1)
    assert.deepEqual(body.pagination, { page: 1, pageSize: 20, total: 1, totalPages: 1 })
  })
})

test('GET /api/v1/branches/:id returns one branch', async () => {
  await withServer(branchApp(), async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/branches/${BRANCH_ID}`)
    const body = await response.json()

    assert.equal(response.status, 200)
    assert.equal(body.data.code, 'HQ')
  })
})

test('GET /api/v1/branches/:id returns 404 for an unknown branch', async () => {
  await withServer(branchApp(), async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/branches/${MISSING_ID}`)
    const body = await response.json()

    assert.equal(response.status, 404)
    assert.deepEqual(body, { success: false, message: 'Branch not found' })
  })
})

test('POST /api/v1/branches returns 201 with the created branch', async () => {
  await withServer(branchApp(), async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/branches`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        organizationId: ORG_ID,
        code: 'NORTH',
        name: 'North Office',
        branchType: 'REGIONAL_OFFICE',
      }),
    })
    const body = await response.json()

    assert.equal(response.status, 201)
    assert.equal(body.success, true)
    assert.equal(body.data.code, 'NORTH')
  })
})

test('POST /api/v1/branches returns 400 with field details', async () => {
  await withServer(branchApp(), async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/branches`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'X' }),
    })
    const body = await response.json()

    assert.equal(response.status, 400)
    assert.equal(body.success, false)
    assert.equal(body.message, 'Validation failed')
    assert.deepEqual(
      body.details.map((entry) => entry.field).sort(),
      ['branchType', 'name', 'organizationId'],
    )
  })
})

test('POST /api/v1/branches returns 409 for a duplicate code', async () => {
  await withServer(branchApp(), async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/branches`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        organizationId: ORG_ID,
        code: 'HQ',
        name: 'Duplicate',
        branchType: 'HEAD_OFFICE',
      }),
    })

    assert.equal(response.status, 409)
  })
})

test('GET /api/v1/locations/:id/children is paginated', async () => {
  const db = branchDb()
  const app = appWithServices({
    branch: createBranchService({ getDb: () => db }),
    location: createLocationService({ getDb: () => db }),
  })

  await withServer(app, async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/locations/${LOCATION_ID}/children`)
    const body = await response.json()

    assert.equal(response.status, 200)
    assert.deepEqual(body.data, [])
    assert.equal(body.pagination.total, 0)
  })
})

test('GET /api/v1/organisation never returns the encrypted tax identifier', async () => {
  const db = createFakeDb({
    seed: {
      organization: [
        {
          id: ORG_ID,
          legalName: 'Systems Limited',
          displayName: 'Systems',
          registrationNumber: 'REG-001',
          taxIdentifier: Buffer.from('ciphertext'),
          defaultCurrency: 'PKR',
          timezone: 'Asia/Karachi',
          fiscalYearStartMonth: 7,
          logoAttachmentId: null,
          isActive: true,
        },
      ],
    },
  })

  const app = appWithServices({ organisation: createOrganisationService({ getDb: () => db }) })

  await withServer(app, async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/organisation`)
    const body = await response.json()

    assert.equal(response.status, 200)
    assert.equal(body.data.hasTaxIdentifier, true)
    assert.equal(Object.hasOwn(body.data, 'taxIdentifier'), false)
    assert.equal(JSON.stringify(body).includes('ciphertext'), false)
  })
})

test('GET /api/v1/organisation returns 404 when none is configured', async () => {
  const app = appWithServices({
    organisation: createOrganisationService({ getDb: () => createFakeDb() }),
  })

  await withServer(app, async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/organisation`)
    const body = await response.json()

    assert.equal(response.status, 404)
    assert.equal(body.success, false)
  })
})

test('an unexpected service failure returns 500 without leaking internals', async () => {
  const app = appWithServices({
    branch: {
      list: async () => {
        throw new Error('driver exploded: postgresql://user:secret@db:5432/app')
      },
    },
  })

  await withServer(app, async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/branches`)
    const body = await response.json()

    assert.equal(response.status, 500)
    assert.deepEqual(body, { success: false, message: 'Internal server error' })
    assert.equal(JSON.stringify(body).includes('postgresql://'), false)
  })
})

test('a malformed JSON body returns 400', async () => {
  await withServer(branchApp(), async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/branches`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"code": ',
    })
    const body = await response.json()

    assert.equal(response.status, 400)
    assert.equal(body.success, false)
    assert.match(body.message, /Malformed JSON/)
  })
})

test('an unknown route returns 404', async () => {
  await withServer(branchApp(), async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/unknown-resource`)
    assert.equal(response.status, 404)
  })
})

test('a missing service dependency still produces a 404 rather than a crash', async () => {
  const app = appWithServices({
    branch: {
      getById: async () => {
        throw new NotFoundError('Branch not found')
      },
    },
  })

  await withServer(app, async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/branches/${BRANCH_ID}`)
    assert.equal(response.status, 404)
  })
})

test('a resource endpoint answers 503 when no database is configured', async (t) => {
  if (isDatabaseConfigured()) {
    t.skip('a DATABASE_URL is present in this environment')
    return
  }

  await withServer(appWithServices({}), async (baseUrl) => {
    const response = await api(`${baseUrl}/api/v1/branches`)
    const body = await response.json()

    assert.equal(response.status, 503)
    assert.deepEqual(body, { success: false, message: 'Database access is not configured' })
  })
})
