import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { fetchEmployeeBalances } from '../../api/leaveAdmin.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import RowActions from '../../components/data/RowActions.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import Select from '../../components/ui/Select.jsx'
import DataTable from '../../components/data/DataTable.jsx'
import TextField from '../../components/ui/TextField.jsx'
import { SkeletonTable } from '../../components/ui/Skeleton.jsx'
import useResource from '../../hooks/useResource.js'
import { currentPeriodYear, describeBalanceRow, employeeName, employeeOptionLabel } from './viewModel.js'
import { AdjustDialog, OpeningDialog } from './components/BalanceDialogs.jsx'
import { useLeaveEmployeeOptions } from './useLeave.js'

/**
 * One employee's balance statement, per year.
 *
 * Contract
 * - `GET /leave/balances/:employeeId` is one employee, one year, one row per leave type. It is a
 *   resource rather than a page of results, so it is read with `useResource` and refreshed by the
 *   `leave` invalidation key after a correction — not paged, because a person holds a handful of
 *   leave types.
 * - the employee and the year live in the URL. A statement is the kind of page people send to each
 *   other, and a filter held only in component state cannot be sent.
 * - `scope` is reported as the server returned it. `SELF` here means an administrator read their own
 *   statement through the administrative route; the screen says so instead of implying a mistake.
 * - the two writes are two routes with two permissions. Both need `leave_balance.update`, and each
 *   dialog draws its own idempotency key so a retried save replays rather than doubling.
 * - the ledger per leave type is already in this payload, so it is shown here rather than fetched
 *   again from a second route.
 */

/**
 * The entries behind one balance row.
 *
 * It is opened from the table and drawn under it, not inside the cell: a ledger row carries a type, a
 * signed amount, a timestamp and a note, and a table column cannot hold that without squeezing it.
 */
