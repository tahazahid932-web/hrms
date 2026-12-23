import LeaveAccrualPage from '../../modules/leave/LeaveAccrualPage.jsx'
import LeaveBalancesPage from '../../modules/leave/LeaveBalancesPage.jsx'
import LeaveCancellationsPage from '../../modules/leave/LeaveCancellationsPage.jsx'
import LeavePoliciesPage from '../../modules/leave/LeavePoliciesPage.jsx'
import LeaveQueuePage from '../../modules/leave/LeaveQueuePage.jsx'
import LeaveReportsPage from '../../modules/leave/LeaveReportsPage.jsx'
import LeaveRequestDetailPage from '../../modules/leave/LeaveRequestDetailPage.jsx'
import LeaveRequestsPage from '../../modules/leave/LeaveRequestsPage.jsx'
import LeaveTypesPage from '../../modules/leave/LeaveTypesPage.jsx'
import { LEAVE_ROUTES } from '../../modules/leave/paths.js'

/**
 * Leave administration.
 *
 * Nine destinations: every application, one application, the approval queue, the cancellation queue,
 * balances, the type catalogue, the policy versions, the accrual operations and the four reports.
 * Paths come from `LEAVE_ROUTES`, so the router and the navigation registry cannot disagree about
 * where a screen lives.
 *
 * Two route shapes need a word:
 *
 * - `/leave/requests/:applicationId` sits beside the literal list. React Router ranks the static
 *   segment above the dynamic one, and the declarations below put the literal first as well.
 * - `/leave/balances` takes its employee and year as query parameters, because the API's balance read
 *   is per employee. Without the parameter the screen is a picker, which is the same screen asking
 *   who.
 *
 * Nothing here decides authority. The API answers `403` for a request whose permission the account
 * lacks, whatever the browser shows, and each screen states which permission it needs.
 */
export const leaveRoutes = [
  {
    path: LEAVE_ROUTES.REQUESTS,
    element: <LeaveRequestsPage />,
    handle: {
      title: 'Leave requests',
      badge: 'Leave',
      description: 'Every application in your scope, the window it covers, and the days it costs.',
      breadcrumbs: [{ label: 'Leave' }],
    },
  },
  {
    path: LEAVE_ROUTES.REQUEST_DETAIL,
    element: <LeaveRequestDetailPage />,
    handle: {
      title: 'Leave application',
      description: 'One application in full: its days, its history and what approval writes into attendance.',
      breadcrumbs: [
        { label: 'Leave', to: LEAVE_ROUTES.REQUESTS },
        { label: 'Requests', to: LEAVE_ROUTES.REQUESTS },
        { label: 'Application' },
      ],
    },
  },
  {
    path: LEAVE_ROUTES.QUEUE,
    element: <LeaveQueuePage />,
    handle: {
      title: 'Approval queue',
      description: 'The applications whose current step you may decide, oldest submission first.',
      breadcrumbs: [{ label: 'Leave', to: LEAVE_ROUTES.REQUESTS }, { label: 'Approval queue' }],
    },
  },
  {
    path: LEAVE_ROUTES.CANCELLATIONS,
    element: <LeaveCancellationsPage />,
    handle: {
      title: 'Leave cancellations',
      description: 'Employees’ requests to cancel an approved leave, and the decision on each.',
      breadcrumbs: [{ label: 'Leave', to: LEAVE_ROUTES.REQUESTS }, { label: 'Cancellations' }],
    },
  },
  {
    path: LEAVE_ROUTES.BALANCES,
    element: <LeaveBalancesPage />,
    handle: {
      title: 'Leave balances',
      description: 'One employee’s statement for one year: granted, accrued, used, reserved and left.',
      breadcrumbs: [{ label: 'Leave', to: LEAVE_ROUTES.REQUESTS }, { label: 'Balances' }],
    },
  },
  {
    path: LEAVE_ROUTES.TYPES,
    element: <LeaveTypesPage />,
    handle: {
      title: 'Leave types',
      description: 'What an application can be for: paid or not, whether it needs approval or a document.',
      breadcrumbs: [{ label: 'Leave', to: LEAVE_ROUTES.REQUESTS }, { label: 'Types' }],
    },
  },
  {
    path: LEAVE_ROUTES.POLICIES,
    element: <LeavePoliciesPage />,
    handle: {
      title: 'Leave policies',
      description: 'The entitlement behind each type, one row per version, with its statutory position.',
      breadcrumbs: [
        { label: 'Leave', to: LEAVE_ROUTES.REQUESTS },
        { label: 'Types', to: LEAVE_ROUTES.TYPES },
        { label: 'Policies' },
      ],
    },
  },
  {
    path: LEAVE_ROUTES.REPORTS,
    element: <LeaveReportsPage />,
    handle: {
      title: 'Leave reports',
      description: 'Approved leave, absence by type, payroll inputs and outstanding liability — all in days.',
      breadcrumbs: [{ label: 'Leave', to: LEAVE_ROUTES.REQUESTS }, { label: 'Reports' }],
    },
  },
  {
    path: LEAVE_ROUTES.ACCRUAL,
    element: <LeaveAccrualPage />,
    handle: {
      title: 'Accrual runs',
      description: 'Accrue a month, carry days forward, lapse them, rebuild a year — then reconcile.',
      breadcrumbs: [{ label: 'Leave', to: LEAVE_ROUTES.REQUESTS }, { label: 'Accrual' }],
    },
  },
]

export default leaveRoutes
