/**
 * A debouncer, with the clock left to the caller.
 *
 * A search box that writes to the URL on every keystroke puts one history entry per character in the
 * browser's back stack and one request per character on the wire. Waiting for a pause fixes both, and
 * the waiting is the only interesting part — which is exactly the part a test cannot reach if the
 * module calls `setTimeout` itself.
 *
 * So the timer functions are injected. Production passes nothing and gets the real clock; a test
 * passes a scheduler it drives by hand and asserts the whole sequence without sleeping.
 *
 * @param {{
 *   delay?: number,
 *   onFire: (value: unknown) => void,
 *   schedule?: (fire: () => void, delay: number) => unknown,
 *   cancel?: (handle: unknown) => void,
 * }} options
 */
export function createDebouncer({
  delay = 300,
  onFire,
  schedule = (fire, wait) => setTimeout(fire, wait),
  cancel = (handle) => clearTimeout(handle),
} = {}) {
  if (typeof onFire !== 'function') throw new TypeError('createDebouncer needs an onFire function')

  let handle = null
  let pendingValue
  let hasPending = false

  function clear() {
    if (handle !== null) cancel(handle)
    handle = null
  }

  function fire() {
    if (!hasPending) return
    const value = pendingValue
    hasPending = false
    pendingValue = undefined
    handle = null
    onFire(value)
  }

  return {
    /** Take a new value and restart the wait. The last value wins. */
    push(value) {
      pendingValue = value
      hasPending = true
      clear()
      handle = schedule(fire, delay)
    },

    /** Fire now, if anything is waiting. For Enter and for blur. */
    flush() {
      clear()
      fire()
    },

    /** Drop the waiting value. For unmount: nothing should fire after it. */
    cancel() {
      clear()
      hasPending = false
      pendingValue = undefined
    },

    get pending() {
      return hasPending
    },
  }
}

export default createDebouncer
