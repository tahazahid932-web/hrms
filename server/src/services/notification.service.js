import { NotFoundError, ValidationError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { parseIdParam, parseListQuery } from '../validation/common.js'
import { buildPagination } from './query.js'

/**
 * In-app notification centre (ESS-08).
 *
 * ### What this service is, and what it is not
 *
 * It writes `core_notification` rows with `channel: IN_APP`. Delivery *is* the row: the employee's
 * inbox reads the table, so an in-app notification cannot be "sent" without existing and cannot
 * exist without being readable. There is no email, SMS or push sender here, none is configured in
 * this project, and nothing in the API claims otherwise — `EMAIL`/`SMS`/`PUSH` rows are never
 * written by this service.
 *
 * ### Recipients
 *
 * A recipient is always a `auth_user` id the **server** resolved (an employee's `userId`, read from
 * `hr_employee`), never a value from a request. No method here accepts a recipient from a client:
 * the employee-facing reads and writes take the caller's own user id from the session, and the
 * event writers are called by the module that owns the request, which knows the employee.
 *
 * ### Idempotency
 *
 * One notification per `(recipient, notificationCode, entityId)`. A retried event — a double
 * submit, a repeated approve that the module refused, a replayed handler — finds the existing row
 * and writes nothing, so the inbox cannot grow a duplicate. Until the proposed unique index
 * (`docs/backend/ESS_NOTIFICATIONS.md` §7) is applied this is a check-then-insert, which is exact
 * within one transaction and best-effort across two; the code is written so a later unique
 * constraint turns a lost race into a skipped insert rather than an error.
 *
 * ### Failure policy
 *
 * A notification is not part of the business decision. `record` may throw (the caller may be inside
 * a transaction and wants the insert to be atomic with the change); `safeRecord` swallows a
 * failure, which is what every business module uses: a leave approval that succeeded must not be
 * reported as failed because a notification row could not be written. Neither variant writes a
 * second row on retry, and neither logs a title, body or payload.
 */

export const NOTIFICATION_CHANNEL = Object.freeze({ IN_APP: 'IN_APP' })

export const NOTIFICATION_STATUS = Object.freeze({
  SENT: 'SENT',
  READ: 'READ',
})

/**
 * The events this system actually emits.
 *
 * A code is a stable identifier (it is stored in `notification_code` and may be filtered on), and
 * the title and body are composed by the emitter, never by a client.
 */
export const NOTIFICATION_CODES = Object.freeze({
  LEAVE_SUBMITTED: 'LEAVE_SUBMITTED',
  LEAVE_APPROVED: 'LEAVE_APPROVED',
  LEAVE_REJECTED: 'LEAVE_REJECTED',
  LEAVE_CANCELLED: 'LEAVE_CANCELLED',
  CORRECTION_SUBMITTED: 'CORRECTION_SUBMITTED',
  CORRECTION_APPROVED: 'CORRECTION_APPROVED',
  CORRECTION_REJECTED: 'CORRECTION_REJECTED',
  PROFILE_CHANGE_SUBMITTED: 'PROFILE_CHANGE_SUBMITTED',
  PROFILE_CHANGE_APPROVED: 'PROFILE_CHANGE_APPROVED',
  PROFILE_CHANGE_REJECTED: 'PROFILE_CHANGE_REJECTED',
  DOCUMENT_UPLOADED: 'DOCUMENT_UPLOADED',
  LEAVE_CANCELLATION_SUBMITTED: 'LEAVE_CANCELLATION_SUBMITTED',
  LEAVE_CANCELLATION_APPROVED: 'LEAVE_CANCELLATION_APPROVED',
  LEAVE_CANCELLATION_REJECTED: 'LEAVE_CANCELLATION_REJECTED',
})

const CODES = new Set(Object.values(NOTIFICATION_CODES))

/** Categories the inbox groups by. Derived from the code, so the two can never disagree. */
export const NOTIFICATION_CATEGORY_BY_CODE = Object.freeze({
  LEAVE_SUBMITTED: 'leave',
  LEAVE_APPROVED: 'leave',
  LEAVE_REJECTED: 'leave',
  LEAVE_CANCELLED: 'leave',
  CORRECTION_SUBMITTED: 'attendance',
  CORRECTION_APPROVED: 'attendance',
  CORRECTION_REJECTED: 'attendance',
  PROFILE_CHANGE_SUBMITTED: 'profile',
  PROFILE_CHANGE_APPROVED: 'profile',
  PROFILE_CHANGE_REJECTED: 'profile',
  DOCUMENT_UPLOADED: 'documents',
  LEAVE_CANCELLATION_SUBMITTED: 'leave',
  LEAVE_CANCELLATION_APPROVED: 'leave',
  LEAVE_CANCELLATION_REJECTED: 'leave',
})

/**
 * Where a notification may take the reader.
 *
 * A closed prefix list, not a free string: a target is a relative *application* path, so it cannot
 * become an off-site redirect, a `javascript:` URL or a path outside employee self-service even if
 * a future emitter is careless.
 */
const TARGET_PATTERN = /^\/employee(\/[a-z0-9-]+)*(?:\?[a-z0-9=&_-]*)?$/

const MAX_TITLE = 160
const MAX_BODY = 2000

const NOTIFICATION_SELECT = Object.freeze({
  id: true,
  notificationCode: true,
  title: true,
  body: true,
  payload: true,
  status: true,
  readAt: true,
  createdAt: true,
})

/** Narrow an emitter's intent into an insert, or refuse it. Never trusts a client for any part. */
function validateEvent(event) {
  const errors = []
  const { recipientUserId, code, title, body, entityId = null, target = null } = event ?? {}

  if (typeof recipientUserId !== 'string' || recipientUserId === '') {
    errors.push({ field: 'recipientUserId', message: 'is required' })
  }
  if (!CODES.has(code)) errors.push({ field: 'code', message: 'is not a known notification code' })
  if (typeof title !== 'string' || title.trim() === '') {
    errors.push({ field: 'title', message: 'is required' })
  } else if (title.length > MAX_TITLE) {
    errors.push({ field: 'title', message: `must be at most ${MAX_TITLE} characters` })
  }
  if (typeof body !== 'string' || body.trim() === '') {
    errors.push({ field: 'body', message: 'is required' })
  } else if (body.length > MAX_BODY) {
    errors.push({ field: 'body', message: `must be at most ${MAX_BODY} characters` })
  }
  if (entityId !== null && typeof entityId !== 'string') {
    errors.push({ field: 'entityId', message: 'must be a string or null' })
  }
  if (target !== null && (typeof target !== 'string' || !TARGET_PATTERN.test(target))) {
    errors.push({ field: 'target', message: 'must be a relative employee self-service path' })
  }

  if (errors.length > 0) throw new ValidationError('Invalid notification event', errors)

  return {
    recipientUserId,
    code,
    title: title.trim(),
    body: body.trim(),
    entityId,
    target,
  }
}

/** The stored body of one row, projected to what the inbox may show. */
function toNotification(row) {
  return {
    id: row.id,
    code: row.notificationCode,
    category: NOTIFICATION_CATEGORY_BY_CODE[row.notificationCode] ?? 'other',
    title: row.title,
    message: row.body,
    target: typeof row.payload?.target === 'string' ? row.payload.target : null,
    isRead: row.readAt !== null && row.readAt !== undefined,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
  }
}

export function createNotificationService({ getDb = getPrismaClient, now = () => new Date() } = {}) {
  /**
   * Write one notification through the given client.
   *
   * `db` is the caller's transaction client when the event belongs to a business change, so the
   * notification and the change commit or roll back together.
   */
  async function record(db, event) {
    const values = validateEvent(event)

    // The identity of an event is `(recipient, code, entityId)`, and a null entity id names no
    // entity: two such messages would be different events that happen to share a code. Only a row
    // that does name its subject can be deduplicated, which is why every emitter passes one.
    const existing =
      values.entityId === null
        ? null
        : await db.notification.findFirst({
            where: {
              recipientUserId: values.recipientUserId,
              notificationCode: values.code,
              entityId: values.entityId,
            },
            select: { id: true },
          })

    if (existing !== null && existing !== undefined) return { id: existing.id, deduplicated: true }

    const created = await db.notification.create({
      data: {
        recipientUserId: values.recipientUserId,
        channel: NOTIFICATION_CHANNEL.IN_APP,
        notificationCode: values.code,
        title: values.title,
        body: values.body,
        payload: values.target === null ? null : { target: values.target },
        entityType: null,
        entityId: values.entityId,
        status: NOTIFICATION_STATUS.SENT,
        sentAt: now(),
        readAt: null,
      },
      select: { id: true },
    })

    return { id: created.id, deduplicated: false }
  }

  /**
   * Write a notification and never fail the caller.
   *
   * This is what a business module calls after (or inside) its own change: the employee does not
   * lose an approved leave because the inbox insert failed, and no notification failure is
   * reported to the client as a business failure.
   */
  async function safeRecord(db, event) {
    try {
      return await record(db, event)
    } catch {
      return null
    }
  }

  /** One page of the caller's own notifications, newest first. */
  async function listMine({ user, query = {} }) {
    if (user === null || user === undefined || typeof user.id !== 'string') {
      throw new NotFoundError('No notifications to read')
    }

    const db = getDb()
    const parsed = parseListQuery(query, {
      filters: { unread: { type: 'boolean' } },
    })

    const where = { recipientUserId: user.id }
    if (parsed.filters.unread === true) where.readAt = null

    const total = await db.notification.count({ where })
    const rows = await db.notification.findMany({
      where,
      select: NOTIFICATION_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: parsed.skip,
      take: parsed.take,
    })

    return {
      notifications: rows.map(toNotification),
      pagination: {
        ...buildPagination({ page: parsed.page, pageSize: parsed.pageSize }, total),
        hasNextPage: parsed.page * parsed.pageSize < total,
        hasPreviousPage: parsed.page > 1,
      },
    }
  }

  /** How many of the caller's notifications are unread. */
  async function unreadCount({ user }) {
    if (user === null || user === undefined || typeof user.id !== 'string') {
      throw new NotFoundError('No notifications to read')
    }

    const db = getDb()
    const unread = await db.notification.count({ where: { recipientUserId: user.id, readAt: null } })

    return { unread }
  }

  /**
   * Mark one of the caller's own notifications read.
   *
   * Ownership is in the `where`, so another user's id is a `404` and not a `403`: the inbox must
   * not confirm that a notification exists for somebody else. Marking an already-read
   * notification read again is not an error and does not move its `readAt`.
   */
  async function markRead({ user, id }) {
    if (user === null || user === undefined || typeof user.id !== 'string') {
      throw new NotFoundError('Notification not found')
    }

    const notificationId = parseIdParam(id, 'id')
    const db = getDb()

    const updated = await db.notification.updateMany({
      where: { id: notificationId, recipientUserId: user.id, readAt: null },
      data: { readAt: now(), status: NOTIFICATION_STATUS.READ },
    })

    if (updated.count > 0) return { id: notificationId, isRead: true }

    const row = await db.notification.findFirst({
      where: { id: notificationId, recipientUserId: user.id },
      select: { id: true, readAt: true },
    })

    if (row === null || row === undefined) throw new NotFoundError('Notification not found')

    return { id: row.id, isRead: true }
  }

  /** Mark every unread notification the caller owns read, and report how many changed. */
  async function markAllRead({ user }) {
    if (user === null || user === undefined || typeof user.id !== 'string') {
      throw new NotFoundError('No notifications to read')
    }

    const db = getDb()
    const updated = await db.notification.updateMany({
      where: { recipientUserId: user.id, readAt: null },
      data: { readAt: now(), status: NOTIFICATION_STATUS.READ },
    })

    return { updated: updated.count }
  }

  return { record, safeRecord, listMine, unreadCount, markRead, markAllRead }
}

export const notificationService = createNotificationService()

export default notificationService
