import AttendanceRecordPage from '../../modules/attendance/AttendanceRecordPage.jsx'
import AttendanceRecordsPage from '../../modules/attendance/AttendanceRecordsPage.jsx'
import AttendanceSummaryPage from '../../modules/attendance/AttendanceSummaryPage.jsx'
import CorrectionsQueuePage from '../../modules/attendance/CorrectionsQueuePage.jsx'
import EmployeeAttendancePage from '../../modules/attendance/EmployeeAttendancePage.jsx'
import { ATTENDANCE_ROUTES } from '../../modules/attendance/paths.js'

/**
 * Attendance administration.
 *
 * Five destinations, matching the five administrative reads the API publishes. The paths come from
 * `ATTENDANCE_ROUTES`, so the router and the navigation registry cannot disagree about where a screen
 * lives.
 *
 * The literal routes are declared before `/:recordId` and the record route's parameter name is
 * distinct, so `summary`, `corrections` and `employees/:employeeId` can never be read as a record
 * identifier — neither here nor in the URL somebody pastes.
 *
 * Nothing here decides authority. Every screen asks the API and renders the refusal it gets; the
 * navigation registry decides what is offered, and it is a courtesy rather than a gate.
 */
export const attendanceRoutes = [
  {
    path: ATTENDANCE_ROUTES.RECORDS,
    element: <AttendanceRecordsPage />,
    handle: {
      title: 'Attendance',
      badge: 'Administration',
      description: 'Every attendance record in your scope, with the punches and the derived status.',
      breadcrumbs: [{ label: 'Attendance' }],
    },
  },
  {
    path: ATTENDANCE_ROUTES.SUMMARY,
    element: <AttendanceSummaryPage />,
    handle: {
      title: 'Attendance report',
      description: 'Attendance over a window, by status, department or branch, and the absence run.',
      breadcrumbs: [{ label: 'Attendance', to: ATTENDANCE_ROUTES.RECORDS }, { label: 'Report' }],
    },
  },
  {
    path: ATTENDANCE_ROUTES.CORRECTIONS,
    element: <CorrectionsQueuePage />,
    handle: {
      title: 'Corrections',
      description: 'Requests to change a record, and the decision each one is waiting on.',
      breadcrumbs: [{ label: 'Attendance', to: ATTENDANCE_ROUTES.RECORDS }, { label: 'Corrections' }],
    },
  },
  {
    path: ATTENDANCE_ROUTES.EMPLOYEE_HISTORY,
    element: <EmployeeAttendancePage />,
    handle: {
      title: 'Employee attendance',
      description: 'One employee’s records over a window, with what each day came to.',
      breadcrumbs: [{ label: 'Attendance', to: ATTENDANCE_ROUTES.RECORDS }, { label: 'Employee' }],
    },
  },
  {
    path: `${ATTENDANCE_ROUTES.RECORDS}/:recordId`,
    element: <AttendanceRecordPage />,
    handle: {
      title: 'Attendance record',
      description: 'One day, as the server recorded it, and the correction it can take.',
      breadcrumbs: [{ label: 'Attendance', to: ATTENDANCE_ROUTES.RECORDS }, { label: 'Record' }],
    },
  },
]

export default attendanceRoutes
