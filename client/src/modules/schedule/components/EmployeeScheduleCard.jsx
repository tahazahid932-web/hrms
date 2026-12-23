import { Link } from 'react-router-dom'
import { PERMISSIONS } from '../../../auth/permissions.js'
import Can from '../../../access/Can.jsx'
import ResourceView from '../../../components/data/ResourceView.jsx'
import Badge from '../../../components/ui/Badge.jsx'
import Card from '../../../components/ui/Card.jsx'
import EmptyState from '../../../components/ui/EmptyState.jsx'
import Skeleton from '../../../components/ui/Skeleton.jsx'
import { formatDuration } from '../../../lib/format.js'
import { assignmentsPath, workSchedulePath } from '../paths.js'
import { useAssignments, useShifts, useWorkSchedules } from '../useSchedule.js'
import { assignmentSummary, describeScheduleRow } from '../viewModel.js'

/**
 * The pattern an employee follows, on their profile.
 *
 * Contract
 * - props: `employeeId`.
 * - it reads `GET /schedule-assignments?employeeId`, which the service gates on `attendance.read` for
 *   the named employee in addition to `shift.read`. The card is therefore drawn only for an account
 *   that holds both: an account with one of them would otherwise be shown a panel that can only
 *   answer with a refusal.
 * - it shows the pattern in force and the pattern that starts next, not the whole history: the
 *   profile is a summary, and the history belongs to the assignments screen it links to.
 * - a person with no assignment says so, with the consequence: their days are unscheduled, which is
 *   not an absence. That sentence is the whole point of the card for an HR reader.
 * - the pattern's own week is summarised in one line here. The seven-day grid belongs to the
 *   pattern's page, and a second copy of it on every profile would make the profile about scheduling.
 */
function EmployeeScheduleCard({ employeeId }) {
  const assignments = useAssignments(employeeId)
  const schedules = useWorkSchedules()
  const shifts = useShifts()

  const rows = Array.isArray(assignments.data) ? assignments.data : []
  const summary = assignmentSummary(rows)
  const schedule = summary.current === null ? null : (schedules.table.get(summary.current.scheduleId) ?? null)
  const described = schedule === null ? null : describeScheduleRow(schedule, { shiftsById: shifts.table })

  return (
    <Can
      permission={[PERMISSIONS.SCHEDULE.SHIFT_READ, PERMISSIONS.ATTENDANCE.READ]}
      fallback={
        <Card title="Schedule" description="The weekly pattern this employee follows.">
          <p className="org-page__hint">
            Reading somebody&rsquo;s assignments needs both shift read access and attendance read access on
            this employee. Your account holds one of the two, so this card cannot answer.
          </p>
        </Card>
      }
    >
      <Card
        title="Schedule"
        description="The weekly pattern in force, and when the next one starts."
        actions={
          <Link className="u-link" to={assignmentsPath({ employeeId })}>
            Assignments
          </Link>
        }
      >
        <ResourceView
          resource={assignments}
          permission={PERMISSIONS.SCHEDULE.SHIFT_READ}
          area="this employee’s assignments"
          loading={<Skeleton variant="block" height={90} />}
          empty={
            <EmptyState
              icon="workforce"
              title="No schedule is assigned"
              description="Every day resolves as unscheduled until a pattern is assigned — which is not an absence, and is not expected work."
              action={
                <Link className="u-link" to={assignmentsPath({ employeeId })}>
                  Assign a pattern
                </Link>
              }
            />
          }
        >
          {() => (
            <dl className="sch-profile">
              <div className="sch-profile__row">
                <dt>In force</dt>
                <dd>
                  {summary.current === null ? (
                    <span className="u-subtle">No pattern covers today</span>
                  ) : (
                    <>
                      {schedule === null ? (
                        summary.current.scheduleLabel
                      ) : (
                        <Link className="u-link" to={workSchedulePath(schedule)}>
                          {summary.current.scheduleLabel}
                        </Link>
                      )}
                      <span className="org-cell__meta">
                        from {summary.current.fromLabel} ·{' '}
                        {summary.current.isOpenEnded ? 'no end date' : `to ${summary.current.toLabel}`}
                      </span>
                    </>
                  )}
                </dd>
              </div>

              <div className="sch-profile__row">
                <dt>The week</dt>
                <dd>
                  {described === null ? (
                    <span className="u-subtle">Nothing to summarise</span>
                  ) : (
                    <>
                      {described.workingLabel}
                      <span className="org-cell__meta">
                        {described.weeklyKnown
                          ? `${formatDuration(described.weeklyMinutes)} expected a week`
                          : 'Expected minutes unknown'}
                      </span>
                    </>
                  )}
                </dd>
              </div>

              <div className="sch-profile__row">
                <dt>Next change</dt>
                <dd>
                  {summary.upcoming === null ? (
                    <span className="u-subtle">Nothing scheduled</span>
                  ) : (
                    <>
                      {summary.upcoming.scheduleLabel}
                      <span className="org-cell__meta">from {summary.upcoming.fromLabel}</span>
                    </>
                  )}
                </dd>
              </div>

              {summary.endedCount > 0 ? (
                <div className="sch-profile__row">
                  <dt>Closed</dt>
                  <dd>
                    <Badge tone="neutral">
                      {summary.endedCount} {summary.endedCount === 1 ? 'assignment' : 'assignments'}
                    </Badge>
                  </dd>
                </div>
              ) : null}
            </dl>
          )}
        </ResourceView>
      </Card>
    </Can>
  )
}

export default EmployeeScheduleCard
