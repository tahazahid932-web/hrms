import EmployeeDetailPage from '../../modules/employees/EmployeeDetailPage.jsx'
import EmployeesPage from '../../modules/employees/EmployeesPage.jsx'
import { EMPLOYEE_ROUTES } from '../../modules/employees/paths.js'

/**
 * The employee module.
 *
 * Two destinations, matching the two screens the API supports. Creating and editing are dialogs on
 * those screens, the same as every other HR module in this build, so there is no `/employees/new`
 * route to reach a half-filled record from a link.
 *
 * The handles carry the page title, the one-line description and the breadcrumbs the shell renders.
 * The detail title is static ("Employee") because the person's name arrives with the response, and
 * the page states it in its card heading.
 *
 * Nothing here decides authority: the route table is a list of destinations, not a permission list.
 * The API answers `404` for a record outside the caller's scope, whatever the browser shows.
 */
export const employeeRoutes = [
  {
    path: EMPLOYEE_ROUTES.DIRECTORY,
    element: <EmployeesPage />,
    handle: {
      title: 'Employees',
      badge: 'People',
      description: 'Every employee record your account can reach, and the employment each one holds.',
      breadcrumbs: [{ label: 'People' }, { label: 'Employees' }],
    },
  },
  {
    path: `${EMPLOYEE_ROUTES.DIRECTORY}/:employeeId`,
    element: <EmployeeDetailPage />,
    handle: {
      title: 'Employee',
      description: 'One employee record, their employment, and the five operations that change it.',
      breadcrumbs: [
        { label: 'People' },
        { label: 'Employees', to: EMPLOYEE_ROUTES.DIRECTORY },
        { label: 'Employee' },
      ],
    },
  },
]

export default employeeRoutes
