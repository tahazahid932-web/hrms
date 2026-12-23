import { DASHBOARD_AUDIENCE } from '../../access/dashboards.js'
import { RequireDashboard } from '../../auth/guards.jsx'
import AdminDashboard from '../../modules/dashboard/AdminDashboard.jsx'
import DashboardAccessPage from '../../modules/dashboard/DashboardAccessPage.jsx'
import DepartmentDashboard from '../../modules/dashboard/DepartmentDashboard.jsx'
import HrAdminDashboard from '../../modules/dashboard/HrAdminDashboard.jsx'
import HrManagerDashboard from '../../modules/dashboard/HrManagerDashboard.jsx'
import OperationsDashboard from '../../modules/dashboard/OperationsDashboard.jsx'
import { DASHBOARD_ROUTES } from '../../modules/dashboard/paths.js'

/**
 * The dashboards.
 *
 * Six screens for six audiences, each at its own address, plus the neutral page for an account that
 * has none. The addresses are not a hierarchy to be guessed at — `/hr/dashboard` and
 * `/hr-manager/dashboard` are separate because the two roles are separate jobs.
 *
 * Every role dashboard is behind `RequireDashboard`, which decides *before* the screen renders: the
 * wait screen while the session is still being read, a redirect to the account's own dashboard, or
 * the neutral page. A manual visit to `/admin/dashboard` while signed in as an HR manager therefore
 * answers with a redirect, never with a flash of the administrator's panels — and every endpoint
 * behind those panels would refuse the request anyway.
 *
 * Existing addresses are kept where they already meant something (D-F10): `/admin/dashboard` is where
 * the sign-in flow has always sent an administrator, and `/operations/dashboard` is where the
 * operations role has always worked. `/employee/dashboard` belongs to the self-service group
 * (`app/routes/essRoutes.jsx`) and is untouched here.
 */
export const dashboardRoutes = [
  {
    path: DASHBOARD_ROUTES.NEUTRAL,
    element: <DashboardAccessPage />,
    handle: {
      title: 'Your dashboard',
      badge: 'Access',
      description: 'Where this account belongs, and what it can reach when no role dashboard applies.',
      breadcrumbs: ['Workspace', 'Your dashboard'],
    },
  },
  {
    path: DASHBOARD_ROUTES.SYSTEM_ADMIN,
    element: (
      <RequireDashboard audience={DASHBOARD_AUDIENCE.SYSTEM_ADMIN}>
        <AdminDashboard />
      </RequireDashboard>
    ),
    handle: {
      title: 'Dashboard',
      badge: 'Administrator',
      description:
        'The organisation at a glance, and every administrative area this account can open.',
      breadcrumbs: ['Workspace', 'Dashboard'],
    },
  },
  {
    path: DASHBOARD_ROUTES.HR_ADMIN,
    element: (
      <RequireDashboard audience={DASHBOARD_AUDIENCE.HR_ADMIN}>
        <HrAdminDashboard />
      </RequireDashboard>
    ),
    handle: {
      title: 'HR administration',
      badge: 'HR administrator',
      description:
        'The workforce in scope, the decisions waiting on HR, and the administration behind them.',
      breadcrumbs: ['Workspace', 'HR administration'],
    },
  },
  {
    path: DASHBOARD_ROUTES.HR_MANAGER,
    element: (
      <RequireDashboard audience={DASHBOARD_AUDIENCE.HR_MANAGER}>
        <HrManagerDashboard />
      </RequireDashboard>
    ),
    handle: {
      title: 'HR manager',
      badge: 'HR manager',
      description: "Your team's day, the queues you decide, and the people they belong to.",
      breadcrumbs: ['Workspace', 'HR manager'],
    },
  },
  {
    path: DASHBOARD_ROUTES.OPERATIONS_MANAGER,
    element: (
      <RequireDashboard audience={DASHBOARD_AUDIENCE.OPERATIONS_MANAGER}>
        <OperationsDashboard />
      </RequireDashboard>
    ),
    handle: {
      title: 'Operations dashboard',
      badge: 'Operations',
      description: "Today's attendance in the branches this account covers, and the areas it runs.",
      breadcrumbs: ['Workspace', 'Operations'],
    },
  },
  {
    path: DASHBOARD_ROUTES.DEPARTMENT_MANAGER,
    element: (
      <RequireDashboard audience={DASHBOARD_AUDIENCE.DEPARTMENT_MANAGER}>
        <DepartmentDashboard />
      </RequireDashboard>
    ),
    handle: {
      title: 'Department',
      badge: 'Department manager',
      description: "Your department's workforce, its day, and the leave and corrections it decides.",
      breadcrumbs: ['Workspace', 'Department'],
    },
  },
]
