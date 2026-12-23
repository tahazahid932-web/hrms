import HolidaysPage from '../../modules/schedule/HolidaysPage.jsx'
import ScheduleAssignmentsPage from '../../modules/schedule/ScheduleAssignmentsPage.jsx'
import ScheduleOverviewPage from '../../modules/schedule/ScheduleOverviewPage.jsx'
import ShiftsPage from '../../modules/schedule/ShiftsPage.jsx'
import WorkSchedulePage from '../../modules/schedule/WorkSchedulePage.jsx'
import WorkSchedulesPage from '../../modules/schedule/WorkSchedulesPage.jsx'
import { SCHEDULE_ROUTES } from '../../modules/schedule/paths.js'

/**
 * Schedule configuration.
 *
 * Six destinations: the overview, shifts, patterns, one pattern, holidays, and the per-employee
 * assignments. The paths come from `SCHEDULE_ROUTES`, so the router and the navigation registry cannot
 * disagree about where a screen lives.
 *
 * Two route shapes need a word:
 *
 * - `/schedule/work-schedules/:scheduleId` sits beside the literal list. React Router ranks a static
 *   segment above a dynamic one, and the declarations below put the literal first as well.
 * - `/schedule/assignments` takes its employee as `?employeeId=`, because the API's only assignment
 *   read is per employee and there is no identifier for "the assignment screen". Without the
 *   parameter it is a picker, which is the same screen asking who.
 *
 * Nothing here decides authority. The API answers `403` for an account without the code a request
 * needs, and `404` for an employee outside the caller's scope, whatever the browser shows.
 */
export const scheduleRoutes = [
  {
    path: SCHEDULE_ROUTES.OVERVIEW,
    element: <ScheduleOverviewPage />,
    handle: {
      title: 'Schedule configuration',
      badge: 'Configuration',
      description: 'Shifts, the weekly patterns built from them, the holidays that interrupt a week, and who follows which pattern.',
      breadcrumbs: [{ label: 'Schedule' }],
    },
  },
  {
    path: SCHEDULE_ROUTES.SHIFTS,
    element: <ShiftsPage />,
    handle: {
      title: 'Shifts',
      description: 'The windows attendance measures a day against: lateness, an early departure and a half day.',
      breadcrumbs: [{ label: 'Schedule', to: SCHEDULE_ROUTES.OVERVIEW }, { label: 'Shifts' }],
    },
  },
  {
    path: SCHEDULE_ROUTES.WORK_SCHEDULES,
    element: <WorkSchedulesPage />,
    handle: {
      title: 'Work schedules',
      description: 'Weekly patterns: the shift each weekday follows, or nothing for a day off.',
      breadcrumbs: [{ label: 'Schedule', to: SCHEDULE_ROUTES.OVERVIEW }, { label: 'Work schedules' }],
    },
  },
  {
    path: SCHEDULE_ROUTES.WORK_SCHEDULE_DETAIL,
    element: <WorkSchedulePage />,
    handle: {
      title: 'Work schedule',
      description: 'One weekly pattern in full: each weekday, its window, and what the week comes to.',
      breadcrumbs: [
        { label: 'Schedule', to: SCHEDULE_ROUTES.OVERVIEW },
        { label: 'Work schedules', to: SCHEDULE_ROUTES.WORK_SCHEDULES },
        { label: 'Pattern' },
      ],
    },
  },
  {
    path: SCHEDULE_ROUTES.HOLIDAYS,
    element: <HolidaysPage />,
    handle: {
      title: 'Holidays',
      description: 'Dates the organisation does not work, by branch and by type.',
      breadcrumbs: [{ label: 'Schedule', to: SCHEDULE_ROUTES.OVERVIEW }, { label: 'Holidays' }],
    },
  },
  {
    path: SCHEDULE_ROUTES.ASSIGNMENTS,
    element: <ScheduleAssignmentsPage />,
    handle: {
      title: 'Schedule assignments',
      description: 'Which pattern one employee follows, from which day, and the two writes that change it.',
      breadcrumbs: [{ label: 'Schedule', to: SCHEDULE_ROUTES.OVERVIEW }, { label: 'Assignments' }],
    },
  },
]

export default scheduleRoutes
