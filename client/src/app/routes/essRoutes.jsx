import EmployeeAttendancePage from '../../modules/ess/EmployeeAttendancePage.jsx'
import EmployeeCorrectionsPage from '../../modules/ess/EmployeeCorrectionsPage.jsx'
import EmployeeDashboard from '../../modules/dashboard/EmployeeDashboard.jsx'
import EmployeeProfilePage from '../../modules/ess/EmployeeProfilePage.jsx'
import EmployeeSchedulePage from '../../modules/ess/EmployeeSchedulePage.jsx'
import LeaveCancellationPage from '../../modules/ess/LeaveCancellationPage.jsx'
import MyDocumentsPage from '../../modules/ess/MyDocumentsPage.jsx'
import MyRequestDetailPage from '../../modules/ess/MyRequestDetailPage.jsx'
import MyRequestsPage from '../../modules/ess/MyRequestsPage.jsx'
import NotificationsPage from '../../modules/ess/NotificationsPage.jsx'
import ProfileChangeRequestsPage from '../../modules/ess/ProfileChangeRequestsPage.jsx'
import { ESS_ROUTES } from '../../ess/paths.js'

/**
 * Employee self-service.
 *
 * Every path and every behaviour is unchanged (D-F10): these are the eleven screens users already
 * work in, and this phase is not the redesign phase. Their handles are copied as they were, because
 * the shell renders the page title, description and breadcrumbs from them.
 */
export const essRoutes = [
  {
    path: ESS_ROUTES.DASHBOARD,
    element: <EmployeeDashboard />,
    handle: {
      title: 'Employee Dashboard',
      badge: 'Employee',
      description: "Your own employment context, today's attendance and your self-service pages.",
      breadcrumbs: [{ label: 'Employee self-service' }, { label: 'Dashboard' }],
    },
  },
  {
    path: ESS_ROUTES.ATTENDANCE,
    element: <EmployeeAttendancePage />,
    handle: {
      title: 'My attendance',
      badge: 'Employee',
      description: 'Check in and out, and read your own attendance history.',
      breadcrumbs: [{ label: 'Employee self-service' }, { label: 'My attendance' }],
    },
  },
  {
    path: ESS_ROUTES.SCHEDULE,
    element: <EmployeeSchedulePage />,
    handle: {
      title: 'My schedule',
      badge: 'Employee',
      description: 'Your assigned shift, working days, upcoming days and holidays.',
      breadcrumbs: [{ label: 'Employee self-service' }, { label: 'My schedule' }],
    },
  },
  {
    path: ESS_ROUTES.CORRECTIONS,
    element: <EmployeeCorrectionsPage />,
    handle: {
      title: 'Attendance corrections',
      badge: 'Employee',
      description: 'Request a correction to your own attendance and follow its progress.',
      breadcrumbs: [{ label: 'Employee self-service' }, { label: 'Attendance corrections' }],
    },
  },
  {
    path: ESS_ROUTES.REQUESTS,
    element: <MyRequestsPage />,
    handle: {
      title: 'My requests',
      badge: 'Employee',
      description: 'Your leave applications and attendance corrections in one list.',
      breadcrumbs: [{ label: 'Employee self-service' }, { label: 'My requests' }],
    },
  },
  {
    // The two segments are the key the list returned — a request type and its id — not an
    // employee identifier. The API answers 404 for a request the caller does not own.
    path: `${ESS_ROUTES.REQUESTS}/:type/:id`,
    element: <MyRequestDetailPage />,
    handle: {
      title: 'Request',
      badge: 'Employee',
      description: 'One of your own requests, with its approval progress.',
      breadcrumbs: [{ label: 'Employee self-service' }, { label: 'My requests' }, { label: 'Detail' }],
    },
  },
  {
    path: ESS_ROUTES.DOCUMENTS,
    element: <MyDocumentsPage />,
    handle: {
      title: 'My documents',
      badge: 'Employee',
      description: 'The documents your organisation holds for you.',
      breadcrumbs: [{ label: 'Employee self-service' }, { label: 'My documents' }],
    },
  },
  {
    // Employee self-service only: no identifier in the path, and no administration route is
    // reachable from here. The API decides whether the account owns a record.
    path: ESS_ROUTES.PROFILE,
    element: <EmployeeProfilePage />,
    handle: {
      title: 'My profile',
      badge: 'Employee',
      description: 'Your own employee record, shown read-only.',
      breadcrumbs: [{ label: 'Employee self-service' }, { label: 'My profile' }],
    },
  },
  {
    path: ESS_ROUTES.PROFILE_CHANGES,
    element: <ProfileChangeRequestsPage />,
    handle: {
      title: 'Change requests',
      badge: 'Employee',
      description: 'Ask Human Resources to change a contact detail, your address or your emergency contact.',
      breadcrumbs: [{ label: 'Employee self-service' }, { label: 'Change requests' }],
    },
  },
  {
    path: ESS_ROUTES.LEAVE_CANCELLATIONS,
    element: <LeaveCancellationPage />,
    handle: {
      title: 'Cancellation requests',
      badge: 'Employee',
      description: 'Ask Human Resources to cancel an approved leave, and follow the answer.',
      breadcrumbs: [{ label: 'Employee self-service' }, { label: 'Leave' }, { label: 'Cancellations' }],
    },
  },
  {
    path: ESS_ROUTES.NOTIFICATIONS,
    element: <NotificationsPage />,
    handle: {
      title: 'My notifications',
      badge: 'Employee',
      description: 'Decisions and changes about your own record, newest first.',
      breadcrumbs: [{ label: 'Employee self-service' }, { label: 'Notifications' }],
    },
  },
]
