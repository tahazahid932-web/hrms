
import { Link, useSearchParams } from 'react-router-dom'
import {
  fetchLeaveCalendar,
  fetchLeaveLiability,
  fetchLeaveSummaryReport,
  fetchPayrollInputs,
} from '../../api/leaveAdmin.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import DataTable from '../../components/data/DataTable.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import TextField from '../../components/ui/TextField.jsx'
import { SkeletonTable } from '../../components/ui/Skeleton.jsx'
import { formatDays } from '../../lib/format.js'
import useResource from '../../hooks/useResource.js'
import { currentPeriodYear, describeDateRange, employeeName } from './viewModel.js'
import { leaveRequestPath } from './paths.js'
import { useLeaveEmployeeOptions } from './useLeave.js'

/**
 * The four leave reports, one tab each.
 *
 * Contract
 * - four reads, two permissions. The calendar and the summary need `leave.read`; payroll inputs and
 *   liability need `leave_balance.read`, because they disclose what an employee still holds. A tab
 *   the account may not read is not drawn at all, rather than drawn and then refused.
 * - the window is `from`/`to` in the URL, shared by the first three reports: a report is something
 *   people quote at each other, and a window held in component state cannot be quoted. Liability is
 *   per year, so it takes `periodYear` instead.
 * - the API sends the members beside `success` (`applications`, `totals`, `employees`, `rows`), and
 *   they are read through the API client, which knows each envelope.
 * - payroll inputs and liability stop at **days**. `boundary` and `note` are shown verbatim: the
 *   screen must not let a reader mistake either report for a payroll run or a money figure.
 * - a tab keeps no state, so the panels are ordinary components and only the selected one fetches.
 */

function useWindow() {
  const [params, setParams] = useSearchParams()
  const year = currentPeriodYear()

  const from = params.get('from') ?? `${year}-01-01`
  const to = params.get('to') ?? `${year}-12-31`
  const periodYear = params.get('periodYear') ?? String(year)

  const setParam = (patch) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(patch)) {
      if (value === '' || value === null) next.delete(key)
      else next.set(key, value)
    }
    setParams(next, { replace: true })
  }

  return { from, to, periodYear, setParam }
}

/** A day amount as the server sent it — a number, or a decimal string from a `Decimal` column. */
function daysLabel(value) {
  if (value === null || value === undefined || value === '') return null
  const count = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(count) ? formatDays(count) : null
}

const WINDOW_DESCRIPTION =
  'Both dates are inclusive. An application that crosses either edge contributes only the days that fall inside the window.'

function CalendarReport({ from, to }) {
  const employees = useLeaveEmployeeOptions()
  const calendar = useResource(`leave:report:calendar:${from}:${to}`, ({ signal }) =>
    fetchLeaveCalendar({ from, to, signal }),
  )

  const applications = calendar.status === 'ready' ? calendar.data.applications ?? [] : []
  const total = calendar.status === 'ready' ? calendar.data.total ?? applications.length : 0

  const columns = [
    {
      key: 'employee',
      header: 'Employee',
      render: (row) => employeeName(employees.byId.get(row.employeeId)) ?? row.employeeId,
    },
    { key: 'leaveType', header: 'Leave type', render: (row) => row.leaveType?.name ?? '—' },
    { key: 'window', header: 'Window', render: (row) => describeDateRange(row) },
    { key: 'days', header: 'Days', width: '110px', render: (row) => daysLabel(row.totalDays) ?? '—' },
    {
      key: 'application',
      header: 'Application',
      width: '150px',
      render: (row) => {
        const path = leaveRequestPath(row)
        return path === null ? (
          <span className="u-mono">{row.applicationNumber ?? '—'}</span>
        ) : (
          <Link className="u-link u-mono" to={path}>
            {row.applicationNumber}
          </Link>
        )
      },
    },
  ]

  return (
    <ResourceView
      resource={calendar}
      permission={PERMISSIONS.LEAVE.READ}
      area="the leave calendar"
      loading={<SkeletonTable rows={4} columns={5} />}
      empty={
        <EmptyState
          title="No approved leave in this window"
          description="Approved applications whose dates touch the window appear here. Pending requests are counted by the summary, not listed as calendar entries."
        />
      }
    >
      {() =>
        applications.length === 0 ? (
          <EmptyState
            title="No approved leave in this window"
            description="Approved applications whose dates touch the window appear here. Pending requests are counted by the summary, not listed as calendar entries."
          />
        ) : (
          <>
            <p className="org-page__hint">
              {total === 1 ? '1 approved application' : `${total} approved applications`} in this window.
            </p>
            <DataTable
              caption="Approved leave in the window"
              columns={columns}
              rows={applications}
              rowKey={(row) => row.id}
              dense
            />
          </>
        )
      }
    </ResourceView>
  )
}

