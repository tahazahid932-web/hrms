import { useMemo } from 'react'
import { resolveNavigation } from '../../access/navigation.js'
import { useAuth } from '../../hooks/useAuth.js'
import { useCapabilities } from '../../hooks/useCapabilities.js'
import { describeDashboard, quickLinks } from './viewModel.js'

/**
 * What every role dashboard needs before it draws anything.
 *
 * The six dashboards differ in what they say; they do not differ in where their facts come from. This
 * hook collects the three session reads once — the identity payload, the capability description and
 * the employee-record answer — resolves the navigation for this session, and returns the model the
 * panels print plus a `links(ids)` helper that orders the destinations the way one dashboard wants.
 *
 * It deliberately holds no data of its own: the live numbers come from `GET /dashboard/summary`
 * through `SummaryPanel`, which stays the single source of dashboard counts. This hook is the glue
 * around the session, not a second cache.
 */
export function useDashboardModel() {
  const { user } = useAuth()
  const { capabilities, employee, hasEmployeeRecord } = useCapabilities()

  const groups = useMemo(
    () => resolveNavigation({ capabilities, hasEmployeeRecord }),
    [capabilities, hasEmployeeRecord],
  )

  const model = useMemo(
    () => describeDashboard({ user, employee, capabilities, groups }),
    [capabilities, employee, groups, user],
  )

  const links = useMemo(
    () => (ids) => quickLinks(groups, ids),
    [groups],
  )

  return { user, capabilities, employee, hasEmployeeRecord, groups, model, links }
}

export default useDashboardModel
