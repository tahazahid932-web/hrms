import { useCallback, useMemo } from 'react'
import { can, canAll, canAny } from '../access/capabilities.js'
import { useCapabilities } from './useCapabilities.js'

/**
 * The question a screen actually asks: "may I draw this?"
 *
 * `can` answers `true`, `false` or `undefined`, and the three states are kept apart all the way to
 * the component: a button hidden because the user lacks a right is not the same as a button hidden
 * because the build cannot tell. `permitted` collapses `undefined` to `false` for the common case
 * where a control should simply not be drawn.
 */
export function usePermissions() {
  const { capabilities, capabilityStatus } = useCapabilities()

  const has = useCallback((permission) => can(capabilities, permission), [capabilities])
  const hasAll = useCallback((permissions) => canAll(capabilities, permissions), [capabilities])
  const hasAny = useCallback((permissions) => canAny(capabilities, permissions), [capabilities])

  return useMemo(
    () => ({
      status: capabilityStatus,
      can: has,
      canAll: hasAll,
      canAny: hasAny,
      permitted: (permission) => has(permission) === true,
      isUnknown: capabilityStatus === 'unknown',
    }),
    [capabilityStatus, has, hasAll, hasAny],
  )
}

export default usePermissions
