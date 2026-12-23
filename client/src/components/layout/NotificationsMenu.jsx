import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import IconButton from '../ui/IconButton.jsx'
import Dropdown, { MenuItem } from '../ui/Dropdown.jsx'
import { fetchNotifications, fetchUnreadNotificationCount } from '../../api/ess.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import { formatInstant } from '../../lib/format.js'

/**
 * The notification bell.
 *
 * Contract
 * - props: `enabled` (false hides the whole control), `limit` (recent items to show, default 5).
 * - the unread count comes from `GET /ess/notifications/unread-count`, an ownership-based endpoint:
 *   an account without an employee record receives `403`, and the bell is simply not rendered. It is
 *   never shown with a zero it did not read.
 * - the list is loaded when the menu opens, not on every page, so the shell costs one small request
 *   at sign-in and nothing after that until the user asks.
 * - a failure shows the server's message inside the menu. It does not silently pretend there are no
 *   notifications.
 */
function NotificationsMenu({ enabled = true, limit = 5 }) {
  const navigate = useNavigate()
  const [unread, setUnread] = useState(null)
  const [items, setItems] = useState([])
  const [state, setState] = useState({ status: 'idle', message: null })

  useEffect(() => {
    if (enabled !== true) return undefined

    let active = true
    fetchUnreadNotificationCount()
      .then((data) => {
        if (active) setUnread(typeof data?.unread === 'number' ? data.unread : null)
      })
      .catch(() => {
        if (active) setUnread(null)
      })

    return () => {
      active = false
    }
  }, [enabled])

  const load = useCallback(() => {
    setState({ status: 'loading', message: null })
    fetchNotifications({ page: 1, pageSize: limit })
      .then((data) => {
        setItems(Array.isArray(data?.notifications) ? data.notifications : [])
        setState({ status: 'ready', message: null })
      })
      .catch((error) => {
        setState({ status: 'error', message: error?.message ?? 'Notifications could not be loaded.' })
      })
  }, [limit])

  if (enabled !== true) return null

  const triggerLabel =
    unread === null ? 'Notifications' : `Notifications (${unread} unread)`

  return (
    <Dropdown
      label="Notifications"
      renderTrigger={(triggerProps) => (
        <span className="notifications">
          <IconButton
            label={triggerLabel}
            icon="bell"
            {...triggerProps}
            onClick={(event) => {
              triggerProps.onClick?.(event)
              // `aria-expanded` still describes the state before this click, so `false` means the
              // menu is about to open and the list is worth loading.
              if (triggerProps['aria-expanded'] !== true) load()
            }}
          />
          {unread !== null && unread > 0 ? (
            <span className="notifications__count" aria-hidden="true">
              {unread > 9 ? '9+' : unread}
            </span>
          ) : null}
        </span>
      )}
    >
      <div className="notifications__header">
        <p className="dropdown__header-name">Notifications</p>
        {unread !== null ? (
          <p className="dropdown__header-meta">
            {unread === 0 ? 'Nothing unread' : `${unread} unread`}
          </p>
        ) : null}
      </div>

      {state.status === 'loading' ? (
        <p className="notifications__state" role="status">
          Loading your notifications…
        </p>
      ) : null}

      {state.status === 'error' ? (
        <p className="notifications__state notifications__state--error" role="alert">
          {state.message}
        </p>
      ) : null}

      {state.status === 'ready' && items.length === 0 ? (
        <p className="notifications__state">No notifications yet.</p>
      ) : null}

      {items.length > 0 ? (
        <ul className="notifications__list">
          {items.slice(0, limit).map((item) => (
            <li key={item.id} className="notifications__item">
              <p className={item.isRead === true ? 'notifications__title' : 'notifications__title is-unread'}>
                {item.title ?? item.subject ?? 'Notification'}
              </p>
              {item.message !== undefined ? (
                <p className="notifications__message">{item.message}</p>
              ) : null}
              {item.createdAt !== undefined ? (
                <p className="notifications__time">{formatInstant(item.createdAt)}</p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="dropdown__divider" role="none" />

      <MenuItem onSelect={() => navigate(ESS_ROUTES.NOTIFICATIONS)}>View all notifications</MenuItem>

      <p className="dropdown__note">Only your own notifications are listed.</p>
    </Dropdown>
  )
}

export default NotificationsMenu
