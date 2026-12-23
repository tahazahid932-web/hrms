import { CAPABILITY_STATUS, can } from './capabilities.js'
import { PERMISSIONS } from '../auth/permissions.js'
import { ESS_ROUTES } from '../ess/paths.js'
import { ATTENDANCE_ROUTES } from '../modules/attendance/paths.js'
import { SCHEDULE_ROUTES } from '../modules/schedule/paths.js'

/**
 * The navigation registry.
 *
 * One list describes every destination the interface offers, and the sidebar is a view of it. The
 * shell knows nothing about employees, leave or attendance: it renders whatever groups this module
 * returns for the session it was given.
 *
 * Two rules keep the sidebar honest:
 *
 * 1. **Only a demonstrated permission draws an item.** `capabilities.can()` answers `undefined`
 *    when the session carries no permission list, and `visible` below treats that as "not now".
 * 2. **An item without a screen is not an item.** Areas whose backend does not exist yet are
 *    recorded with `state: 'planned'` and no `path`. They are never rendered, so the sidebar cannot
 *    offer a link that leads to a placeholder. Turning one on is a two-line change: add the route,
 *    set `state: 'ready'` and give it a path.
 *
 * Ownership is not a permission: employee self-service is reachable by anybody who owns an
 * employee record, whatever their role, so those items carry `permission: null` and are gated by
 * `requiresEmployeeRecord` on their group.
 */

/** Where an item is in its life. Only `ready` items are rendered. */
export const ITEM_STATE = Object.freeze({
  READY: 'ready',
  PLANNED: 'planned',
})

/**
 * @typedef {object} NavItem
 * @property {string} id
 * @property {string} label
 * @property {string} icon an `Icon` name
 * @property {string|null} path a real route, or `null` while planned
 * @property {string|null} permission a code from `auth/permissions.js`, or `null` for ownership
 * @property {string} state `ready` renders; `planned` is recorded but hidden
 * @property {string} [description] one line, used by search results and tooltips
 */

