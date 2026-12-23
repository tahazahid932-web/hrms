import { useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchApprovalQueue } from '../../api/leaveAdmin.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import RowActions from '../../components/data/RowActions.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import { SkeletonText } from '../../components/ui/Skeleton.jsx'
import { formatInstant } from '../../lib/format.js'
import useResource from '../../hooks/useResource.js'
import { leaveRequestPath } from './paths.js'
import { describeDateRange, describeDays, describeQueueCounts } from './viewModel.js'
import DecisionDialog from './components/DecisionDialog.jsx'

/**
 * The approval queue: the requests whose current step this account can act on.
 *
 * Contract
 * - `GET /leave/queue` is **cursor-based** (`cursor`, `limit`), not page-based: the order is
 *   `(submittedAt, id)` and the cursor carries both, so a page boundary cannot fall inside a tie and
 *   no request is repeated or skipped. "Next page" walks forward with the returned `nextCursor`;
 *   going back means starting from the beginning, which the screen offers as a plain reset of the
 *   cursor rather than a stack of cursors it does not keep.
 * - the server decides what is actionable, so there is no filter row here. A queue filtered by hand
 *   would be a second opinion about who may approve what.
 * - `truncated` means the cap cut the answer short; saying so is the difference between "nothing else
 *   to do" and "the rest is not shown".
 * - a decision is made in the dialog and reloads the queue, because the decided request leaves it.
 */

function QueueRequest({ request, onDecide }) {
  const path = leaveRequestPath(request)

  return (
    <li className="leave-queue__row">
      <div className="leave-queue__summary">
        <span className="leave-queue__number">
          {path === null ? (
            request.applicationNumber
          ) : (
            <Link className="u-link u-mono" to={path}>
              {request.applicationNumber}
            </Link>
          )}
        </span>
        <span className="leave-queue__type">{request.leaveType?.name ?? 'Leave'}</span>
        <span className="leave-queue__window">{describeDateRange(request)}</span>
        <span className="leave-queue__days">{describeDays(request.totalDays, request.entitlementUnit) ?? ''}</span>
      </div>

      <div className="leave-queue__meta">
        <span className="org-cell__meta">Submitted {formatInstant(request.submittedAt) ?? '—'}</span>
        {request.reason === null || request.reason === undefined ? null : (
          <span className="leave-queue__reason">{request.reason}</span>
        )}
      </div>

      <Can permission={PERMISSIONS.LEAVE.APPROVE}>
        <RowActions
          actions={[
            { key: 'approve', label: 'Approve', tone: 'secondary', onSelect: () => onDecide('approve', request) },
            { key: 'request-changes', label: 'Return for changes', onSelect: () => onDecide('request-changes', request) },
            { key: 'reject', label: 'Reject', onSelect: () => onDecide('reject', request) },
          ]}
        />
      </Can>
    </li>
  )
}

function LeaveQueuePage() {
  const [cursor, setCursor] = useState(null)
  const [decision, setDecision] = useState(null)

  const queue = useResource(`leave:queue:${cursor ?? 'first'}`, async ({ signal }) =>
    fetchApprovalQueue({ cursor: cursor ?? undefined, signal }),
  )

  const requests = queue.status === 'ready' ? queue.data.applications ?? [] : []
  const counts = queue.status === 'ready' ? describeQueueCounts(queue.data) : null
  const nextCursor = counts?.nextCursor ?? null

  return (
    <div className="org-page">
      <Card
        description="Requests waiting on a decision you are allowed to make. The order is by submission time, and the paging is a cursor rather than a page number so nothing slips between pages."
        actions={
          <div className="org-page__actions">
            {cursor === null ? null : (
              <Button size="sm" variant="quiet" onClick={() => setCursor(null)}>
                Back to the first page
              </Button>
            )}
            {nextCursor === null ? null : (
              <Button size="sm" variant="secondary" onClick={() => setCursor(nextCursor)}>
                Next page
              </Button>
            )}
          </div>
        }
      >
        {counts === null ? null : <p className="org-page__hint">{counts.summary}</p>}

        <ResourceView
          resource={queue}
          permission={PERMISSIONS.LEAVE.APPROVE}
          area="the leave approval queue"
          loading={<SkeletonText lines={4} />}
          empty={
            <EmptyState
              title="Nothing is waiting on you"
              description="A request appears here while its current step is yours to decide. Requests you have already decided have left the queue."
            />
          }
        >
          {() => (
            <>
              {counts.truncated ? (
                <InlineNotice tone="info" title={`This page is cut at ${queue.data.limit ?? 'its limit of'} requests`}>
                  <p>
                    There are more than this page shows. Work through it, then ask for the next page — the
                    cursor starts where this one stopped.
                  </p>
                </InlineNotice>
              ) : null}

              {counts.missingSubmittedAt > 0 ? (
                <InlineNotice tone="warning" title={`${counts.missingSubmittedAt} requests have no submission time`}>
                  <p>
                    Those rows cannot be placed in submission order, so their position in this list is not
                    meaningful. Their missing timestamp is a data problem worth fixing, not a sorting choice.
                  </p>
                </InlineNotice>
              ) : null}

              {requests.length === 0 ? (
                <p className="org-page__hint">The end of the queue: no further request is waiting on you.</p>
              ) : (
                <ol className="leave-queue">
                  {requests.map((request) => (
                    <QueueRequest
                      key={request.id}
                      request={request}
                      onDecide={(which, target) => setDecision({ decision: which, application: target })}
                    />
                  ))}
                </ol>
              )}
            </>
          )}
        </ResourceView>
      </Card>

      {decision === null ? null : (
        <DecisionDialog
          decision={decision.decision}
          application={decision.application}
          onClose={() => setDecision(null)}
          onDecided={() => queue.reload?.()}
        />
      )}
    </div>
  )
}

export default LeaveQueuePage
