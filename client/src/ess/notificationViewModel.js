/**
 * Notification view models (ESS-08).
 *
 * A notification is a message about the employee's own record, so the screen has three jobs: say
 * what happened, say when, and offer the one place in the product where it can be read in full.
 *
 * The link is the part worth being careful about. `payload.target` is a path written by the server,
 * and the client still refuses to navigate anywhere but employee self-service: a stored path is
 * data, and data that becomes a URL is exactly where an open redirect would live. A target that does
 * not begin with `/employee/` is dropped, and the notification is shown without a link rather than
 * with a link somewhere unexpected.
 */

/** How a notification arrived. Only `IN_APP` is configured in this project. */
export const NOTIFICATION_CHANNEL_LABELS = Object.freeze({
  IN_APP: 'In application',
})

/** The categories a screen can group by, derived from the code's own prefix. */
export const NOTIFICATION_CATEGORY = Object.freeze({
  LEAVE: 'leave',
  ATTENDANCE: 'attendance',
  DOCUMENTS: 'documents',
  PROFILE: 'profile',
  OTHER: 'other',
})

export const NOTIFICATION_CATEGORY_LABELS = Object.freeze({
  [NOTIFICATION_CATEGORY.LEAVE]: 'Leave',
  [NOTIFICATION_CATEGORY.ATTENDANCE]: 'Attendance',
  [NOTIFICATION_CATEGORY.DOCUMENTS]: 'Documents',
  [NOTIFICATION_CATEGORY.PROFILE]: 'Profile',
  [NOTIFICATION_CATEGORY.OTHER]: 'Other',
})

/** Which category a code belongs to. The prefix is the server's own naming, not a translation. */
export function categoryOf(code) {
  if (typeof code !== 'string') return NOTIFICATION_CATEGORY.OTHER
  if (code.startsWith('LEAVE_')) return NOTIFICATION_CATEGORY.LEAVE
  if (code.startsWith('CORRECTION_') || code.startsWith('ATTENDANCE_')) return NOTIFICATION_CATEGORY.ATTENDANCE
  if (code.startsWith('DOCUMENT_')) return NOTIFICATION_CATEGORY.DOCUMENTS
  if (code.startsWith('PROFILE_')) return NOTIFICATION_CATEGORY.PROFILE
  return NOTIFICATION_CATEGORY.OTHER
}

/** The only prefix a notification may link to. */
const SELF_SERVICE_PREFIX = '/employee/'

/**
 * A usable in-app link, or `null`.
 *
 * Absolute URLs, protocol-relative URLs (`//host`), backslashes and control characters are all
 * refused: the first three leave the product, and the last is how a path is made to look like
 * something it is not.
 */
export function safeTarget(target) {
  if (typeof target !== 'string') return null
  if (!target.startsWith(SELF_SERVICE_PREFIX)) return null
  if (target.includes('\\')) return null

  // A path the browser cannot parse is not a path: control characters are how one string is made
  // to look like another in a log or a header.
  for (const character of target) {
    const code = character.codePointAt(0)
    if (code < 0x20 || code === 0x7f) return null
  }

  // `/employee/../admin` starts with the prefix and still lands in the administration area, because
  // the browser resolves the traversal before it navigates. A segment that moves the path is refused.
  for (const segment of target.split('/')) {
    if (segment === '.' || segment === '..') return null
  }

  return target
}

export function formatReceivedAt(value) {
  if (typeof value !== 'string' || value === '') return null

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return null

  return parsed.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** One notification, as a screen shows it. */
export function describeNotification(row) {
  const category = categoryOf(row.code)

  return {
    key: row.id,
    title: row.title,
    // The API names the message `message`; `body` is accepted too so a screen does not silently
    // render an empty paragraph if the field is ever renamed on one side only.
    body: typeof row.message === 'string' ? row.message : (row.body ?? ''),
    code: row.code,
    category,
    categoryLabel: NOTIFICATION_CATEGORY_LABELS[category],
    channelLabel: NOTIFICATION_CHANNEL_LABELS[row.channel] ?? null,
    isRead: row.isRead === true,
    receivedOn: formatReceivedAt(row.createdAt),
    target: safeTarget(row.target),
  }
}

/**
 * A page of notifications.
 *
 * `unread` counts the whole page, not the filtered view: the badge on a screen is about the inbox,
 * and a filtered page is not the inbox.
 */
export function describeNotifications(data) {
  const rows = Array.isArray(data?.notifications) ? data.notifications.map(describeNotification) : []
  const pagination = data?.pagination ?? {}

  const page = Number.isInteger(pagination.page) ? pagination.page : 1
  const totalPages = Number.isInteger(pagination.totalPages) ? pagination.totalPages : 1

  return {
    rows,
    isEmpty: rows.length === 0,
    unreadOnPage: rows.filter((row) => !row.isRead).length,
    pagination: {
      page,
      label: rows.length === 0 ? null : `Page ${page} of ${totalPages}`,
      hasNextPage: pagination.hasNextPage === true,
      hasPreviousPage: pagination.hasPreviousPage === true,
    },
  }
}

/** The unread badge text: no badge at zero, and a cap so a long backlog stays a badge. */
export function unreadBadge(count) {
  if (!Number.isInteger(count) || count <= 0) return null
  return count > 99 ? '99+' : String(count)
}

/**
 * How a count is stated in prose.
 *
 * @param {number} count
 * @returns {string} e.g. "3 unread notifications", "1 unread notification", "Nothing unread"
 */
export function describeUnread(count) {
  if (!Number.isInteger(count) || count <= 0) return 'Nothing unread'
  return count === 1 ? '1 unread notification' : `${count} unread notifications`
}
