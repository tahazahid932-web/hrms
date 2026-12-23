/**
 * Keyboard and dismissal rules for a modal dialog, as functions.
 *
 * A dialog has to answer four questions, and all four are decisions rather than markup:
 * where focus starts, how Tab and Shift+Tab stay inside, when Escape closes, and whether closing is
 * allowed at all while a request is in flight. Keeping them here means they are tested without a
 * browser, and every dialog in the product behaves the same way.
 */

/** Elements that can hold focus inside a dialog. */
export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/**
 * Wrap an index into range. `-1` (nothing focused yet) moves to the first or last element
 * depending on direction, which is what Tab from outside a dialog must do.
 */
export function wrapIndex(current, count, delta = 1) {
  if (count <= 0) return -1
  const from = current < 0 ? (delta > 0 ? -1 : count) : current
  return (from + delta + count) % count
}

/**
 * Where Tab or Shift+Tab goes next.
 *
 * @param {{ count: number, current: number, shift?: boolean }} input
 * @returns {number} the index to focus, or -1 when there is nothing to focus
 */
export function nextFocusIndex({ count, current, shift = false }) {
  return wrapIndex(current, count, shift ? -1 : 1)
}

/**
 * Where focus goes when the dialog opens: an element marked for it, otherwise the first one, which
 * is usually the close button or the first field.
 */
export function initialFocusIndex({ count, autofocusIndex = -1 }) {
  if (count <= 0) return -1
  if (autofocusIndex >= 0 && autofocusIndex < count) return autofocusIndex
  return 0
}

/** Escape closes a dismissible dialog, and never interrupts a request. */
export function shouldCloseOnKey(key, { dismissible = true, busy = false } = {}) {
  if (key !== 'Escape') return false
  if (dismissible !== true) return false
  return busy !== true
}

/** Whether a dismissal (Escape, overlay click, close button) may happen right now. */
export function canDismiss({ dismissible = true, busy = false } = {}) {
  return dismissible === true && busy !== true
}

/**
 * Focus return target after closing: the element that opened the dialog, when it is still in the
 * document. A trigger that vanished (a row that was deleted) leaves the caller to pick a fallback.
 */
export function focusReturnTarget(previousActiveElement, documentRef) {
  const doc = documentRef ?? (typeof document === 'undefined' ? null : document)
  const body = doc?.body ?? null
  const element = previousActiveElement ?? null

  if (element === null || element === body) return null
  if (typeof element.isConnected === 'boolean' && element.isConnected === false) return null
  if (typeof element.focus !== 'function') return null
  return element
}
