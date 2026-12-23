export class AppError extends Error {
  constructor(message, statusCode = 500, { isOperational = true, details = null, code = null } = {}) {
    super(message)
    this.name = 'AppError'
    this.statusCode = statusCode
    this.isOperational = isOperational
    this.details = details
    this.code = code
    Error.captureStackTrace?.(this, AppError)
  }
}

/** Malformed or invalid request input. `details` lists per-field problems. */
export class ValidationError extends AppError {
  constructor(message = 'Validation failed', details = []) {
    super(message, 400, { details, code: 'VALIDATION_ERROR' })
    this.name = 'ValidationError'
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(message, 404, { code: 'NOT_FOUND' })
    this.name = 'NotFoundError'
  }
}

/** The caller is authenticated but the authorization rules refuse the request. */
export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden') {
    super(message, 403, { code: 'FORBIDDEN' })
    this.name = 'ForbiddenError'
  }
}

/** The request is well formed but conflicts with existing data or a business rule. */
export class ConflictError extends AppError {
  constructor(message = 'Conflict', details = []) {
    super(message, 409, { details, code: 'CONFLICT' })
    this.name = 'ConflictError'
  }
}

export default AppError

/** Too many requests in a window: the caller should wait before trying again. */
export class TooManyRequestsError extends AppError {
  constructor(message = 'Too many requests. Try again later.') {
    super(message, 429, { code: 'RATE_LIMITED' })
    this.name = 'TooManyRequestsError'
  }
}