export const NAV_GROUPS = Object.freeze([
  {
    id: 'overview',
    label: 'Overview',
    requiresEmployeeRecord: false,
    items: [
      {
        id: 'dashboard',
        label: 'Dashboard',
        icon: 'dashboard',
        path: '/admin/dashboard',
        permission: null,
        state: ITEM_STATE.READY,
        description: 'What needs your attention, and the areas your account can reach.',
      },
    ],
  },
  {
    id: 'workspace',
    label: 'My workspace',
    requiresEmployeeRecord: true,
    items: [
      {
        id: 'my-dashboard',
        label: 'Overview',
        icon: 'dashboard',
        path: ESS_ROUTES.DASHBOARD,
        permission: null,
        state: ITEM_STATE.READY,
        description: 'Your own employment context and today’s attendance.',
      },
      {
        id: 'my-attendance',
        label: 'My attendance',
        icon: 'attendance',
        path: ESS_ROUTES.ATTENDANCE,
        permission: null,
        state: ITEM_STATE.READY,
        description: 'Check in and out, and read your own attendance history.',
      },
      {
        id: 'my-schedule',
        label: 'My schedule',
        icon: 'meetings',
        path: ESS_ROUTES.SCHEDULE,
        permission: null,
        state: ITEM_STATE.READY,
        description: 'Your shift, working days and the holidays that apply to you.',
      },
      {
        id: 'my-requests',
        label: 'My requests',
        icon: 'leave',
        path: ESS_ROUTES.REQUESTS,
        permission: null,
        state: ITEM_STATE.READY,
        description: 'Your leave applications and attendance corrections in one list.',
      },
      {
        id: 'my-corrections',
        label: 'Corrections',
        icon: 'attendance',
        path: ESS_ROUTES.CORRECTIONS,
        permission: null,
        state: ITEM_STATE.READY,
        description: 'Ask for a wrong punch to be corrected.',
      },
      {
        id: 'my-documents',
        label: 'My documents',
        icon: 'training',
        path: ESS_ROUTES.DOCUMENTS,
        permission: null,
        state: ITEM_STATE.READY,
        description: 'The documents on file for you, with their expiry dates.',
      },
      {
        id: 'my-profile',
        label: 'My profile',
        icon: 'employees',
        path: ESS_ROUTES.PROFILE,
        permission: null,
        state: ITEM_STATE.READY,
        description: 'Your own employee record, read-only.',
      },
      {
        id: 'my-profile-changes',
        label: 'Change requests',
        icon: 'performance',
        path: ESS_ROUTES.PROFILE_CHANGES,
        permission: null,
        state: ITEM_STATE.READY,
        description: 'Ask Human Resources to change a contact detail or an address.',
      },
      {
        id: 'my-cancellations',
        label: 'Cancellations',
        icon: 'grievances',
        path: ESS_ROUTES.LEAVE_CANCELLATIONS,
        permission: null,
        state: ITEM_STATE.READY,
        description: 'Ask Human Resources to cancel an approved leave.',
      },
      {
        id: 'my-notifications',
        label: 'Notifications',
        icon: 'bell',
        path: ESS_ROUTES.NOTIFICATIONS,
        permission: null,
        state: ITEM_STATE.READY,
        description: 'Decisions on your requests and changes to your record.',
      },
    ],
  },
  {
    id: 'people',
    label: 'People',
    requiresEmployeeRecord: false,
    items: [
      {
        id: 'employees',
        label: 'Employees',
        icon: 'employees',
        path: '/employees',
        permission: PERMISSIONS.EMPLOYEE.READ,
        state: ITEM_STATE.READY,
        description: 'The employee directory and every employee record.',
      },
      {
        id: 'profile-changes',
        label: 'Profile changes',
        icon: 'performance',
        path: '/people/profile-changes',
        permission: PERMISSIONS.EMPLOYEE.UPDATE,
        state: ITEM_STATE.PLANNED,
        description: 'Review the changes employees have asked for.',
      },
      {
        id: 'cancellations',
        label: 'Leave cancellations',
        icon: 'grievances',
        path: '/leave/cancellations',
        permission: PERMISSIONS.LEAVE.UPDATE,
        state: ITEM_STATE.PLANNED,
        description: 'Decide requests to cancel an approved leave.',
      },
    ],
  },
  {
    id: 'organisation',
    label: 'Organisation',
    requiresEmployeeRecord: false,
    items: [
      {
        id: 'branches',
        label: 'Branches',
        icon: 'office',
        path: '/organisation/branches',
        permission: PERMISSIONS.BRANCH.READ,
        state: ITEM_STATE.READY,
        description: 'The branches the organisation runs from, and their timezones.',
      },
      {
        id: 'locations',
        label: 'Locations',
        icon: 'facilities',
        path: '/organisation/locations',
        permission: PERMISSIONS.LOCATION.READ,
        state: ITEM_STATE.READY,
        description: 'The physical hierarchy inside each branch.',
      },
      {
        id: 'departments',
        label: 'Departments',
        icon: 'workforce',
        path: '/organisation/departments',
        permission: PERMISSIONS.DEPARTMENT.READ,
        state: ITEM_STATE.READY,
        description: 'The department tree, including cost centres.',
      },
      {
        id: 'designations',
        label: 'Designations',
        icon: 'recruitment',
        path: '/organisation/designations',
        permission: PERMISSIONS.DESIGNATION.READ,
        state: ITEM_STATE.READY,
        description: 'Job titles and their grades.',
      },
      {
        id: 'positions',
        label: 'Positions',
        icon: 'assets',
        path: '/organisation/positions',
        permission: PERMISSIONS.POSITION.READ,
        state: ITEM_STATE.READY,
        description: 'Approved positions, and who reports to whom.',
      },
    ],
  },
  {
    id: 'time',
    label: 'Time and attendance',
    requiresEmployeeRecord: false,
    items: [
      {
        id: 'attendance-records',
        label: 'Attendance',
        icon: 'attendance',
        path: ATTENDANCE_ROUTES.RECORDS,
        permission: PERMISSIONS.ATTENDANCE.READ,
        state: ITEM_STATE.READY,
        description: 'Every attendance record in your scope, with the punches and the status.',
      },
      {
        id: 'attendance-report',
        label: 'Attendance report',
        icon: 'reports',
        path: ATTENDANCE_ROUTES.SUMMARY,
        permission: PERMISSIONS.ATTENDANCE.READ,
        state: ITEM_STATE.READY,
        description: 'Attendance over a window, and the absence run that writes it.',
      },
      {
        id: 'attendance-corrections',
        label: 'Corrections',
        icon: 'inbox',
        path: ATTENDANCE_ROUTES.CORRECTIONS,
        permission: PERMISSIONS.ATTENDANCE.READ,
        state: ITEM_STATE.READY,
        description: 'Correction requests waiting on a decision.',
      },
      {
        id: 'schedule-setup',
        label: 'Schedule setup',
        icon: 'grid',
        path: SCHEDULE_ROUTES.OVERVIEW,
        permission: PERMISSIONS.SCHEDULE.SHIFT_READ,
        state: ITEM_STATE.READY,
        description: 'What the configuration says: shifts, patterns, the day view and the holidays ahead.',
      },
      {
        id: 'shifts',
        label: 'Shifts',
        icon: 'workforce',
        path: SCHEDULE_ROUTES.SHIFTS,
        permission: PERMISSIONS.SCHEDULE.SHIFT_READ,
        state: ITEM_STATE.READY,
        description: 'Shift definitions and their break rules.',
      },
      {
        id: 'work-schedules',
        label: 'Work schedules',
        icon: 'meetings',
        path: SCHEDULE_ROUTES.WORK_SCHEDULES,
        permission: PERMISSIONS.SCHEDULE.SHIFT_READ,
        state: ITEM_STATE.READY,
        description: 'The weekly pattern each employee follows.',
      },
      {
        id: 'schedule-assignments',
        label: 'Schedule assignments',
        icon: 'user',
        path: SCHEDULE_ROUTES.ASSIGNMENTS,
        permission: PERMISSIONS.SCHEDULE.SHIFT_READ,
        state: ITEM_STATE.READY,
        description: 'Which pattern one employee follows, from which day.',
      },
      {
        id: 'holidays',
        label: 'Holidays',
        icon: 'announcements',
        path: SCHEDULE_ROUTES.HOLIDAYS,
        permission: PERMISSIONS.SCHEDULE.SHIFT_READ,
        state: ITEM_STATE.READY,
        description: 'Public and company holidays by branch.',
      },
    ],
  },
  {
    id: 'leave',
    label: 'Leave administration',
    requiresEmployeeRecord: false,
    items: [
      {
        id: 'leave-requests',
        label: 'Requests',
        icon: 'leave',
        path: '/leave/requests',
        permission: PERMISSIONS.LEAVE.READ,
        state: ITEM_STATE.PLANNED,
        description: 'Every leave application in your scope.',
      },
      {
        id: 'leave-queue',
        label: 'Approval queue',
        icon: 'performance',
        path: '/leave/queue',
        permission: PERMISSIONS.LEAVE.APPROVE,
        state: ITEM_STATE.PLANNED,
        description: 'Decide the leave applications waiting on you.',
      },
      {
        id: 'leave-balances',
        label: 'Balances',
        icon: 'payroll',
        path: '/leave/balances',
        permission: PERMISSIONS.LEAVE.BALANCE_READ,
        state: ITEM_STATE.PLANNED,
        description: 'Entitlement, taken and available days per employee.',
      },
      {
        id: 'leave-configuration',
        label: 'Types and policies',
        icon: 'reports',
        path: '/leave/types',
        permission: PERMISSIONS.LEAVE.TYPE_UPDATE,
        state: ITEM_STATE.PLANNED,
        description: 'Leave types, policies and accrual rules.',
      },
    ],
  },
])

