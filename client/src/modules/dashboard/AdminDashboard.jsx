import DashboardPage from './DashboardPage.jsx'

/**
 * The administrator's landing page.
 *
 * `/admin/dashboard` is the destination the sign-in flow has always used for a `SYSTEM_ADMIN`
 * account, so it stays (D-F10). It renders the shared dashboard: without a capability payload there
 * is nothing role-specific that could be shown honestly.
 */
function AdminDashboard() {
  return <DashboardPage variant="admin" />
}

export default AdminDashboard
