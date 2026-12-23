import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import FactGrid from '../../components/records/FactGrid.jsx'
import { usePermissions } from '../../hooks/usePermissions.js'
import { employeePath } from '../employees/paths.js'
import DirectCorrectionDialog from './components/DirectCorrectionDialog.jsx'
import {
  correctionsPath,
  employeeAttendancePath,
  recordsPath,
} from './paths.js'
import { useBranches, useDepartments, useRecord } from './useAttendance.js'
import { describeRecordFacts, directEditAvailability, employeeOf } from './viewModel.js'

/**
 * One attendance record.
 *
 * Contract
 * - `GET /attendance/:id`, which embeds the employee the record belongs to (number, name, branch and
 *   department ids) and nothing else. Branch and department *names* come from the organisation lists
 *   this account may read; a name it cannot read is omitted rather than printed as an id.
 * - the direct correction lives here and nowhere else, behind `attendance.update`, and is drawn
 *   disabled with a reason for a day it cannot apply to.
 * - the employee is linked twice on purpose: their attendance history, which this screen's own
 *   permission covers, and their profile, which needs `employee.read` — a caller may hold the first
 *   without the second, and a link to a page the caller cannot open is a dead end.
 * - corrections for this record are not listed: the API publishes no corrections-by-record read. The
 *   link opens the queue filtered by this employee, and the card says why that is the nearest thing.
 */
function AttendanceRecordPage() {
  const { recordId } = useParams()
  const { permitted } = usePermissions()

  const record = useRecord(recordId)
  const branches = useBranches()
  const departments = useDepartments()

  const [correcting, setCorrecting] = useState(null)

  return (
    <div className="org-page">
      <ResourceView
        resource={record}
        permission={PERMISSIONS.ATTENDANCE.READ}
        area="this attendance record"
        loading={<Skeleton variant="block" height={220} />}
        empty={
          <p className="org-page__hint">
            This record does not exist, or belongs to an employee outside the part of the organisation
            your account can reach.
          </p>
        }
      >
        {(raw) => {
          const employee = employeeOf(raw)
          const branchName = branches.rows.find((branch) => branch.id === employee?.branchId)?.name ?? null
          const departmentName =
            departments.rows.find((department) => department.id === employee?.departmentId)?.name ?? null
          const facts = describeRecordFacts(raw, { branchName, departmentName })
          const history = employeeAttendancePath(employee?.id)
          const availability = directEditAvailability(raw.status)
          const profile = employee?.id === null || employee?.id === undefined ? null : employeePath(employee)

          return (
            <>
              <Card
                title={employee?.name ?? 'Attendance record'}
                description="What the server recorded for this day, and the one action available on it."
                actions={
                  <>
                    <Badge tone={raw.isCorrected === true ? 'info' : 'neutral'} dot={raw.isCorrected === true}>
                      {raw.isCorrected === true ? 'Corrected' : 'As recorded'}
                    </Badge>
                    <Can permission={PERMISSIONS.ATTENDANCE.UPDATE}>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setCorrecting(raw)}
                        disabled={availability.allowed === false}
                        title={availability.reason ?? undefined}
                      >
                        Correct this record
                      </Button>
                    </Can>
                  </>
                }
              >
                <FactGrid columns={2} rows={facts} />

                {availability.allowed === false ? (
                  <p className="org-page__hint">{availability.reason}</p>
                ) : null}
                {availability.note === null ? null : <p className="org-page__hint">{availability.note}</p>}
              </Card>

              <Card
                title="Employee"
                description="Who this day belongs to. The record carries the employment, not the whole profile."
              >
                <FactGrid
                  columns={2}
                  rows={[
                    {
                      label: 'Name',
                      value: employee?.name ?? 'Not named in your scope',
                      to: permitted(PERMISSIONS.EMPLOYEE.READ) ? profile : null,
                    },
                    { label: 'Employee number', value: employee?.employeeNumber ?? '—' },
                    { label: 'Attendance history', value: 'Every record for this employee', to: history },
                    {
                      label: 'Corrections',
                      value: 'Requests for this employee',
                      to: employee?.id === null || employee?.id === undefined
                        ? null
                        : correctionsPath({ employeeId: employee.id }),
                    },
                  ]}
                />

                {permitted(PERMISSIONS.ATTENDANCE.UPDATE) ? null : (
                  <InlineNotice tone="info" title="Corrections need a different permission" className="org-page__note">
                    <p>
                      Changing a record is an administrative correction and requires{' '}
                      <code>attendance.update</code>. You can read every record here, and request a
                      correction of your own day from your own attendance screen.
                    </p>
                  </InlineNotice>
                )}
              </Card>

              <p className="org-page__hint">
                Corrections are not listed on this record: the API publishes no read for the corrections
                of one record, only a queue filtered by employee and state.{' '}
                <Link className="u-link" to={recordsPath({ employeeId: employee?.id ?? null })}>
                  Every record
                </Link>{' '}
                for this person is in the main list.
              </p>

              {correcting === null ? null : (
                <DirectCorrectionDialog record={correcting} onClose={() => setCorrecting(null)} />
              )}
            </>
          )
        }}
      </ResourceView>
    </div>
  )
}

export default AttendanceRecordPage
