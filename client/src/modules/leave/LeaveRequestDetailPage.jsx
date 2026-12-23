import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  fetchAttendanceProjection,
  fetchLeaveRequest,
  syncAttendanceProjection,
} from '../../api/leaveAdmin.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import ConfirmDialog from '../../components/records/ConfirmDialog.jsx'
import FactGrid from '../../components/records/FactGrid.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { formatDays, formatInstant } from '../../lib/format.js'
import useMutation from '../../hooks/useMutation.js'
import useResource from '../../hooks/useResource.js'
import { leaveBalancesPath } from './paths.js'
import {
  applicationStatusLabel,
  describeDateRange,
  describeDayRow,
  describeDays,
  employeeName,
  unitLabel,
} from './viewModel.js'
import { ApplicationStatusBadge } from './components/StatusBadge.jsx'
import DecisionDialog from './components/DecisionDialog.jsx'
import { useLeaveEmployeeOptions, useLeavePolicies } from './useLeave.js'

/**
 * One leave application in full.
 *
 * Contract
 * - `GET /leave/requests/:id` returns the application, its per-day rows and its status history.
 *   Nothing here is computed: the duration is the server's `totalDays` in the policy's unit, and the
 *   day rows say which of them were working days.
 * - the projection is a **read** (`/attendance-projection`) that says what approval wrote into
 *   attendance, and a separate `POST /attendance-sync` that rewrites it. Keeping them apart is the
 *   reason the sync button is not inside the approve dialog: a read must never write.
 * - decisions are gated on `leave.approve`, cancellation on `leave.update`. The button set follows
 *   from the status as well: only an open application can be decided.
 * - `statusHistory` names actor user ids and this build has no user directory to name them with, so
 *   the history prints the transition, the note and the time, and leaves the actor as an id.
 */

function describeHistoryEntry(entry) {
  const from = entry.fromStatus === null || entry.fromStatus === undefined ? null : applicationStatusLabel(entry.fromStatus)
  const to = entry.toStatus === null || entry.toStatus === undefined ? null : applicationStatusLabel(entry.toStatus)

  return {
    key: `${entry.occurredAt}-${entry.toStatus}`,
    transition: from === null ? `${to ?? 'Created'} — the application begins` : `${from} → ${to ?? '—'}`,
    note: entry.note ?? null,
    occurredAt: formatInstant(entry.occurredAt) ?? '—',
  }
}

