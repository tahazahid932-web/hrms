import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import DataTable from '../../components/data/DataTable.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import FactGrid from '../../components/records/FactGrid.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { usePermissions } from '../../hooks/usePermissions.js'
import { optionsFrom, describePickerFailure } from '../../hooks/useReferenceOptions.js'
import AssignScheduleDialog from './components/AssignScheduleDialog.jsx'
import CloseAssignmentDialog from './components/CloseAssignmentDialog.jsx'
import { assignmentsPath } from './paths.js'
import { displayName } from '../employees/viewModel.js'
import { employeeFrom, useEmployeeOptions, useWorkSchedules, useAssignments } from './useSchedule.js'
import { assignmentSummary, scheduleOptions } from './viewModel.js'

/**
 * One employee's schedule history, and the two writes it allows.
 *
 * Contract
 * - `GET /schedule-assignments?employeeId` — required, and not paginated. The employee therefore lives
 *   in the URL (`/schedule/assignments?employeeId=…`), so a screen can be linked to and reloaded
 *   without losing who it was about.
 * - **assign** creates an effective-dated assignment; **close** sets its last day. Those are the only
 *   two writes the API has. There is no extend and no way to re-open a closed assignment, so the
 *   screen says that instead of offering a button the server would refuse.
 * - the list read also needs `attendance.read` on the named employee, which only the server can
 *   decide: an account with `shift.read` but no access to that person gets a `403`, and the refusal is
 *   shown as it arrived rather than as an empty history.
 * - while no employee is chosen the screen is a picker, not an empty table. "No assignment" and "no
 *   employee chosen" are different sentences and must not read the same.
 * - the person's name, number and status come from the directory read; the assignments themselves
 *   embed the pattern's code and name, which is what the row prints.
 */
function ScheduleAssignmentsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const employeeId = searchParams.get('employeeId') ?? ''

  const { permitted } = usePermissions()
  const canAssign = permitted(PERMISSIONS.SCHEDULE.ASSIGN)

  const employees = useEmployeeOptions()
  const schedules = useWorkSchedules()
  const assignments = useAssignments(employeeId)

  const [assigning, setAssigning] = useState(false)
  const [closing, setClosing] = useState(null)

  const employee = employeeFrom(employees.rows, employeeId)
  const rows = Array.isArray(assignments.data) ? assignments.data : []
  const summary = assignmentSummary(rows)
  const choices = scheduleOptions(schedules.rows)

  const chooseEmployee = (nextId) => {
    const next = new URLSearchParams(searchParams)
    if (nextId === '') next.delete('employeeId')
    else next.set('employeeId', nextId)
    setSearchParams(next, { replace: false })
  }

  const columns = [
    {
      key: 'schedule',
      header: 'Work schedule',
      render: (row) => (
        <span className="org-cell">
          <span>{row.scheduleLabel}</span>
          {row.isOpenEnded ? <span className="org-cell__meta">No end date</span> : null}
        </span>
      ),
    },
    { key: 'from', header: 'First day', width: '160px', render: (row) => row.fromLabel },
    { key: 'to', header: 'Last day', width: '160px', render: (row) => row.toLabel },
    {
      key: 'state',
      header: 'Standing',
      width: '150px',
      render: (row) => (
        <Badge tone={row.stateTone} dot>
          {row.stateLabel}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      width: '150px',
      render: (row) =>
        canAssign ? (
          <Button size="sm" variant="secondary" onClick={() => setClosing(row)}>
            Set last day
          </Button>
        ) : null,
    },
  ]

  return (
    <div className="org-page">
      <Card
        title="Choose an employee"
        description="Assignments are held per person: pick somebody to see the pattern in force and what came before it."
      >
        <div className="sch-picker">
          <Select
            label="Employee"
            options={optionsFrom(employees.rows, (row) => displayName(row.name, row.employeeNumber))}
            placeholder={
              employees.status === 'ready' || employees.status === 'empty'
                ? 'Choose an employee'
                : 'Employee list unavailable'
            }
            value={employeeId}
            onChange={(event) => chooseEmployee(event.target.value)}
            disabled={employees.status === 'forbidden' || employees.status === 'error'}
            hint={describePickerFailure(employees.status, 'employee directory', employees.failure) ?? undefined}
          />

          {employeeId === '' ? null : (
            <Button variant="quiet" size="sm" onClick={() => chooseEmployee('')}>
              Clear
            </Button>
          )}
        </div>

        {employees.status === 'ready' && employees.total > employees.rows.length ? (
          <InlineNotice tone="info" title="The picker lists part of the directory" className="org-page__note">
            <p>
              It offers {employees.rows.length} of {employees.total} employees, which is one page ordered by
              number. Anybody beyond that page can still be reached by opening the link with their id.
            </p>
          </InlineNotice>
        ) : null}

        {employee === null || employeeId === '' ? null : (
          <p className="org-page__hint">
            <Link className="u-link" to={assignmentsPath({ employeeId })}>
              This employee’s assignments
            </Link>{' '}
            are loaded below. Their attendance screen shows how the pattern resolves in practice.
          </p>
        )}
      </Card>

      {employeeId === '' ? (
        <Card>
          <EmptyState
            icon="workforce"
            title="No employee chosen"
            description="An assignment names one person, one weekly pattern and the day it starts. Choose an employee above to read or change theirs."
          />
        </Card>
      ) : (
        <ResourceView
          resource={assignments}
          permission={PERMISSIONS.SCHEDULE.SHIFT_READ}
          area="this employee’s assignments"
          loading={<Skeleton variant="block" height={220} />}
          empty={
            <Card
              title="No schedule is assigned"
              description="An unscheduled day is not an absence: attendance expects nothing until an assignment covers the day."
            >
              <EmptyState
                icon="workforce"
                title="This employee has never been assigned a pattern"
                description="Assign one from a date. Until then every day resolves as unscheduled, and the absence run will not write anything against them."
                action={
                  canAssign ? (
                    <Button
                      size="sm"
                      onClick={() => setAssigning(true)}
                      disabled={choices.length === 0}
                      title={choices.length === 0 ? 'No active work schedule exists yet.' : undefined}
                    >
                      Assign a schedule
                    </Button>
                  ) : null
                }
              />
            </Card>
          }
        >
          {() => (
            <>
              <Card
                title={employee === null ? 'Assignments' : displayName(employee.name, employee.employeeNumber)}
                description="The pattern in force today, and every assignment on file. A new one may only start after the last day of the previous one."
                actions={
                  <Can permission={PERMISSIONS.SCHEDULE.ASSIGN}>
                    <Button
                      size="sm"
                      leadingIcon="attendance"
                      onClick={() => setAssigning(true)}
                      disabled={choices.length === 0 || schedules.status === 'forbidden'}
                      title={
                        choices.length === 0
                          ? 'No active work schedule exists yet. Create one first.'
                          : undefined
                      }
                    >
                      Assign a schedule
                    </Button>
                  </Can>
                }
              >
                <FactGrid
                  columns={2}
                  rows={[
                    {
                      label: 'In force',
                      value: summary.current === null ? 'No schedule in force' : summary.current.scheduleLabel,
                    },
                    {
                      label: 'Since',
                      value: summary.current === null ? '—' : summary.current.fromLabel,
                    },
                    {
                      label: 'Until',
                      value:
                        summary.current === null
                          ? '—'
                          : summary.current.isOpenEnded
                            ? 'No end date'
                            : summary.current.toLabel,
                    },
                    {
                      label: 'Next change',
                      value: summary.nextChange === null ? 'Nothing scheduled' : summary.nextChange,
                    },
                  ]}
                />

                {summary.hasGap ? (
                  <InlineNotice tone="warning" title="No pattern covers today">
                    <p>
                      Without an assignment in force, attendance resolves every day as unscheduled: it will not
                      expect work and the absence run will not write an absence. Assign a pattern from a date if
                      this person is expected at work.
                    </p>
                  </InlineNotice>
                ) : null}

                {summary.endedCount > 0 ? (
                  <p className="org-page__hint">
                    {summary.endedCount} closed {summary.endedCount === 1 ? 'assignment is' : 'assignments are'} kept
                    below. A closed assignment cannot be re-opened; continuing on a pattern means assigning it
                    again from a later date.
                  </p>
                ) : null}

                <DataTable
                  rows={summary.rows}
                  columns={columns}
                  caption="Assignments, newest first"
                  dense
                />
              </Card>

              {assigning ? (
                <AssignScheduleDialog
                  employee={employee}
                  schedules={schedules.rows}
                  current={summary.current}
                  onClose={() => setAssigning(false)}
                />
              ) : null}

              {closing === null ? null : (
                <CloseAssignmentDialog assignment={closing} onClose={() => setClosing(null)} />
              )}
            </>
          )}
        </ResourceView>
      )}
    </div>
  )
}

export default ScheduleAssignmentsPage
