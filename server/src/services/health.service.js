import { env } from '../config/env.js'
import { checkDatabaseConnection } from '../utils/prisma.js'

const KNOWN_DATABASE_STATUSES = new Set(['connected', 'unreachable', 'not-configured'])

/**
 * Health service: the single place that decides what "alive" and "ready" mean.
 *
 * Liveness describes the HTTP process. Readiness describes whether the process can
 * currently reach the database it depends on. Keeping the two apart means a database
 * outage never marks a healthy process as dead.
 *
 * `checkDatabase` is injectable so tests can exercise both outcomes without a
 * PostgreSQL server.
 */
export function createHealthService({ checkDatabase = checkDatabaseConnection } = {}) {
  return {
    getLiveness() {
      return {
        status: 'ok',
        message: 'Systems Workforce API is running',
        environment: env.nodeEnv,
        timestamp: new Date().toISOString(),
      }
    },

    async getReadiness() {
      let database
      try {
        database = await checkDatabase()
      } catch {
        database = { status: 'unreachable', reachable: false }
      }

      const databaseStatus = KNOWN_DATABASE_STATUSES.has(database?.status)
        ? database.status
        : 'unreachable'
      const ready = database?.reachable === true

      return {
        ready,
        status: ready ? 'ready' : 'not_ready',
        checks: { database: { status: databaseStatus } },
        timestamp: new Date().toISOString(),
      }
    },
  }
}

export const healthService = createHealthService()
