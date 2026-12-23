import { disconnectPrisma } from './utils/prisma.js'

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000

/**
 * HTTP-level limits, applied to the socket server rather than to Express.
 *
 * Node's defaults are generous in the directions that matter least: `requestTimeout` is 300s, so a
 * client can hold a request open for five minutes, and `headersTimeout` inherits it. Behind a reverse
 * proxy that already enforces its own limits these are a second line, and a second line that is
 * five minutes long is not a line. The values below are deliberately shorter than any proxy default
 * in common use, so the proxy is not the only thing standing between a slow client and a worker.
 *
 * `keepAliveTimeout` is set below the usual proxy idle timeout (60s in nginx, 60s in ALB) so the
 * *server* closes an idle connection first. The other order produces the classic race where the proxy
 * reuses a connection the server has just closed, and the client sees a sporadic `502`.
 */
export const HTTP_LIMITS = Object.freeze({
  headersTimeoutMs: 15_000,
  requestTimeoutMs: 30_000,
  keepAliveTimeoutMs: 5_000,
})

/** Apply the limits to a `http.Server`. Exported so a test can pin the numbers. */
export function applyHttpLimits(server, limits = HTTP_LIMITS) {
  server.headersTimeout = limits.headersTimeoutMs
  server.requestTimeout = limits.requestTimeoutMs
  server.keepAliveTimeout = limits.keepAliveTimeoutMs
  return server
}

/**
 * Build an idempotent shutdown routine.
 *
 * Sequence: stop accepting connections, wait for in-flight requests (bounded), then
 * close the database client. Every step tolerates the states that a failed or
 * database-less start can produce — a server that never listened, and a client that
 * was never created.
 *
 * @returns {(signal?: string) => Promise<void>} resolves once shutdown has finished
 */
export function createShutdownHandler({
  server,
  disconnect = disconnectPrisma,
  logger = console,
  timeoutMs = DEFAULT_SHUTDOWN_TIMEOUT_MS,
} = {}) {
  let pendingShutdown = null

  return function shutdown(signal = 'shutdown') {
    if (pendingShutdown !== null) return pendingShutdown

    pendingShutdown = (async () => {
      logger.log(`${signal} received. Shutting down.`)

      if (server?.listening) {
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            logger.warn(
              `Open connections did not close within ${timeoutMs}ms. Forcing them closed.`,
            )
            server.closeAllConnections?.()
            resolve()
          }, timeoutMs)
          timer.unref?.()

          server.close(() => {
            clearTimeout(timer)
            resolve()
          })
        })
      }

      try {
        await disconnect()
      } catch (error) {
        logger.error(`Failed to close the database client: ${error?.message ?? 'unknown error'}`)
      }

      logger.log('Shutdown complete.')
    })()

    return pendingShutdown
  }
}

/**
 * Register SIGINT and SIGTERM once each and exit when shutdown completes.
 *
 * `processRef` is injectable so tests can assert handler registration without
 * touching the real process.
 */
export function registerShutdownHandlers({
  server,
  disconnect,
  logger = console,
  timeoutMs,
  processRef = process,
  exitCode = 0,
} = {}) {
  const shutdown = createShutdownHandler({ server, disconnect, logger, timeoutMs })

  const handle = (signal) => {
    shutdown(signal).then(() => processRef.exit(exitCode))
  }

  processRef.once('SIGINT', () => handle('SIGINT'))
  processRef.once('SIGTERM', () => handle('SIGTERM'))

  return shutdown
}
