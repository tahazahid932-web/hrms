import ProfileChangeRequestsPage from '../../modules/people/ProfileChangeRequestsPage.jsx'
import { PEOPLE_ROUTES } from '../../modules/people/paths.js'

/**
 * The people review surface.
 *
 * One destination: the queue of profile changes employees have asked for. It sits under `/people`
 * rather than `/employees` because the employee directory is a different module with a different
 * read, and the self-service side of this workflow lives under `/employee` — three surfaces, three
 * prefixes, no overlap a reader has to guess at.
 *
 * Nothing here decides authority: the route table is a list of destinations, not a permission list.
 * The API answers `403` for a caller without `employee.update`, whatever the browser shows.
 */
export const peopleRoutes = [
  {
    path: PEOPLE_ROUTES.PROFILE_CHANGES,
    element: <ProfileChangeRequestsPage />,
    handle: {
      title: 'Profile changes',
      badge: 'People',
      description: 'The changes employees have asked for on their own record, and the decision on each.',
      breadcrumbs: [{ label: 'People' }, { label: 'Profile changes' }],
    },
  },
]

export default peopleRoutes