function LeaveRequestDetailPage() {
  const { applicationId } = useParams()
  const employees = useLeaveEmployeeOptions()
  const policies = useLeavePolicies()

  const [decision, setDecision] = useState(null)
  const [confirmSync, setConfirmSync] = useState(false)

  const application = useResource(`leave:request:${applicationId}`, ({ signal }) =>
    fetchLeaveRequest(applicationId, { signal }),
  )

  const projection = useResource(`leave:request:${applicationId}:projection`, ({ signal }) =>
    fetchAttendanceProjection(applicationId, { signal }),
  )

  const sync = useMutation(syncAttendanceProjection, {
    invalidates: ['leave', 'attendance'],
    onSuccess: () => setConfirmSync(false),
  })

  const row = application.status === 'ready' ? application.data : null
  const employee = row === null ? null : employees.byId.get(row.employeeId) ?? null
  // The application carries a policy id and nothing else, so the version and its name come from the
  // policy list rather than being printed as a UUID the reader cannot place.
  const policy =
    row === null ? null : policies.rows.find((candidate) => candidate.id === row.leavePolicyId) ?? null
  const policyLabel =
    policy === null
      ? row?.leavePolicyId === undefined || row?.leavePolicyId === null
        ? '—'
        : 'Policy not named here'
      : `${policy.name ?? 'Policy'} · v${policy.version ?? '—'}`
  const proj = projection.status === 'ready' ? projection.data : null

  const facts =
    row === null
      ? []
      : [
          { label: 'Employee', value: employeeName(employee) ?? row.employeeId },
          { label: 'Employee number', value: employee?.employeeNumber ?? '—' },
          { label: 'Leave type', value: row.leaveType?.name ?? '—' },
          { label: 'Policy', value: policyLabel },
          { label: 'Leave', value: describeDateRange(row) },
          { label: 'Duration', value: describeDays(row.totalDays, row.entitlementUnit) ?? '—' },
          { label: 'Counted in', value: unitLabel(row.entitlementUnit) ?? '—' },
          { label: 'Reason', value: row.reason ?? '—' },
          { label: 'Contact while away', value: row.contactDuringLeave ?? '—' },
          { label: 'Backdated', value: row.isRetrospective === true ? 'Yes' : 'No' },
          { label: 'Submitted', value: formatInstant(row.submittedAt) ?? 'Not submitted' },
          { label: 'Decided', value: formatInstant(row.decidedAt) ?? '—' },
          { label: 'Decision comment', value: row.decisionComment ?? '—' },
          { label: 'Withdrawn', value: formatInstant(row.withdrawnAt) ?? '—' },
          { label: 'Cancelled', value: formatInstant(row.cancelledAt) ?? '—' },
          { label: 'Cancellation reason', value: row.cancellationReason ?? '—' },
        ]

  const dayRows = row === null ? [] : (row.days ?? []).map(describeDayRow)
  const historyRows = row === null ? [] : (row.statusHistory ?? []).map(describeHistoryEntry)

  const open = row !== null && ['DRAFT', 'SUBMITTED', 'PENDING_APPROVAL'].includes(row.status)

  const balanceLink = row === null ? null : leaveBalancesPath({ employeeId: row.employeeId })

  return (
    <div className="org-page">
      <ResourceView resource={application} permission={PERMISSIONS.LEAVE.READ} area="this leave application">
        {() => (
          <>
          <Card
            description={
              row === null
                ? null
                : `${row.applicationNumber} · ${describeDateRange(row)} · ${describeDays(row.totalDays, row.entitlementUnit) ?? ''}`
            }
            actions={
              <div className="org-page__actions">
                {balanceLink === null ? null : (
                  <Link className="u-link" to={balanceLink}>
                    Balance statement
                  </Link>
                )}
                <ApplicationStatusBadge status={row?.status} />
              </div>
            }
          >
            <FactGrid rows={facts} />

            <Can permission={PERMISSIONS.LEAVE.APPROVE}>
              {open ? (
                <div className="org-page__actions leave-detail__decisions">
                  <Button size="sm" onClick={() => setDecision('approve')}>
                    Approve
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setDecision('request-changes')}>
                    Return for changes
                  </Button>
                  <Button size="sm" variant="quiet" onClick={() => setDecision('reject')}>
                    Reject
                  </Button>
                </div>
              ) : null}
            </Can>

            <Can permission={PERMISSIONS.LEAVE.UPDATE}>
              {row !== null && row.status === 'APPROVED' ? (
                <div className="org-page__actions">
                  <Button size="sm" variant="danger" onClick={() => setDecision('cancel')}>
                    Cancel this leave
                  </Button>
                </div>
              ) : null}
            </Can>
          </Card>

          <Card description="Each day the request covers, the portion asked for on it, and whether the pattern counted it as a working day.">
            <Tabs
              label="Application detail"
              tabs={[
                {
                  id: 'days',
                  label: 'Days',
                  content:
                    dayRows.length === 0 ? (
                      <p className="org-page__hint">No per-day rows on this application.</p>
                    ) : (
                      <ul className="leave-days">
                        {dayRows.map((day) => (
                          <li className={`leave-days__row ${day.workingDay ? '' : 'leave-days__row--off'}`.trim()} key={day.key}>
                            <span className="leave-days__date">{day.date}</span>
                            <span className="leave-days__portion">{day.portion}</span>
                            <span className="leave-days__count">{day.days}</span>
                            <span className="org-cell__meta">{day.workingDay ? 'Working day' : 'Weekly off or holiday'}</span>
                          </li>
                        ))}
                      </ul>
                    ),
                },
                {
                  id: 'history',
                  label: 'History',
                  content:
                    historyRows.length === 0 ? (
                      <p className="org-page__hint">No status change recorded.</p>
                    ) : (
                      <ol className="leave-history">
                        {historyRows.map((entry) => (
                          <li className="leave-history__row" key={entry.key}>
                            <span className="leave-history__transition">{entry.transition}</span>
                            <span className="org-cell__meta">{entry.occurredAt}</span>
                            {entry.note === null ? null : <span className="leave-history__note">{entry.note}</span>}
                          </li>
                        ))}
                      </ol>
                    ),
                },
                {
                  id: 'attendance',
                  label: 'Attendance',
                  content: (
                    <div className="leave-projection">
                      {proj === null ? (
                        <p className="org-page__hint">
                          {projection.status === 'forbidden'
                            ? 'Your account cannot read the attendance projection for this request.'
                            : projection.status === 'loading'
                              ? 'Reading the projection…'
                              : 'The projection could not be read.'}
                        </p>
                      ) : (
                        <>
                          <FactGrid
                            rows={[
                              { label: 'Days to write', value: formatDays(Number(proj.plannedDays ?? proj.totalDays ?? 0)) ?? '—' },
                              { label: 'Already written', value: proj.pending === true ? 'Not yet' : 'Yes' },
                              { label: 'Last synchronised', value: formatInstant(proj.lastSyncedAt) ?? 'Never' },
                            ]}
                          />
                          <InlineNotice tone="info" title="Approval writes attendance; this button rewrites it">
                            <p>
                              The projection is the list of days a synchronisation would touch. Rewriting is
                              for a pattern or a holiday that changed after approval, and it needs{' '}
                              <code>leave_accrual.execute</code>.
                            </p>
                          </InlineNotice>
                          <Can permission={PERMISSIONS.LEAVE.ACCRUAL_EXECUTE}>
                            <div className="org-page__actions">
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setConfirmSync(true)}
                                disabled={sync.pending}
                              >
                                Rewrite attendance
                              </Button>
                            </div>
                          </Can>
                        </>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          </Card>
          </>
        )}
      </ResourceView>

      {decision === null || row === null ? null : (
        <DecisionDialog decision={decision} application={row} onClose={() => setDecision(null)} />
      )}

      <ConfirmDialog
        open={confirmSync}
        title="Rewrite this leave into attendance?"
        body="Every day this application covers is written into the attendance records again. Days already recorded are overwritten, not duplicated."
        confirmLabel="Rewrite attendance"
        tone="primary"
        busy={sync.pending}
        onConfirm={() => sync.run(applicationId)}
        onClose={() => setConfirmSync(false)}
      >
        {sync.failure === null || sync.failure === undefined ? null : (
          <InlineNotice tone="danger" title={sync.failure.title}>
            <p>{sync.failure.message}</p>
          </InlineNotice>
        )}
      </ConfirmDialog>
    </div>
  )
}

export default LeaveRequestDetailPage
