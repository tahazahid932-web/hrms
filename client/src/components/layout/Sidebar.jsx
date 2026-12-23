import SidebarNav from './SidebarNav.jsx'
import Icon from '../ui/Icon.jsx'

/**
 * The application sidebar.
 *
 * Contract
 * - props: `groups` (resolved navigation), `pathname`, `onNavigate`, `note` (an optional honest
 *   line about why the navigation is short), `collapsed` (rail state).
 * - the brand block doubles as a link home; the navigation below it is the only place destinations
 *   are listed.
 * - the footer states the environment fact a user can otherwise only guess at: when capability data
 *   is unavailable, the navigation shows only what the build can prove.
 */
function Sidebar({ groups = [], pathname = '', onNavigate = null, note = null }) {
  return (
    <aside className="sidebar" id="app-sidebar" aria-label="Main navigation">
      <div className="sidebar__brand">
        <span className="sidebar__brand-mark" aria-hidden="true">
          SW
        </span>
        <span className="sidebar__brand-text">
          <span className="sidebar__brand-name">Systems Workforce</span>
          <span className="sidebar__brand-tagline">Enterprise Platform</span>
        </span>
      </div>

      <SidebarNav groups={groups} pathname={pathname} onNavigate={onNavigate} />

      {groups.length === 0 ? (
        <p className="sidebar__empty">No destinations are available for this account yet.</p>
      ) : null}

      {note !== null ? (
        <div className="sidebar__note">
          <Icon name="infoCircle" size={15} className="sidebar__note-icon" />
          <p className="sidebar__note-text">{note}</p>
        </div>
      ) : null}
    </aside>
  )
}

export default Sidebar
