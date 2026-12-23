/**
 * The toast queue.
 *
 * A toast confirms something the server actually did, or reports a failure that has no field to
 * belong to. It is never used for validation errors (those sit beside their field) and never for
 * something that has not happened yet.
 *
 * The rules are here as pure functions so they can be tested without timers or a DOM:
 * at most four at a time, newest at the end, duplicates of the same message and tone collapsed,
 * and errors that stay until dismissed.
 */

export const TOAST_TONES = Object.freeze(['success', 'info', 'warning', 'danger'])

export const MAX_TOASTS = 4

/** How long a tone stays on screen. `null` means "until dismissed". */
export const TOAST_DURATIONS = Object.freeze({
  success: 5000,
  info: 6000,
  warning: 8000,
  danger: null,
})

let sequence = 0

/** A monotonic id, so two identical messages in the same tick are still distinct rows. */
export function nextToastId(prefix = 'toast') {
  sequence += 1
  return `${prefix}-${sequence}`
}

/** Reset the sequence. Tests use it; nothing in the product needs to. */
export function resetToastSequence() {
  sequence = 0
}

/**
 * Build a toast from what a caller has: a tone and a message.
 *
 * @param {{ tone?: string, message: string, title?: string, duration?: number|null, id?: string }} input
 */
export function createToast({ tone = 'info', message, title = '', duration, id } = {}) {
  const safeTone = TOAST_TONES.includes(tone) ? tone : 'info'
  const text = typeof message === 'string' ? message.trim() : ''

  return {
    id: typeof id === 'string' && id !== '' ? id : nextToastId(),
    tone: safeTone,
    message: text,
    title: typeof title === 'string' ? title : '',
    duration: duration === undefined ? TOAST_DURATIONS[safeTone] : duration,
  }
}

/**
 * Add a toast to a queue, newest last.
 *
 * A second identical message (same tone and text) replaces the first rather than stacking: repeating
 * "Saved" four times tells the user nothing the first one did not.
 *
 * @param {Array<object>} queue
 * @param {object} toast
 * @param {{ max?: number }} [options]
 */
export function pushToast(queue, toast, { max = MAX_TOASTS } = {}) {
  if (toast === null || toast === undefined) return queue

  const withoutDuplicate = queue.filter(
    (entry) => !(entry.tone === toast.tone && entry.message === toast.message),
  )
  const next = [...withoutDuplicate, toast]

  return next.length > max ? next.slice(next.length - max) : next
}

/** Remove one toast. An unknown id leaves the queue untouched. */
export function dismissToast(queue, id) {
  return queue.filter((entry) => entry.id !== id)
}

/** Remove every toast of a tone, for example clearing stale errors after a successful retry. */
export function dismissTone(queue, tone) {
  return queue.filter((entry) => entry.tone !== tone)
}