function SummaryReport({ from, to }) {
  const summary = useResource(`leave:report:summary:${from}:${to}`, ({ signal }) =>
    fetchLeaveSummaryReport({ from, to, signal }),
  )

  const totals = summary.status === 'ready' ? summary.data.totals ?? [] : []

  const columns = [
    { key: 'leaveType', header: 'Leave type', render: (row) => row.leaveType?.name ?? '—' },
    { key: 'approved', header: 'Approved days', width: '140px', render: (row) => daysLabel(row.approvedDays) ?? '0 days' },
    { key: 'pending', header: 'Pending days', width: '130px', render: (row) => daysLabel(row.pendingDays) ?? '0 days' },
    { key: 'requests', header: 'Requests', width: '100px', render: (row) => String(row.requests ?? 0) },
  ]

  return (
    <ResourceView
      resource={summary}
      permission={PERMISSIONS.LEAVE.READ}
      area="the absence summary"
      loading={<SkeletonTable rows={4} columns={4} />}
      empty={
        <EmptyState
          title="Nothing was taken in this window"
          description="The summary counts approved and pending days per leave type. Change the window above, or wait for the first decision."
        />
      }
    >
      {() =>
        totals.length === 0 ? (
          <EmptyState
            title="Nothing was taken in this window"
            description="The summary counts approved and pending days per leave type. Change the window above, or wait for the first decision."
          />
        ) : (
          <DataTable
            caption="Absence by leave type"
            columns={columns}
            rows={totals}
            rowKey={(row) => row.leaveType?.code ?? row.leaveType?.name ?? 'unknown'}
            dense
          />
        )
      }
    </ResourceView>
  )
}

function PayrollInputsReport({ from, to }) {
  const employees = useLeaveEmployeeOptions()
  const payroll = useResource(`leave:report:payroll:${from}:${to}`, ({ signal }) =>
    fetchPayrollInputs({ from, to, signal }),
  )

  const rows = payroll.status === 'ready' ? payroll.data.employees ?? [] : []

  const columns = [
    {
      key: 'employee',
      header: 'Employee',
      render: (row) => employeeName(employees.byId.get(row.employeeId)) ?? row.employeeId,
    },
    { key: 'paid', header: 'Paid days', width: '120px', render: (row) => daysLabel(row.paidDays) ?? '0 days' },
    { key: 'unpaid', header: 'Unpaid days', width: '120px', render: (row) => daysLabel(row.unpaidDays) ?? '0 days' },
    {
      key: 'types',
      header: 'By leave type',
      render: (row) =>
        (row.byType ?? [])
          .map((entry) => `${entry.leaveType}: ${daysLabel(entry.days) ?? '0 days'}`)
          .join(' · ') || '—',
    },
  ]

  return (
    <ResourceView
      resource={payroll}
      permission={PERMISSIONS.LEAVE.BALANCE_READ}
      area="the payroll input report"
      loading={<SkeletonTable rows={4} columns={4} />}
      empty={
        <EmptyState
          title="No approved leave to report"
          description="This report counts approved days per employee in the window. It is the input a payroll run would read; it is not a payroll run."
        />
      }
    >
      {() => (
        <>
          <InlineNotice tone="info" title="A leave report, not a payroll run">
            <p>
              {payroll.data.note ?? 'Days only.'} Scope: {payroll.data.scope ?? '—'}.
            </p>
          </InlineNotice>
          {rows.length === 0 ? (
            <EmptyState
              title="No approved leave to report"
              description="This report counts approved days per employee in the window. It is the input a payroll run would read; it is not a payroll run."
            />
          ) : (
            <DataTable
              caption="Approved days per employee"
              columns={columns}
              rows={rows}
              rowKey={(row) => row.employeeId}
              dense
            />
          )}
        </>
      )}
    </ResourceView>
  )
}

