/**
 * Which reads a write made stale.
 *
 * A mutation and the lists it invalidates must not know about each other. The write says what it
 * changed (`employees`), the read says what it is showing (`employees:detail:<id>`), and this small
 * registry connects the two names. Without it there are only two options, and both are wrong: leave
 * the list showing pre-write data until a reload, or re-fetch everything after every save.
 *
 * Keys are hierarchical by `:` — bumping `employees` invalidates `employees` and every
 * `employees:…` below it. `*` subscribes to everything.
 *
 * A listener is a cache refresh, never a business action: one that throws must not turn a
 * successful write into a failed one, so its exception is swallowed and the other listeners still
 * run. That is the only place in this module where an error is ignored, and it is why.
 */

const ALL = '*'

/** True when a bump of `bumped` should reload a reader subscribed to `subscribed`. */
export function invalidates(subscribed, bumped) {
  if (subscribed === ALL) return true
  if (subscribed === bumped) return true
  return subscribed.startsWith(`${bumped}:`)
}

export function createInvalidationRegistry() {
  const versions = new Map()
  const listeners = new Map()

  function notify(key) {
    for (const [subscribed, group] of listeners) {
      if (!invalidates(subscribed, key)) continue
      for (const listener of [...group]) {
        try {
          listener(key)
        } catch {
          // See the module comment: a refresh that fails is not a write that failed.
        }
      }
    }
  }

  return {
    /** Record that the given resources changed, and tell whoever is showing them. */
    bump(...keys) {
      for (const key of keys) {
        if (typeof key !== 'string' || key === '') continue
        versions.set(key, (versions.get(key) ?? 0) + 1)
        notify(key)
      }
    },

    /** The number of bumps since the module loaded; used as a reload counter by readers. */
    version(key) {
      return versions.get(key) ?? 0
    },

    /**
     * Listen for a bump that affects `key`.
     *
     * @param {string} key a resource name, a `resource:…` path, or `*`
     * @param {() => void} listener
     * @returns {() => void} unsubscribe
     */
    subscribe(key, listener) {
      if (typeof key !== 'string' || key === '' || typeof listener !== 'function') return () => {}

      const group = listeners.get(key) ?? new Set()
      group.add(listener)
      listeners.set(key, group)

      return () => {
        group.delete(listener)
        if (group.size === 0) listeners.delete(key)
      }
    },

    /** Forget every version and listener. For tests and for a session that ended. */
    reset() {
      versions.clear()
      listeners.clear()
    },
  }
}

/** The registry the application uses. One instance, imported by the hooks. */
export const resourceInvalidation = createInvalidationRegistry()

export default resourceInvalidation
