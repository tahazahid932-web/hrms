/**
 * Normalise a leave audit event into the shape `audit.service` accepts.
 *
 * The audit log is shared by every module and stores a small, fixed vocabulary: twelve
 * `AuditAction` values, a `ModuleCode`, an entity name and a real row id. Leave has richer domain
 * events than that vocabulary, so the specific label is derived from the action name and kept in
 * `reason`, while the machine-readable detail goes into `afterData`. A reader can therefore filter
 * `module = LEAVE, action = APPROVE` and still see exactly which leave step moved.
 *
 * Every call goes through here rather than being written inline, because an event that fails the
 * shared validator throws `AuditWriteError` — and a business write must never succeed with a
 * silently missing audit row.
 */

/** Maps a domain label to the closest shared audit action. Order matters: the first match wins. */
const ACTION_RULES = Object.freeze([
  [/reject/i, 'REJECT'],
  [/approve|confirmation/i, 'APPROVE'],
  [/escalat/i, 'ESCALATE'],
  [/assign|override/i, 'ASSIGN'],
  [/blocked/i, 'AI_ACTION_BLOCKED'],
  [/view|read|statement/i, 'VIEW_SENSITIVE'],
  [/export/i, 'EXPORT'],
  [/delete|removed|released/i, 'DELETE'],
  [/creat|submit|seed|opening|run|rebuild|carry|expiry|apply/i, 'CREATE'],
  [/cancel|withdraw|expire/i, 'UPDATE'],
])

const REASON_MAX = 500

export function auditActionFor(label) {
  const text = String(label ?? '')

  for (const [pattern, action] of ACTION_RULES) {
    if (pattern.test(text)) return action
  }

  return 'UPDATE'
}

/**
 * @param {object} event a leave-shaped event
 * @param {string} event.action domain label, for example `leave.application.submitted`
 * @param {string|null} [event.actorUserId]
 * @param {{ userId?: string|null, ipAddress?: string|null, userAgent?: string|null }} [event.actor]
 * @param {string} [event.entityType]
 * @param {string|null} [event.entityId]
 * @param {string|null} [event.summary]
 * @param {unknown} [event.metadata]
 * @returns {object} a payload valid for `auditService.record`
 */
export function normalizeLeaveAudit(event) {
  const actorUserId = event.actorUserId ?? event.actor?.userId ?? null
  const reason = event.reason ?? event.summary ?? String(event.action ?? 'leave')

  // An audit row names the row it describes. A generated id would point at nothing, so a caller
  // that has no row (a batch) must supply the correlation id it does have.
  if (typeof event.entityId !== 'string' || event.entityId.trim() === '') {
    throw new Error(`leave audit event "${event.action}" requires the entity id it describes`)
  }

  return {
    actorType: actorUserId === null ? 'SYSTEM' : 'USER',
    actorUserId,
    action: event.auditAction ?? auditActionFor(event.action),
    module: event.module ?? 'LEAVE',
    entityType: event.entityType ?? 'leave',
    entityId: event.entityId,
    beforeData: event.beforeData ?? null,
    afterData: event.afterData ?? event.metadata ?? null,
    changedFields: event.changedFields ?? [],
    reason: reason === null ? null : String(reason).slice(0, REASON_MAX),
    ipAddress: event.ipAddress ?? event.actor?.ipAddress ?? null,
    userAgent: event.userAgent ?? event.actor?.userAgent ?? null,
    requestId: event.requestId ?? null,
  }
}

/** An `auditService` facade that normalises every leave event before validation. */
export function createLeaveAudit(auditService) {
  return {
    record: (event, options) => auditService.record(normalizeLeaveAudit(event), options),
  }
}
