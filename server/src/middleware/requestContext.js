import { randomUUID } from 'node:crypto'

/**
 * Request correlation (observability).
 *
 * Every request gets an identifier that appears in the response as `X-Request-Id` and in every log
 * line the request produces. Without it a production error log says "something failed at
 * /api/v1/leave" and nothing ties the sentence to the one request a user is reporting.
 *
 * An inbound identifier is honoured so a reverse proxy or an API gateway can own the value, but it
 * is validated first: it is written to a header and to logs, so a caller must not be able to inject
 * a newline, a quote or an arbitrarily long string into either. Anything that does not match is
 * replaced with a generated identifier rather than rejected — a bad correlation header is not a
 * reason to fail a request.
 */

export const REQUEST_ID_HEADER = 'x-request-id'

/** Visible ASCII, no whitespace, bounded: safe for a header value and for a log field. */
const ACCEPTED_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/

/**
 * @param {{ generate?: () => string }} [options]
 * @returns {import('express').RequestHandler}
 */
export function createRequestContext({ generate = () => randomUUID() } = {}) {
  return function requestContext(req, res, next) {
    const inbound = typeof req.get === 'function' ? req.get(REQUEST_ID_HEADER) : undefined
    const requestId = typeof inbound === 'string' && ACCEPTED_REQUEST_ID.test(inbound) ? inbound : generate()

    req.id = requestId
    res.setHeader('X-Request-Id', requestId)

    next()
  }
}

export default createRequestContext
