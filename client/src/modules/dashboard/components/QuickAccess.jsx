import { Link } from 'react-router-dom'
import Icon from '../../../components/ui/Icon.jsx'
import EmptyState from '../../../components/ui/EmptyState.jsx'

/**
 * The destinations this session can actually reach.
 *
 * Contract
 * - props: `links` (`[{ id, label, description, path, groupLabel }]`), `limit`.
 * - it renders the resolved navigation, so it can never offer a link the sidebar does not have, and
 *   it never shows a disabled entry: an area the account cannot reach is simply not in the list.
 */
function QuickAccess({ links = [], limit = 6 }) {
  if (links.length === 0) {
    return (
      <EmptyState
        icon="grid"
        title="No destinations yet"
        description="This account has no reachable area in this build. Signing in with an account that owns an employee record adds the self-service workspace."
      />
    )
  }

  return (
    <ul className="quick-access">
      {links.slice(0, limit).map((link) => (
        <li key={link.id}>
          <Link className="quick-access__item" to={link.path}>
            <span className="quick-access__text">
              <span className="quick-access__label">{link.label}</span>
              {link.description !== null ? (
                <span className="quick-access__description">{link.description}</span>
              ) : null}
            </span>
            <Icon name="chevronRight" size={16} className="quick-access__chevron" />
          </Link>
        </li>
      ))}
    </ul>
  )
}

export default QuickAccess
