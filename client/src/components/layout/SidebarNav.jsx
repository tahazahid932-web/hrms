import { Link } from 'react-router-dom'
import Icon from '../ui/Icon.jsx'
import { isItemActive } from '../../access/navigation.js'

/**
 * The navigation groups, rendered from the registry.
 *
 * Contract
 * - props: `groups` (already resolved for this session), `pathname`, `onNavigate`.
 * - the active destination is marked with `aria-current="page"`; a child route keeps its parent
 *   entry active, so `/employee/requests/leave/abc` still highlights "My requests".
 * - an item without a path is never rendered here: the registry only exposes destinations that
 *   exist, so there is nothing to disable and no "Coming soon" that leads nowhere.
 * - choosing a destination calls `onNavigate`, which is how the drawer closes itself on a small
 *   screen without the navigation knowing about breakpoints.
 */
export function SidebarNav({ groups = [], pathname = '', onNavigate = null }) {
  return (
    <nav className="sidebar__nav" aria-label="Main navigation">
      {groups.map((group) => (
        <div className="nav-group" key={group.id}>
          <p className="nav-group__label" id={`nav-group-${group.id}`}>
            {group.label}
          </p>
          <ul className="nav-group__items" aria-labelledby={`nav-group-${group.id}`}>
            {group.items.map((item) => {
              const active = isItemActive(pathname, item)

              return (
                <li key={item.id}>
                  <Link
                    to={item.path}
                    className={active ? 'nav-item is-active' : 'nav-item'}
                    aria-current={active ? 'page' : undefined}
                    title={item.description ?? item.label}
                    onClick={onNavigate ?? undefined}
                  >
                    <Icon name={item.icon} className="nav-item__icon" size={18} />
                    <span className="nav-item__label">{item.label}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </nav>
  )
}

export default SidebarNav
