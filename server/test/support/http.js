import { createApp } from '../../src/app.js'

/** Run `run(baseUrl)` against the app on an ephemeral port, then close it. */
export async function withServer(app, run) {
  const server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))

  try {
    const { port } = server.address()
    await run(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

/** A cookie any stub session resolver accepts. It carries no meaning. */
export const TEST_SESSION_COOKIE = 'sw_session=test-session'

export const TEST_PRINCIPAL = Object.freeze({
  id: '00000000-0000-4000-8000-0000000000aa',
  email: 'tester@example.com',
  username: 'tester',
  accountType: 'SYSTEM_ADMIN',
  mustChangePassword: false,
  lastLoginAt: null,
})

/** A session resolver that accepts any cookie. For tests about something other than sessions. */
export function stubAuthService({ principal = TEST_PRINCIPAL } = {}) {
  return {
    async resolveSession() {
      return { user: principal, session: { id: '00000000-0000-4000-8000-0000000000bb', userId: principal.id } }
    },
  }
}

/** An authorization service that allows everything. For tests about something other than access. */
export function allowAllAuthorizationService() {
  return {
    async authorize() {
      return { allowed: true, roleCode: 'TEST' }
    },
    async hasPermission() {
      return true
    },
    async resolveGrants() {
      return { roles: [], permissions: new Map() }
    },
  }
}

/**
 * Start the app with stub services. Only the services under test need to be real; the rest are
 * replaced so no route can reach a database.
 *
 * Authentication and authorization default to permissive stubs so a test about reference-data
 * behaviour is not also a test of the session or permission machinery. Tests that exercise those
 * layers pass the real services.
 */
export function appWithServices(services) {
  return createApp({
    services: {
      auth: stubAuthService(),
      authorization: allowAllAuthorizationService(),
      ...services,
    },
  })
}
