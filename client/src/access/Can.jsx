import { usePermissions } from '../hooks/usePermissions.js'

/**
 * Draw something only when the account demonstrably holds the permission.
 *
 * `permission` may be a string or an array (all of them are required). The fallback is rendered for
 * `false` **and** for `undefined`: a build without capability data must not show a control the
 * account may not be allowed to use, and it must not claim the account lacks the right either. That
 * is why the fallback defaults to nothing at all.
 *
 * This is not a security control. The API checks every request; this component decides what to draw.
 */
export function Can({ permission, fallback = null, children }) {
  const { canAll, can } = usePermissions()

  const allowed = Array.isArray(permission) ? canAll(permission) === true : can(permission) === true

  return allowed === true ? children : fallback
}

export default Can
