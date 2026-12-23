import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { fetchEmployees } from '../../api/employees.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import FactGrid from '../../components/records/FactGrid.jsx'
import RelatedList from '../../components/records/RelatedList.jsx'
import { employeeAttendancePath } from '../attendance/paths.js'
import { usePermissions } from '../../hooks/usePermissions.js'
import { useResource } from '../../hooks/useResource.js'
import { branchPath, departmentPath, positionPath } from '../organisation/paths.js'
import EmployeeScheduleCard from '../schedule/components/EmployeeScheduleCard.jsx'
import EmployeeForm from './components/EmployeeForm.jsx'
import LifecycleDialogs from './components/LifecycleDialogs.jsx'
import { employeePath, employeesOfDepartmentPath } from './paths.js'
import { useEmployee } from './useEmployees.js'
import {
  describeAssignment,
  describeContact,
  describeEmployment,
  describePersonal,
  displayName,
  employmentStatusBadge,
  fullName,
  hasEmploymentEnded,
  lifecycleActions,
  managerLabel,
} from './viewModel.js'

/**
 * One employee record.
 *
 * Contract
 * - `GET /employees/:id` for the profile. The branch, department, position and manager it embeds are
 *   links into the module that owns them, so a record is a place to read from rather than a place
 *   where half the organisation is copied.
 * - the five employment lifecycle operations are offered here and nowhere else, each behind its own
 *   permission. An operation the record's state forbids is drawn disabled, with the server's reason
 *   beside it: hiding it would leave the reader unsure whether the feature exists.
 * - employment that has ended is read-only. The server refuses every lifecycle operation on it, and a
 *   terminated employee still carries `isActive: true`, so "ended" is derived from the status
 *   category and the termination date rather than from the flag.
 * - employment history is not shown, because no endpoint publishes it. The card says so rather than
 *   showing an empty table that would imply the database has nothing in it.
 * - direct reports and colleagues are two `GET /employees` reads with filters the endpoint already
 *   reads (`managerEmployeeId`, `departmentId`), not two new sets of rules.
 * - attendance is linked, not embedded: the record's days belong to the attendance module, which reads
 *   them with its own permission and its own window, and copying a week of days onto a profile would
 *   be a second version of that screen.
 */
