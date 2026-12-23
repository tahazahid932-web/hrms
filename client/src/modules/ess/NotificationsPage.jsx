import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  fetchNotifications,
  fetchUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../api/ess.js'
import { describeNotifications, describeUnread } from '../../ess/notificationViewModel.js'
import { ESS_STATUS } from '../../ess/viewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import PaginationBar from '../../components/data/PaginationBar.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Select from '../../components/ui/Select.jsx'
import { EssEmpty, EssFailure, EssLoading } from './EssStates.jsx'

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

const SHOW_FILTERS = Object.freeze([
  { value: 'all', label: 'Everything' },
  { value: 'unread', label: 'Unread only' },
])

function NotificationRow({ row, onRead, pending }) {
  return (
    <li className={`ess-notification${row.isRead ? '' : ' ess-notification--unread'}`}>
      <header className="ess-notification__header">
        <div>
          <h3 className="ess-notification__title">{row.title}</h3>
          <p className="ess-notification__meta">
            {[row.categoryLabel, row.receivedOn].filter((part) => part !== null).join(' · ')}
          </p>
        </div>
        {row.isRead ? null : (
          <Badge tone="warning" dot>
            Unread
          </Badge>
        )}
      </header>

      <p className="ess-notification__body">{row.body}</p>

      <div className="ess-notification__actions">
        {row.target === null ? null : (
          <Link className="button button--secondary button--sm" to={row.target}>
            Open
          </Link>
        )}
        {row.isRead ? null : (
          <Button variant="ghost" size="sm" loading={pending} onClick={() => onRead(row.key)}>
            Mark read
          </Button>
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
    <div className="org-page">
      <Card
        title="My notifications"
        description={`Decisions and changes about your own record. ${describeUnread(unread)}.`}
        actions={
          <>
            <Select
              label="Show"
              labelHidden
              options={SHOW_FILTERS}
              value={unreadOnly ? 'unread' : 'all'}
              onChange={(event) => {
                setUnreadOnly(event.target.value === 'unread')
                setPage(1)
              }}
              className="ess-filter__field"
            />
            <Button
              variant="secondary"
              size="sm"
              loading={markAll.pending}
              disabled={unread === 0}
              onClick={onReadAll}
            >
              Mark all read
            </Button>
          </>
        }
      >
        {markAll.failure !== null ? (
          <InlineNotice tone="danger" attention>
            {markAll.failure.message}
          </InlineNotice>
        ) : null}
        {markOne.failure !== null ? (
          <InlineNotice tone="danger" attention>
            {markOne.failure.message}
          </InlineNotice>
        ) : null}
        {notice !== null ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

        {list.status === ESS_STATUS.LOADING ? <EssLoading label="Loading your notifications" /> : null}

        {list.status === ESS_STATUS.ERROR && list.failure !== null ? (
          <EssFailure failure={list.failure} onRetry={list.reload} />
        ) : null}

        {list.status === ESS_STATUS.READY ? (
          rows.isEmpty ? (
            <EssEmpty
              variant={unreadOnly ? 'filtered' : 'empty'}
              title={unreadOnly ? 'Nothing is unread' : 'You have no notifications yet'}
              description={
                unreadOnly
                  ? 'Every message on your record has been read.'
                  : 'A decision on a request, or a change to your record, arrives here.'
              }
            />
          ) : (
            <>
              <ul className="ess-notification-list">
                {rows.rows.map((row) => (
                  <NotificationRow key={row.key} row={row} onRead={onRead} pending={markOne.pending} />
                ))}
              </ul>

              {rows.pagination.page === null ? null : (
                <PaginationBar pagination={rows.pagination} onPageChange={setPage} />
              )}
            </>
          )
        ) : null}
      </Card>
    </div>
  )
}

export default NotificationsPage
