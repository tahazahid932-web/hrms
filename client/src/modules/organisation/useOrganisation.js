import { fetchOrganisation } from '../../api/organisation.js'
import { useResource } from '../../hooks/useResource.js'

/**
 * The organisation record, for the screens that need to know it exists.
 *
 * One row, so there is no list, no filter and nothing to page. A deployment with no organisation
 * configured answers `404`, which the resource state reports as an empty read: the profile screen
 * turns that into "not set up yet" instead of an error, because it is not a fault.
 *
 * The key is `organisation`, and every write to the record bumps it, so a saved change reloads this
 * hook's consumers without a second mechanism.
 */
export function useOrganisation() {
  return useResource('organisation', ({ signal }) => fetchOrganisation({ signal }))
}

export default useOrganisation
