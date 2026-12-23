import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import { env, requireDatabaseUrl } from '../config/env.js'

/**
 * Central Prisma client lifecycle.
 *
 * Prisma 7 talks to PostgreSQL through a driver adapter, so the client is built from
 * `@prisma/adapter-pg` rather than from a `url` in the schema. Building the client does
 * not open a connection: the adapter creates a `pg` pool and the first query borrows a
 * connection. Importing this module is therefore safe without a database.
 *
 * One client per process. `getPrismaClient()` is the only construction site, and
 * `disconnectPrisma()` is the only teardown site.
 */

const CONNECTION_STRING_PATTERN = /postgres(?:ql)?:\/\/\S+/gi

/**
 * Bound how long a probe waits for a connection, so a readiness request cannot hang
 * on an unreachable host. This is a `pg` pool option, not a query timeout.
 */
const CONNECTION_TIMEOUT_MS = 5_000

/** Remove any connection string from a message before it reaches a log. */
export function redactConnectionStrings(message) {
  return String(message).replace(CONNECTION_STRING_PATTERN, '<redacted>')
}

let prismaClient = null

/** True when `DATABASE_URL` is present and syntactically valid. */
export function isDatabaseConfigured() {
  return env.database.isConfigured
}

/**
 * Return the process-wide client, creating it on first use.
 *
 * @throws {import('../config/env.js').DatabaseConfigurationError} when `DATABASE_URL` is missing
 */
export function getPrismaClient() {
  const connectionString = requireDatabaseUrl()

  if (prismaClient === null) {
    const adapter = new PrismaPg({ connectionString, connectionTimeoutMillis: CONNECTION_TIMEOUT_MS })
    prismaClient = new PrismaClient({ adapter })
  }

  return prismaClient
}

/**
 * Probe the database with a single lightweight query.
 *
 * Never throws: callers use the returned status for readiness decisions and logs.
 * `message` is safe to log — connection strings are redacted.
 *
 * @returns {Promise<{ status: 'connected'|'unreachable'|'not-configured', reachable: boolean, message: string }>}
 */
export async function checkDatabaseConnection() {
  if (!isDatabaseConfigured()) {
    return {
      status: 'not-configured',
      reachable: false,
      message: 'DATABASE_URL is not set. Database access is disabled until it is configured.',
    }
  }

  try {
    await getPrismaClient().$queryRaw`SELECT 1`
    return { status: 'connected', reachable: true, message: 'Database connection verified.' }
  } catch (error) {
    return {
      status: 'unreachable',
      reachable: false,
      message: `Database connection failed: ${redactConnectionStrings(
        error?.message ?? 'unknown error',
      )}`,
    }
  }
}

/** Close the client and its pool. Safe to call when no client was ever created. */
export async function disconnectPrisma() {
  if (prismaClient === null) return

  const client = prismaClient
  prismaClient = null
  await client.$disconnect()
}