function LedgerPanel({ row, onClose }) {
  return (
    <Card
      title={`${row.name} — ledger`}
      description="Every entry that moved this balance, newest first, with the reason it was written."
      actions={
        <Button size="sm" variant="quiet" onClick={onClose}>
          Close
        </Button>
      }
    >
      <ul className="leave-ledger__list">
        {row.entries.map((entry) => (
          <li className="leave-ledger__row" key={entry.key}>
            <span className="leave-ledger__type">{entry.entryType}</span>
            <span className="u-mono">{entry.days}</span>
            <span className="org-cell__meta">{entry.occurredAt}</span>
            {entry.note === null ? null : <span className="leave-ledger__note">{entry.note}</span>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

function LeaveBalancesPage() {
  const [params, setParams] = useSearchParams()
  const employees = useLeaveEmployeeOptions()

  const employeeId = params.get('employeeId') ?? ''
  const periodYear = Number(params.get('periodYear') ?? currentPeriodYear())
  const [dialog, setDialog] = useState(null)
  const [ledgerKey, setLedgerKey] = useState(null)

  const setParam = (patch) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === '') next.delete(key)
      else next.set(key, String(value))
    }
    setParams(next, { replace: true })
  }

  const statement = useResource(`leave:balances:${employeeId}:${periodYear}`, async ({ signal }) => {
    if (employeeId === '') return null
    return fetchEmployeeBalances(employeeId, { periodYear }, { signal })
  })

  const employee = employees.byId.get(employeeId) ?? null
  const rows = statement.status === 'ready' && statement.data !== null
    ? statement.data.balances.map(describeBalanceRow)
    : []

  const columns = [
    {
      key: 'name',
      header: 'Leave type',
      render: (row) => (
        <span className="org-cell">
          <span>{row.name}</span>
          <span className="org-cell__meta">{row.code ?? '—'}</span>
        </span>
      ),
    },
    { key: 'entitledDays', header: 'Entitled', width: '100px', render: (row) => row.entitledDays },
    { key: 'accruedDays', header: 'Accrued', width: '100px', render: (row) => row.accruedDays },
    { key: 'carriedForwardDays', header: 'Carried in', width: '110px', render: (row) => row.carriedForwardDays },
    { key: 'adjustedDays', header: 'Adjusted', width: '100px', render: (row) => row.adjustedDays },
    { key: 'usedDays', header: 'Used', width: '90px', render: (row) => row.usedDays },
    { key: 'pendingDays', header: 'Reserved', width: '100px', render: (row) => row.pendingDays },
    {
      key: 'availableDays',
      header: 'Available',
      width: '110px',
      render: (row) => <span className="u-mono">{row.availableDays}</span>,
    },
    {
      key: 'ledger',
      header: 'Ledger',
      width: '130px',
      render: (row) =>
        row.entries.length === 0 ? (
          <span className="org-cell__meta">No entries</span>
        ) : (
          <Button size="sm" variant="quiet" onClick={() => setLedgerKey(row.key)}>
            {row.entries.length === 1 ? '1 entry' : `${row.entries.length} entries`}
          </Button>
        ),
    },
    {
      key: 'actions',
      header: 'Correct',
      width: '200px',
      render: (row) => (
        <Can permission={PERMISSIONS.LEAVE.BALANCE_UPDATE}>
          <RowActions
            actions={[
              { key: 'adjust', label: 'Adjust days', onSelect: () => setDialog({ kind: 'adjust', row }) },
              { key: 'opening', label: 'Opening balance', onSelect: () => setDialog({ kind: 'opening', row }) },
            ]}
          />
        </Can>
      ),
    },
  ]

  const ledgerRow = rows.find((row) => row.key === ledgerKey) ?? null

  return (
    <div className="org-page">
      <Card
        description="What one employee holds in one year, per leave type: the grant, what accrued, what carried in, what an administrator corrected, what is used or reserved, and what is left."
        actions={
          employeeId === '' ? null : (
            <div className="org-page__actions">
              {statement.status === 'ready' ? (
                <Button size="sm" variant="quiet" onClick={() => statement.reload?.()}>
                  Reload
                </Button>
              ) : null}
            </div>
          )
        }
      >
        <div className="leave-balances__controls">
          <Select
            label="Employee"
            options={employees.rows.map((row) => ({ value: row.id, label: employeeOptionLabel(row) }))}
            placeholder={employees.status === 'ready' ? 'Choose an employee' : 'Directory unavailable'}
            value={employeeId}
            onChange={(event) => setParam({ employeeId: event.target.value })}
            disabled={employees.status !== 'ready'}
          />
          <TextField
            label="Year"
            type="number"
            min={2000}
            max={2100}
            value={String(periodYear)}
            onChange={(event) => setParam({ periodYear: event.target.value })}
          />
        </div>

        {statement.status === 'ready' && statement.data !== null ? (
          <p className="org-page__hint">
            {employeeName(employee) ?? `Employee ${employeeId}`}
            {' · '}
            {statement.data.periodYear} · scope {statement.data.scope} · generated {statement.data.generatedAt ?? '—'}
          </p>
        ) : null}

        <ResourceView
          resource={statement}
          permission={PERMISSIONS.LEAVE.BALANCE_READ}
          area="this employee's leave balance"
          loading={<SkeletonTable rows={4} columns={5} />}
          empty={
            <EmptyState
              title={employeeId === '' ? 'Choose an employee' : 'No balance for this year'}
              description={
                employeeId === ''
                  ? 'A balance belongs to one employee and one year. Pick somebody above to read their statement.'
                  : 'This employee holds no balance for the year, which usually means no policy is assigned to them or the accrual has not run yet.'
              }
            />
          }
        >
          {() =>
            rows.length === 0 ? (
              <EmptyState
                title="No leave type has a balance"
                description="Assign a leave policy to this employee, or run the accrual for the year, and the rows appear here."
              />
            ) : (
              <DataTable
                caption={`Leave balances for ${periodYear}`}
                columns={columns}
                rows={rows}
                rowKey={(row) => row.key}
                dense
              />
            )
          }
        </ResourceView>
      </Card>

      {ledgerRow === null ? null : <LedgerPanel row={ledgerRow} onClose={() => setLedgerKey(null)} />}

      <p className="org-page__hint">
        An adjustment is signed and needs a reason. An opening balance seeds the year before anything accrues.
        Both need <code>leave_balance.update</code>.
      </p>

      {dialog === null || rows.length === 0 ? null : (
        <BalanceDialogFor
          kind={dialog.kind}
          employeeId={employeeId}
          balance={dialog.row}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}

function BalanceDialogFor({ kind, employeeId, balance, onClose }) {
  const balances = [{ leaveType: { id: balance.key, name: balance.name } }]

  if (kind === 'opening') return <OpeningDialog employeeId={employeeId} balances={balances} onClose={onClose} />
  return <AdjustDialog employeeId={employeeId} balances={balances} onClose={onClose} />
}

export default LeaveBalancesPage
