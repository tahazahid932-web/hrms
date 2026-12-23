import AdminDashboard from '../../modules/dashboard/AdminDashboard.jsx'
import OperationsDashboard from '../../modules/dashboard/OperationsDashboard.jsx'

/**
 * The dashboards.
 *
 * `/admin/dashboard` and `/operations/dashboard` keep their existing addresses (D-F10): they are the
 * destinations the sign-in flow and old bookmarks already use. `/employee/dashboard` lives with the
 * rest of employee self-service.
 *
 * Both dashboards render the same page. Without capability data there is nothing role-specific that
 * could be shown truthfully, and a dashboard that invents a number per role is worse than a shared
 * one that says what it knows.
 */
export const dashboardRoutes = [
  {
    path: '/admin/dashboard',
    element: <AdminDashboard />,
    handle: {
      title: 'Dashboard',
      badge: 'Administrator',
      description:
        'What this session can reach, what the server has told us about it, and which modules are still waiting on an API.',
      breadcrumbs: ['Workspace', 'Dashboard'],
    },
  },
  {
    path: '/operations/dashboard',
    element: <OperationsDashboard />,
    handle: {
      title: 'Operations dashboard',
      badge: 'Operations',
      description:
        'The operations workspace in its current state: the areas that can be opened today, and the ones that cannot.',
      breadcrumbs: ['Workspace', 'Operations'],
    },
  },
]