/**
 * Whether an item's route matches the current path.
 *
 * Exact match, or a child path on a segment boundary, so `/employee/requests/leave/abc` keeps
 * "My requests" active while `/employee/requests-archive` does not.
 *
 * @param {string} pathname
 * @param {{ path?: string|null }} item
 */
export function isItemActive(pathname, item) {
  const path = item?.path
  if (typeof path !== 'string' || path === '') return false
  if (typeof pathname !== 'string') return false
  if (pathname === path) return true
  return pathname.startsWith(`${path}/`)
}

/**
 * The navigation a session may see.
 *
 * @param {object} input
 * @param {{ status: string, permissions: string[] }} input.capabilities
 * @param {boolean|undefined} input.hasEmployeeRecord `undefined` while the answer is unknown
 * @param {boolean} [input.includePlanned] dev-only preview of the modules still being built
 * @returns {Array<{ id: string, label: string, items: NavItem[] }>}
 */
export function resolveNavigation({ capabilities, hasEmployeeRecord, includePlanned = false }) {
  const anonymous = capabilities?.status === CAPABILITY_STATUS.ANONYMOUS

  return NAV_GROUPS.map((group) => {
    if (anonymous) return { id: group.id, label: group.label, items: [] }

    if (group.requiresEmployeeRecord === true && hasEmployeeRecord !== true) {
      return { id: group.id, label: group.label, items: [] }
    }

    const items = group.items.filter((item) => {
      // Permission first: a dev-only preview of the registry must not draw an item the session
      // cannot reach either, or the preview would lie about the same thing the product does not.
      if (item.permission !== null && can(capabilities, item.permission) !== true) return false
      return item.state === ITEM_STATE.READY || includePlanned === true
    })

    return { id: group.id, label: group.label, items }
  }).filter((group) => group.items.length > 0)
}

/** Every ready item, flattened. Useful for "where can this account go" questions. */
export function readyItems() {
  return NAV_GROUPS.flatMap((group) => group.items.filter((item) => item.state === ITEM_STATE.READY))
}

/** Every item, ready or planned. Used by the registry's own tests and the dev gallery. */
export function allItems() {
  return NAV_GROUPS.flatMap((group) => group.items)
}

/** Items recorded but not yet reachable, with the reason. */
export function plannedItems() {
  return allItems().filter((item) => item.state === ITEM_STATE.PLANNED)
}

/**
 * The first destination an account can actually use.
 *
 * The dashboard is open to every signed-in account, so it is the fallback. This is navigation
 * convenience, not authorisation: every screen still checks authority on the server.
 */
export function defaultDestination() {
  const dashboard = readyItems().find((item) => item.id === 'dashboard')
  return dashboard?.path ?? '/'
}

export default {
  ITEM_STATE,
  NAV_GROUPS,
  allItems,
  defaultDestination,
  isItemActive,
  plannedItems,
  readyItems,
  resolveNavigation,
}