function EmployeeDetailPage() {
  const { employeeId } = useParams()
  const { permitted } = usePermissions()

  const employee = useEmployee(employeeId)
  const reports = useResource(`employees:list?managerEmployeeId=${employeeId}`, ({ signal }) =>
    fetchEmployees({ filters: { managerEmployeeId: employeeId }, pageSize: 20, signal }),
  )

  const [editing, setEditing] = useState(null)
  const [action, setAction] = useState(null)

  return (
    <div className="org-page">
      <ResourceView
        resource={employee}
        permission={PERMISSIONS.EMPLOYEE.READ}
        area="this employee"
        loading={<Skeleton variant="block" height={220} />}
        empty={
          <p className="org-page__hint">
            This employee does not exist, or is outside the part of the organisation your account can reach.
          </p>
        }
      >
        {(record) => {
          const badge = employmentStatusBadge(record)
          const ended = hasEmploymentEnded(record)
          const offered = lifecycleActions({ record, permitted }).filter((entry) => entry.permitted)
          const knownAs = record.personal?.preferredName
          const assignment = record.organisationalAssignment ?? {}
          const manager = assignment.manager ?? null
          const departmentId = assignment.department?.id ?? null

          return (
            <>
              <Card
                title={displayName(record.personal, record.employeeNumber)}
                description={
                  knownAs === null || knownAs === undefined
                    ? 'One employee record: who they are, the employment they hold, and where it sits.'
                    : `Known as ${knownAs}. One employee record: who they are, the employment they hold, and where it sits.`
                }
                actions={
                  <>
                    <Badge tone={badge.tone} dot>
                      {badge.label}
                    </Badge>
                    {ended ? <Badge tone="neutral">Employment ended</Badge> : null}
                    <Can permission={PERMISSIONS.ATTENDANCE.READ}>
                      <Link className="u-link" to={employeeAttendancePath(record.id)}>
                        Attendance
                      </Link>
                    </Can>
                    <Can permission={PERMISSIONS.EMPLOYEE.UPDATE}>
                      <Button size="sm" variant="secondary" onClick={() => setEditing(record)}>
                        Edit
                      </Button>
                    </Can>
                  </>
                }
              >
                <FactGrid
                  columns={2}
                  rows={[
                    ...describeAssignment(assignment).map((row) => ({
                      ...row,
                      to: linkFor(row.label, assignment),
                    })),
                    {
                      label: 'Manager',
                      value: managerLabel(manager) ?? 'No manager recorded',
                      to: manager === null ? null : employeePath(manager),
                    },
                  ]}
                />
              </Card>

              <Card
                title="Employment"
                description="The terms of the engagement. Every change below is recorded against the business date it took effect."
              >
                <FactGrid columns={2} rows={describeEmployment(record.employment)} />

                <InlineNotice tone="info" title="History is recorded, not published" className="org-page__note">
                  <p>
                    Each confirmation, transfer, promotion, status change and termination writes an employment history
                    row with its effective date and reason. No endpoint in this build reads those rows, so the record
                    shows where the sequence stands rather than the sequence itself.
                  </p>
                </InlineNotice>
              </Card>

              <Card
                title="Employment actions"
                description="Five operations, each its own route, its own permission and its own record."
              >
                {offered.length === 0 ? (
                  <p className="org-page__hint">
                    {ended
                      ? 'The employment has ended, so no employment action is offered. The record stays readable.'
                      : 'Your account holds none of the employment permissions, so no action is offered here.'}
                  </p>
                ) : (
                  <ul className="employee-actions">
                    {offered.map((entry) => (
                      <li className="employee-actions__item" key={entry.key}>
                        <div className="employee-actions__text">
                          <p className="employee-actions__label">{entry.label}</p>
                          {entry.reason === null ? null : <p className="employee-actions__reason">{entry.reason}</p>}
                        </div>
                        <Button
                          size="sm"
                          variant={entry.key === 'termination' ? 'danger' : 'secondary'}
                          onClick={() => setAction(entry.key)}
                          disabled={entry.available !== true}
                          title={entry.reason ?? undefined}
                        >
                          {entry.label}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <EmployeeScheduleCard employeeId={record.id} />

              <Card title="Personal information" description="Who the record is about.">
                <FactGrid columns={2} rows={describePersonal(record.personal)} />
              </Card>

              <Card title="Contact" description="Work contact first: it is the one colleagues use.">
                <FactGrid columns={2} rows={describeContact(record.contact)} />
              </Card>

              <RelatedList
                title="Direct reports"
                description="The people whose manager is this employee, up to twenty."
                resource={reports}
                columns={[
                  numberColumn(),
                  {
                    key: 'name',
                    header: 'Employee',
                    render: (row) => (
                      <Link className="u-link" to={employeePath(row)}>
                        {fullName(row.name) ?? row.employeeNumber}
                      </Link>
                    ),
                  },
                  {
                    key: 'position',
                    header: 'Position',
                    render: (row) =>
                      row.organisationalAssignment?.position?.title ??
                      row.organisationalAssignment?.position?.code ??
                      '—',
                  },
                ]}
                permission={PERMISSIONS.EMPLOYEE.READ}
                area="the people reporting to this employee"
                empty={{
                  icon: 'employees',
                  title: 'Nobody reports to this employee',
                  description: 'A reporting line is made by giving somebody this employee as their manager.',
                }}
                caption={`Direct reports of ${fullName(record.personal) ?? 'this employee'}`}
              />

              <ColleaguesCard departmentId={departmentId} />
            </>
          )
        }}
      </ResourceView>

      {editing !== null ? <EmployeeForm record={editing} onClose={() => setEditing(null)} /> : null}

      {action !== null && employee.status === 'ready' ? (
        <LifecycleDialogs action={action} employee={employee.data} onClose={() => setAction(null)} />
      ) : null}
    </div>
  )
}

/** The people in one department, read only when the employee has a department to read. */
function ColleaguesCard({ departmentId }) {
  const colleagues = useResource(`employees:list?departmentId=${departmentId ?? 'none'}`, ({ signal }) =>
    departmentId === null
      ? Promise.resolve(null)
      : fetchEmployees({ filters: { departmentId }, pageSize: 20, signal }),
  )

  if (departmentId === null) return null

  return (
    <RelatedList
      title="Colleagues"
      description="Everyone else in the same department, up to twenty."
      resource={colleagues}
      columns={[
        numberColumn(),
        {
          key: 'name',
          header: 'Employee',
          render: (row) => (
            <Link className="u-link" to={employeePath(row)}>
              {fullName(row.name) ?? row.employeeNumber}
            </Link>
          ),
        },
        {
          key: 'status',
          header: 'Status',
          width: '150px',
          render: (row) => {
            const badge = employmentStatusBadge(row)
            return <Badge tone={badge.tone}>{badge.label}</Badge>
          },
        },
      ]}
      permission={PERMISSIONS.EMPLOYEE.READ}
      area="the colleagues in this department"
      moreTo={employeesOfDepartmentPath(departmentId)}
      moreLabel="Everyone in this department"
      empty={{
        icon: 'employees',
        title: 'Nobody else is in this department',
        description: 'Moving somebody into it is a transfer, recorded from their own record.',
      }}
      caption="Colleagues in this department"
    />
  )
}

function numberColumn() {
  return {
    key: 'employeeNumber',
    header: 'Number',
    width: '120px',
    render: (row) => <span className="u-mono u-nowrap">{row.employeeNumber}</span>,
  }
}

/** The link a described assignment row points at, by the thing it names. */
function linkFor(label, assignment) {
  if (label === 'Branch') return branchPath(assignment.branch)
  if (label === 'Department') return departmentPath(assignment.department)
  if (label === 'Position') return positionPath(assignment.position)
  return null
}

export default EmployeeDetailPage
