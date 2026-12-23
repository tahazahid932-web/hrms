import IconButton from '../ui/IconButton.jsx'
import NotificationsMenu from './NotificationsMenu.jsx'
import UserMenu from './UserMenu.jsx'
import { navToggleLabel } from './shellState.js'

/**
 * The application header.
 *
 * Contract
 * - props: `shell` (the shell state), `onToggleNav`, `user`, `roles`, `hasEmployeeRecord`,
 *   `onSignOut`, `onSignOutEverywhere`, `signingOut`.
 * - the toggle's label comes from `shellState.navToggleLabel`, so it always describes what the press
 *   will do at this breakpoint instead of saying "Toggle menu" forever.
 * - there is no search box. The API has no search endpoint (mapping §12.8), and a permanently
 *   disabled field is a promise the product cannot keep.
 * - the notification bell appears only for an account that owns an employee record, because the
 *   count endpoint is ownership-based.
 * - the wordmark is in the header only below the desktop breakpoint, where the sidebar that carries
 *   it is off-canvas. Two wordmarks on one screen is one too many.
 */
function Topbar({
  shell,
  onToggleNav,
  user,
  roles = [],
  hasEmployeeRecord = false,
  onSignOut,
  onSignOutEverywhere,
  signingOut = false,
}) {
  return (
    <header className="topbar">
      <IconButton
        label={navToggleLabel(shell)}
        icon="menu"
        onClick={onToggleNav}
        aria-controls="app-sidebar"
        aria-expanded={shell.viewport === 'desktop' ? shell.railCollapsed !== true : shell.navOpen === true}
      />

      <div className="topbar__brand" aria-hidden="true">
        <span className="topbar__brand-mark" aria-hidden="true">
          SW
        </span>
        <span className="topbar__brand-name">Systems Workforce</span>
      </div>

      <div className="topbar__actions">
        <NotificationsMenu enabled={hasEmployeeRecord === true} />
        <UserMenu
          user={user}
          roles={roles}
          hasEmployeeRecord={hasEmployeeRecord}
          onSignOut={onSignOut}
          onSignOutEverywhere={onSignOutEverywhere}
          signingOut={signingOut}
        />
      </div>
    </header>
  )
}

export default Topbar