function LiabilityReport({ periodYear }) {
  const employees = useLeaveEmployeeOptions()
  const liability = useResource(`leave:report:liability:${periodYear}`, ({ signal }) =>
    fetchLeaveLiability({ periodYear, signal }),
  )

  const rows = liability.status === 'ready' ? liability.data.rows ?? [] : []
  const totalDays = liability.status === 'ready' ? liability.data.totalDays ?? 0 : 0

  const columns = [
    {
      key: 'employee',
      header: 'Employee',
      render: (row) => employeeName(employees.byId.get(row.employeeId)) ?? row.employeeId,
    },
    { key: 'leaveType', header: 'Leave type', render: (row) => row.leaveType?.name ?? row.leaveType?.code ?? '—' },
    {
      key: 'available',
      header: 'Available days',
      width: '140px',
      render: (row) => <span className="u-mono">{daysLabel(row.availableDays) ?? '0 days'}</span>,
    },
  ]

  return (
    <ResourceView
      resource={liability}
      permission={PERMISSIONS.LEAVE.BALANCE_READ}
      area="the leave liability report"
      loading={<SkeletonTable rows={4} columns={3} />}
      empty={
        <EmptyState
          title="Nothing outstanding for this year"
          description="The liability is what employees still hold, derived from the ledger rather than from the cached balance. A year with no accrual and no live application has nothing to hold."
        />
      }
    >
      {() => (
        <>
          <InlineNotice tone="info" title="Days, not money">
            <p>
              {liability.data.note ?? 'Available days, not money.'} Scope: {liability.data.scope ?? '—'}.
            </p>
          </InlineNotice>
          {rows.length === 0 ? (
            <EmptyState
              title="Nothing outstanding for this year"
              description="The liability is what employees still hold, derived from the ledger rather than from the cached balance. A year with no accrual and no live application has nothing to hold."
            />
          ) : (
            <>
              <p className="org-page__hint">
                {daysLabel(totalDays) ?? '0 days'} outstanding across {rows.length === 1 ? '1 balance' : `${rows.length} balances`}.
              </p>
              <DataTable
                caption={`Leave liability for ${periodYear}`}
                columns={columns}
                rows={rows}
                rowKey={(row) => `${row.employeeId}-${row.leaveType?.code ?? row.leaveType?.name ?? 'unknown'}`}
                dense
              />
            </>
          )}
        </>
      )}
    </ResourceView>
  )
}

function LeaveReportsPage() {
  const { from, to, periodYear, setParam } = useWindow()

  return (
    <div className="org-page">
      <Card
        description="Approved leave, absence by type, the days a payroll run would read, and what employees still hold. Each report answers a different question about the same ledger."
      >
        <div className="leave-reports__controls">
          <TextField label="From" type="date" value={from} onChange={(event) => setParam({ from: event.target.value })} />
          <TextField label="To" type="date" value={to} onChange={(event) => setParam({ to: event.target.value })} />
          <TextField
            label="Liability year"
            type="number"
            min={2000}
            max={2100}
            value={periodYear}
            onChange={(event) => setParam({ periodYear: event.target.value })}
          />
        </div>

        <p className="org-page__hint">{WINDOW_DESCRIPTION}</p>

        <Tabs
          label="Leave reports"
          defaultId="calendar"
          tabs={[
            { id: 'calendar', label: 'Calendar', content: <CalendarReport from={from} to={to} /> },
            { id: 'summary', label: 'Summary', content: <SummaryReport from={from} to={to} /> },
            { id: 'payroll', label: 'Payroll inputs', content: <PayrollInputsReport from={from} to={to} /> },
            { id: 'liability', label: 'Liability', content: <LiabilityReport periodYear={periodYear} /> },
          ]}
        />
      </Card>

      <p className="org-page__hint">
        Payroll inputs and liability need <code>leave_balance.read</code>; the calendar and the summary need{' '}
        <code>leave.read</code>. Neither of the first two is a payroll run — they stop at days.
      </p>
    </div>
  )
}

export default LeaveReportsPage
