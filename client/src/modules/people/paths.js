/**
 * The people module's routes.
 *
 * One destination today: the review queue for the changes employees have asked for on their own
 * record. The employee directory next to it (`/employees`) belongs to the employee module, and the
 * self-service views live under `/employee`; this prefix is the review side of the same workflow,
 * which is why it is `/people` and not `/employees`.
 */

export const PEOPLE_ROUTES = Object.freeze({
  PROFILE_CHANGES: '/people/profile-changes',
})

export const PEOPLE_PREFIX = '/people'

/** True for a path inside the people review surface. */
export function isPeoplePath(pathname) {
  return (
    typeof pathname === 'string' &&
    (pathname === PEOPLE_PREFIX || pathname.startsWith(`${PEOPLE_PREFIX}/`))
  )
}

export default PEOPLE_ROUTES
