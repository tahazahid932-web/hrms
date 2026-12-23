import AppError from '../utils/AppError.js'
import { redactForAudit } from '../utils/auditRedaction.js'
import { getPrismaClient } from '../utils/prisma.js'
import { validateAuditEvent } from '../validation/audit.validation.js'

/**
 * Central audit writer for `core_audit_log`.
 *
 * Three guarantees hold for every call:
 *
 * 1. **Redaction is unconditional.** `beforeData` and `afterData` always pass through
 *    `redactForAudit`, which returns a deep copy with credentials, tokens, MFA secrets,
 *    encryption keys and personal identifiers replaced by `***`. There is no flag, option
 *    or alternate entry point that skips it, and the caller's objects are never mutated.
 * 2. **Failures are never swallowed.** A rejected insert is rethrown as `AuditWriteError`,
 *    so a caller inside a transaction aborts the business change. The original error is
 *    attached as `cause` for server-side debugging and is not serialised to a client.
 * 3. **No recursion.** A failed write is not itself audited. An audit failure produces one
 *    error, not a second insert attempt.
 *
 * ### Transaction contract
 *
 * `record(event, { db })` writes through the supplied client. Pass the transaction client
 * (`tx`) that performs the business change so the change and its audit row commit or roll
 * back together:
 *
 * ```js
 * await prisma.$transaction(async (tx) => {
 *   await tx.employee.update({ where: { id }, data })
 *   await auditService.record(event, { db: tx })
 * })
 * ```
 *
 * Without `db`, the service uses the shared client and performs a single standalone
 * insert. That insert is **not** atomic with anything else: a later failure in the caller
 * leaves the audit row committed. Every mutation of sensitive data must therefore pass a
 * transaction client.
 */

/** Columns returned to the caller. Payloads stay in the table, not in the return value. */
const AUDIT_SELECT = {
  id: true,
  occurredAt: true,
  actorUserId: true,
  actorType: true,
  action: true,
  module: true,
  entityType: true,
  entityId: true,
  changedFields: true,
  reason: true,
  ipAddress: true,
  userAgent: true,
  requestId: true,
  aiExecutionId: true,
}

/**
 * Raised when `core_audit_log` rejects an insert.
 *
 * The message is fixed and the original error is kept in `cause`, so a driver error that
 * quotes SQL, parameters or a connection string cannot reach a client. `isOperational` is
 * false: the request handler answers `500 Internal server error` and logs the stack.
 */
export class AuditWriteError extends AppError {
  constructor(cause) {
    super('Audit write failed', 500, { isOperational: false, code: 'AUDIT_WRITE_FAILED' })
    this.name = 'AuditWriteError'
    this.cause = cause
  }
}

function toDto(row) {
  return {
    id: row.id,
    occurredAt: row.occurredAt,
    actorUserId: row.actorUserId ?? null,
    actorType: row.actorType,
    action: row.action,
    module: row.module,
    entityType: row.entityType,
    entityId: row.entityId,
    changedFields: row.changedFields ?? [],
    reason: row.reason ?? null,
    ipAddress: row.ipAddress ?? null,
    userAgent: row.userAgent ?? null,
    requestId: row.requestId ?? null,
    aiExecutionId: row.aiExecutionId ?? null,
  }
}

export function createAuditService({ getDb = getPrismaClient } = {}) {
  /**
   * Write one audit event.
   *
   * @param {object} event
   * @param {'USER'|'SYSTEM'|'AI_ASSISTANT'|'INTEGRATION'} event.actorType
   * @param {string|null} [event.actorUserId] required for `USER`, forbidden otherwise
   * @param {string} event.action `AuditAction` value
   * @param {string} event.module `ModuleCode` value
   * @param {string} event.entityType entity name, at most 64 characters
   * @param {string} event.entityId UUID of the affected row
   * @param {unknown} [event.beforeData] redacted before storage
   * @param {unknown} [event.afterData] redacted before storage
   * @param {string[]} [event.changedFields] field names only, never values
   * @param {string} [event.reason] at most 500 characters
   * @param {string} [event.ipAddress] IPv4 or IPv6
   * @param {string} [event.userAgent] at most 300 characters
   * @param {string} [event.requestId] UUID of the request that caused the event
   * @param {string} [event.aiExecutionId] UUID of the AI run, when one caused the event
   * @param {{ db?: object }} [options] `db` is a transaction client for atomic writes
   * @returns {Promise<object>} the stored row without its payloads
   * @throws {import('../utils/AppError.js').ValidationError} on an invalid event
   * @throws {AuditWriteError} when the insert fails
   * @throws {import('../config/env.js').DatabaseConfigurationError} when no `db` is
   *   supplied and the database is not configured
   */
  async function record(event, { db } = {}) {
    const data = validateAuditEvent(event)

    // Resolved before the try block: an unconfigured database must surface as its own
    // error (503), not be reported as an audit-write failure.
    const client = db ?? getDb()

    const insert = {
      ...data,
      beforeData: data.beforeData === null ? null : redactForAudit(data.beforeData),
      afterData: data.afterData === null ? null : redactForAudit(data.afterData),
    }

    try {
      const row = await client.auditLog.create({ data: insert, select: AUDIT_SELECT })
      return toDto(row)
    } catch (error) {
      throw new AuditWriteError(error)
    }
  }

  return { record }
}

export const auditService = createAuditService()

export default auditService
