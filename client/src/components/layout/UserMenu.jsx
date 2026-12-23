import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import Avatar from '../ui/Avatar.jsx'
import Dropdown, { MenuItem } from '../ui/Dropdown.jsx'
import Icon from '../ui/Icon.jsx'
import { accountTypeLabel } from '../../auth/session.js'
import { ROLE_LABELS } from '../../auth/permissions.js'
import { ESS_ROUTES } from '../../ess/paths.js'

/**
 * The account menu.
 *
 * Contract
 * - props: `user` (the session payload), `roles` (role codes, when the backend publishes them),
 *   `hasEmployeeRecord`, `onSignOut`, `onSignOutEverywhere`, `signingOut`.
 * - it offers only what exists: "My workspace" when the account owns an employee record, "Change
 *   password" (a real route), "Sign out" and "Sign out everywhere" (`POST /auth/logout-all`).
 * - it shows the account's identity and account type as facts. It does not claim a role, because the
 *   session payload carries none; when roles do arrive, they are shown from `roles`.
 * - no "Settings" entry: there is no endpoint behind it (mapping §4.3), and a menu item that opens
 *   nothing is worse than its absence.
 */
function UserMenu({ user, roles = [], hasEmployeeRecord = false, onSignOut, onSignOutEverywhere, signingOut = false }) {
  const navigate = useNavigate()

  const name = user?.username ?? user?.email ?? 'Signed-in user'
  const accountLabel = accountTypeLabel(user?.accountType)
  const roleLabel = roles.map((code) => ROLE_LABELS[code]).filter(Boolean).join(', ')

  const signOut = useCallback(
    async (everywhere) => {
      if (signingOut) return
      if (everywhere) {
        await onSignOutEverywhere()
      } else {
        await onSignOut()
      }
      navigate('/login', { replace: true })
    },
    [navigate, onSignOut, onSignOutEverywhere, signingOut],
  )

  return (
    <Dropdown
      label="Account menu"
      renderTrigger={(triggerProps) => (
        <button type="button" className="user-menu__trigger" {...triggerProps}>
          <Avatar name={name} size="sm" />
          <span className="user-menu__identity">
            <span className="user-menu__name">{name}</span>
            <span className="user-menu__role">{roleLabel !== '' ? roleLabel : accountLabel}</span>
          </span>
          <Icon name="chevronDown" size={16} className="user-menu__chevron" />
        </button>
      )}
    >
      <div className="dropdown__header">
        <p className="dropdown__header-name">{name}</p>
        <p className="dropdown__header-meta">{user?.email ?? ''}</p>
        <p className="dropdown__header-meta">{accountLabel}</p>
      </div>

      {hasEmployeeRecord === true ? (
        <MenuItem icon="user" onSelect={() => navigate(ESS_ROUTES.DASHBOARD)}>
          My workspace
        </MenuItem>
      ) : null}

      <MenuItem icon="key" onSelect={() => navigate('/change-password')}>
        Change password
      </MenuItem>

      <div className="dropdown__divider" role="none" />

      <MenuItem icon="logout" onSelect={() => signOut(false)} disabled={signingOut}>
        {signingOut ? 'Signing out…' : 'Sign out'}
      </MenuItem>
      <MenuItem icon="shield" onSelect={() => signOut(true)} disabled={signingOut}>
        Sign out everywhere
      </MenuItem>

      <p className="dropdown__note">Signing out revokes the session on the server.</p>
    </Dropdown>
  )
}

export default UserMenu
