import { createBrowserRouter } from 'react-router-dom'
import { RequireAuth } from '../auth/guards.jsx'
import AppLayout from '../components/layout/AppLayout.jsx'
import RouteErrorPage from '../modules/system/RouteErrorPage.jsx'
import { attendanceRoutes } from './routes/attendanceRoutes.jsx'
import { authRoutes } from './routes/authRoutes.jsx'
import { dashboardRoutes } from './routes/dashboardRoutes.jsx'
import { devRoutes } from './routes/devRoutes.jsx'
import { employeeRoutes } from './routes/employeeRoutes.jsx'
import { essRoutes } from './routes/essRoutes.jsx'
import { leaveRoutes } from './routes/leaveRoutes.jsx'
import { organisationRoutes } from './routes/organisationRoutes.jsx'
import { peopleRoutes } from './routes/peopleRoutes.jsx'
import { publicRoutes } from './routes/publicRoutes.jsx'
import { scheduleRoutes } from './routes/scheduleRoutes.jsx'
import { notFoundRoute } from './routes/systemRoutes.jsx'

/**
 * The route table.
 *
 * It composes six groups and contains no policy of its own:
 *
 * - **public** — the landing page, for anybody;
 * - **auth** — the sign-in and mandatory-password-change screens, for a session in that state;
 * - **protected** — everything else, behind `RequireAuth` and inside `AppLayout`. The layout renders
 *   the sidebar, the header, the breadcrumbs and the page header from each route's `handle`, and the
 *   screen itself in the outlet. It holds eight groups: the admin dashboards, employee self-service,
 *   organisation structure, the employee directory and its review queue, attendance administration,
 *   schedule configuration and leave administration;
 * - **system** — the 404, inside the shell so a signed-in user keeps their navigation;
 * - **dev** — the design-system gallery, present only in a development build.
 *
 * `errorElement` is on every level instead of a single catch-all, because a route table that fails to
 * match is exactly when a plain error screen matters most.
 */
export const router = createBrowserRouter([
  ...publicRoutes.map((route) => ({ ...route, errorElement: <RouteErrorPage /> })),
  ...authRoutes,
  ...devRoutes,
  {
    element: <RequireAuth />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        element: <AppLayout />,
        errorElement: <RouteErrorPage />,
        children: [
          ...dashboardRoutes,
          ...essRoutes,
          ...organisationRoutes,
          ...employeeRoutes,
          ...peopleRoutes,
          ...attendanceRoutes,
          ...scheduleRoutes,
          ...leaveRoutes,
          notFoundRoute,
        ],
      },
    ],
  },
])

export default router
