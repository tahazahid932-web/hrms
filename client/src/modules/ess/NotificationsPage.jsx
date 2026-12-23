import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  fetchNotifications,
  fetchUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../api/ess.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import { describeNotifications, describeUnread } from '../../ess/notificationViewModel.js'
import { ESS_STATUS } from '../../ess/viewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { EssFailure, EssLoading } from './EssStates.jsx'

/**
 * My notifications (ESS-08).
 *
 * An inbox, and nothing more: it lists what the server recorded, offers the one link each message
 * carries, and lets the employee mark things read. There is no control to create, edit or delete a
 * notification, because no route allows one — a message about a decision is evidence, not content.
 *
 * A message whose target does not point inside employee self-service is shown without a link. That
 * is the client's own second check: the server writes the target, and a stored path that becomes a
 * URL is still worth refusing if it points somewhere else.
 */

function NotificationRow({ row, onRead, pending }) {
  return (
    <li className={`ess-notice${row.isRead ? '' : ' ess-notice--unread'}`}>
      <header className="ess-notice__header">
        <div>
          <h3 className="ess-notice__title">{row.title}</h3>
          <p className="ess-notice__meta">
            {[row.categoryLabel, row.receivedOn].filter((part) => part !== null).join(' · ')}
          </p>
        </div>
        {row.isRead ? null : <span className="status-pill status-pill--pending">Unread</span>}
      </header>

      <p className="ess-notice__body">{row.body}</p>

      <div className="ess-notice__actions">
        {row.target === null ? null : (
          <Link className="ess-action" to={row.target}>
            Open
          </Link>
        )}
        {row.isRead ? null : (
          <button type="button" className="ess-action" disabled={pending} onClick={() => onRead(row.key)}>
            {pending ? 'Marking…' : 'Mark read'}
          </button>
        )}
      </div>
    </li>
  )
}

function NotificationsPage() {
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [page, setPage] = useState(1)
  const [notice, setNotice] = useState(null)

  const listLoader = useCallback(
    () => fetchNotifications({ unread: unreadOnly ? true : '', page }),
    [unreadOnly, page],
  )
  const countLoader = useCallback(() => fetchUnreadNotificationCount(), [])

  const list = useEssResource(listLoader)
  const count = useEssResource(countLoader)
  const markOne = useEssAction(markNotificationRead)
  const markAll = useEssAction(markAllNotificationsRead)

  const rows = useMemo(() => describeNotifications(list.data), [list.data])
  const unread = count.data?.unread ?? 0

  const reloadList = list.reload
  const reloadCount = count.reload

  const refresh = useCallback(() => {
    reloadList()
    reloadCount()
  }, [reloadList, reloadCount])

  const onRead = async (id) => {
    setNotice(null)
    const result = await markOne.run(id)
    if (result === null) return
    refresh()
  }

  const onReadAll = async () => {
    setNotice(null)
    const result = await markAll.run()
    if (result === null) return

    setNotice(result.updated === 1 ? 'One notification marked read.' : `${result.updated} notifications marked read.`)
    refresh()
  }

  return (
    <div className="ess-page">
      <p className="ess-back">
        <Link to={ESS_ROUTES.DASHBOARD}>Back to dashboard</Link>
      </p>

      <section className="panel ess-section">
        <h2 className="panel__title">My notifications</h2>
        <p className="panel__text">
          Decisions and changes about your own record. {describeUnread(unread)}.
        </p>

        <div className="att-filter">
          <div className="att-filter__field">
            <label htmlFor="nt-filter">Show</label>
            <select
              id="nt-filter"
              value={unreadOnly ? 'unread' : 'all'}
              onChange={(event) => {
                setUnreadOnly(event.target.value === 'unread')
                setPage(1)
              }}
            >
              <option value="all">Everything</option>
              <option value="unread">Unread only</option>
            </select>
          </div>

          <button
            type="button"
            className="ess-action"
            onClick={onReadAll}
            disabled={markAll.pending || unread === 0}
          >
            {markAll.pending ? 'Marking…' : 'Mark all read'}
          </button>
        </div>

        {markAll.failure !== null ? (
          <p className="att-message att-message--error" role="alert">
            {markAll.failure.message}
          </p>
        ) : null}
        {markOne.failure !== null ? (
          <p className="att-message att-message--error" role="alert">
            {markOne.failure.message}
          </p>
        ) : null}
        {notice !== null ? (
          <p className="att-message att-message--ok" role="status">
            {notice}
          </p>
        ) : null}

        {list.status === ESS_STATUS.LOADING ? <EssLoading label="Loading your notifications" /> : null}

        {list.status === ESS_STATUS.ERROR && list.failure !== null ? (
          <EssFailure failure={list.failure} onRetry={list.reload} />
        ) : null}

        {list.status === ESS_STATUS.READY ? (
          rows.isEmpty ? (
            <p className="ess-empty">
              {unreadOnly ? 'Nothing is unread.' : 'You have no notifications yet.'}
            </p>
          ) : (
            <>
              <ul className="ess-notice-list">
                {rows.rows.map((row) => (
                  <NotificationRow key={row.key} row={row} onRead={onRead} pending={markOne.pending} />
                ))}
              </ul>

              {rows.pagination.label === null ? null : (
                <nav className="ess-pagination" aria-label="Notification pages">
                  <button
                    type="button"
                    className="ess-action"
                    onClick={() => setPage((current) => Math.max(current - 1, 1))}
                    disabled={!rows.pagination.hasPreviousPage}
                  >
                    Previous
                  </button>
                  <span className="ess-pagination__label">{rows.pagination.label}</span>
                  <button
                    type="button"
                    className="ess-action"
                    onClick={() => setPage((current) => current + 1)}
                    disabled={!rows.pagination.hasNextPage}
                  >
                    Next
                  </button>
                </nav>
              )}
            </>
          )
        ) : null}
      </section>
    </div>
  )
}

export default NotificationsPage
