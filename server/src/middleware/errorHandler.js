import { env } from '../config/env.js'
import { AppError } from '../utils/AppError.js'

const INTERNAL_ERROR_MESSAGE = 'Internal server error'

/**
 * Prisma raises `PrismaClientKnownRequestError` with a `P2xxx` code. Map the codes that
 * have a meaningful HTTP equivalent and let the rest fall through to a generic 500, so
 * no SQL, column name or stack trace reaches a client.
 */
const PRISMA_ERROR_MAP = {
  P2002: { statusCode: 409, message: 'A record with this unique value already exists' },
  P2003: { statusCode: 409, message: 'The operation conflicts with a related record' },
  P2014: { statusCode: 409, message: 'The operation would break a required relationship' },
  P2025: { statusCode: 404, message: 'Record not found' },
}

/**
 * A missing or unreachable database is a dependency failure, not a programming error:
 * answer 503 so a client can retry, and never echo the connection string.
 */
const DEPENDENCY_ERRORS = {
  DatabaseConfigurationError: 'Database access is not configured',
  PrismaClientInitializationError: 'Database is unavailable',
}

function toHttpError(error) {
  if (typeof error?.name === 'string' && Object.hasOwn(DEPENDENCY_ERRORS, error.name)) {
    return {
      statusCode: 503,
      message: DEPENDENCY_ERRORS[error.name],
      isOperational: true,
      details: null,
    }
  }

  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      message: error.isOperational ? error.message : INTERNAL_ERROR_MESSAGE,
      isOperational: error.isOperational,
      details: error.isOperational ? error.details : null,
    }
  }

  if (error?.type === 'entity.parse.failed') {
    return {
      statusCode: 400,
      message: 'Malformed JSON in request body',
      isOperational: true,
      details: null,
    }
  }

  // A body larger than the route's limit: the answer is the size, not a server fault.
  if (error?.type === 'entity.too.large') {
    return {
      statusCode: 413,
      message: 'Request body is too large',
      isOperational: true,
      details: null,
    }
  }

  if (typeof error?.code === 'string' && Object.hasOwn(PRISMA_ERROR_MAP, error.code)) {
    const mapped = PRISMA_ERROR_MAP[error.code]
    return {
      statusCode: mapped.statusCode,
      message: mapped.message,
      isOperational: true,
      details: null,
    }
  }

  return { statusCode: 500, message: INTERNAL_ERROR_MESSAGE, isOperational: false, details: null }
}

/**
 * Log a rejected request.
 *
 * A server fault is always logged: a production process that swallows its own 500s cannot be
 * operated, and the absence of an entry is indistinguishable from "no problem". A client error
 * (`4xx`) is logged only outside production — it is already recorded where it matters (a failed
 * login is an audit row, a refusal needs no entry) and logging every `401` would bury the faults.
 *
 * The entry carries the request identifier and nothing from the request body or headers: no
 * password, no token, no cookie and no employee payload reaches a log line. The message is the
 * error's own; for an unexpected fault the stack is added, because that is the whole point of the
 * entry.
 */
function writeEntry(log, level, message, context) {
  const line = { level, message, ...context, timestamp: new Date().toISOString() }

  if (level === 'error') {
    log.error(message, line)
    return
  }

  log.warn(message, line)
}

function logError(error, httpError, req, { isProduction, log }) {
  const context = {
    requestId: req.id ?? null,
    method: req.method,
    path: req.originalUrl,
    statusCode: httpError.statusCode,
    errorName: error?.name ?? 'Error',
    message: error?.message,
  }

  if (httpError.isOperational) {
    if (!isProduction) writeEntry(log, 'warn', '[api] request rejected', context)
    return
  }

  writeEntry(log, 'error', '[api] unexpected error', { ...context, stack: error?.stack })
}

/**
 * Build the error handler.
 *
 * `log` and `isProduction` are injectable so a test can prove what a production process writes —
 * and, just as importantly, what it does not write — without starting one.
 */
export function createErrorHandler({ isProduction = env.isProduction, log = console } = {}) {
  return function errorHandler(error, req, res, next) {
    if (res.headersSent) {
      next(error)
      return
    }

    const httpError = toHttpError(error)

    logError(error, httpError, req, { isProduction, log })

    const body = { success: false, message: httpError.message }
    if (Array.isArray(httpError.details) && httpError.details.length > 0) {
      body.details = httpError.details
    }

    res.status(httpError.statusCode).json(body)
  }
}

export default createErrorHandler()
