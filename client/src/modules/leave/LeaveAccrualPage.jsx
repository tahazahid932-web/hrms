import { useState } from 'react'
import {
  carryForwardLeave,
  expireLeaveCarryForward,
  rebuildLeaveAccrual,
  reconcileLeaveAccrual,
  runLeaveAccrual,
} from '../../api/leaveAdmin.js'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import ConfirmDialog from '../../components/records/ConfirmDialog.jsx'
import DataTable from '../../components/data/DataTable.jsx'
import FactGrid from '../../components/records/FactGrid.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Select from '../../components/ui/Select.jsx'
import TextField from '../../components/ui/TextField.jsx'
import { SkeletonTable } from '../../components/ui/Skeleton.jsx'
import { formatDays } from '../../lib/format.js'
import useMutation from '../../hooks/useMutation.js'
import useResource from '../../hooks/useResource.js'
import { usePermissions } from '../../hooks/usePermissions.js'
import { currentPeriodYear, employeeName, employeeOptionLabel } from './viewModel.js'
import { useLeaveEmployeeOptions, useLeaveTypes } from './useLeave.js'

/**
 * The accrual engine: four operations and the audit read that proves them.
 *
 * Contract
 * - every write needs `leave_accrual.execute`, and every write is offered as a **dry run** first. The
 *   server already accepts `dryRun`, so the safe call is the labelled default and a confirmation is
 *   what turns a preview into a write.
 * - the four operations are not interchangeable: `run` accrues one month, `carry-forward` opens the
 *   next year from the last, `expiry` lapses carry-forward that aged out, and `rebuild` recomputes a
 *   year for one employee. Each gets its own words rather than one button with a mode menu.
 * - a month that has not ended cannot be accrued. The server refuses it, so the form starts at the
 *   last complete month and shows the refusal instead of second-guessing the business calendar.
 * - `reconcile` is the read that compares each cached balance with the figure the ledger implies. It
 *   is what to check after any of the four writes, and it needs `leave_balance.read`.
 */

const MONTHS = Object.freeze([
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
])

/** The last month that has certainly ended, which is what an accrual run is normally for. */
function lastCompleteMonth(now = new Date()) {
  const previous = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1))
  return { year: previous.getUTCFullYear(), month: previous.getUTCMonth() + 1 }
}

const MODE_LABEL = Object.freeze({ true: 'Dry run — nothing written', false: 'Committed' })

function describeRun(result) {
  if (result === null || result === undefined) return []
  const period = result.period ?? {}

  return [
    { label: 'Period', value: `${period.year ?? '—'}-${String(period.month ?? '—').padStart(2, '0')}` },
    { label: 'Mode', value: MODE_LABEL[result.dryRun === true] },
    { label: 'Employees processed', value: String(result.processed ?? 0) },
    { label: 'Entries created', value: String(result.created ?? 0) },
    { label: 'Entries skipped', value: String(result.skipped ?? 0) },
    { label: 'Failures', value: String(result.failed ?? 0) },
    { label: 'Days granted', value: formatDays(Number(result.days ?? 0)) ?? '0' },
    { label: 'Atomicity', value: result.atomicity ?? '—' },
  ]
}

function describeCarryForward(result) {
  if (result === null || result === undefined) return []

  return [
    { label: 'From year', value: String(result.fromYear ?? '—') },
    { label: 'To year', value: String(result.toYear ?? '—') },
    { label: 'Mode', value: MODE_LABEL[result.dryRun === true] },
    { label: 'Employees considered', value: String(result.considered ?? 0) },
    { label: 'Entries created', value: String(result.created ?? 0) },
    { label: 'Days carried', value: formatDays(Number(result.days ?? 0)) ?? '0' },
    { label: 'Skipped', value: String(result.skipped ?? 0) },
    { label: 'Failures', value: String(result.failed ?? 0) },
  ]
}

function describeExpiry(result) {
  if (result === null || result === undefined) return []

  return [
    { label: 'Mode', value: MODE_LABEL[result.dryRun === true] },
    { label: 'Entries expired', value: String(result.expired ?? result.created ?? 0) },
    { label: 'Days lapsed', value: formatDays(Number(result.days ?? 0)) ?? '0' },
    { label: 'Skipped', value: String(result.skipped ?? 0) },
    { label: 'Failures', value: String(result.failed ?? 0) },
  ]
}

const RESULT_DESCRIBERS = Object.freeze({
  run: describeRun,
  carry: describeCarryForward,
  expiry: describeExpiry,
  rebuild: describeRun,
})

function describeResult(lastResult) {
  const describe = RESULT_DESCRIBERS[lastResult?.kind] ?? describeRun
  return describe(lastResult?.result)
}

/** One reconciled balance: what the cache stores, what the ledger implies, and whether they agree. */
function reconcileRow(row) {
  const stored = Number(row?.storedAvailableDays ?? 0)
  const derived = Number(row?.derivedAvailableDays ?? 0)
  const kinds = Array.isArray(row?.discrepancyTypes) ? row.discrepancyTypes : []

  return {
    key: `${row?.employeeId}-${row?.leaveTypeId}-${row?.periodYear}`,
    employeeId: row?.employeeId ?? '—',
    leaveTypeId: row?.leaveTypeId ?? '—',
    periodYear: row?.periodYear ?? '—',
    stored: formatDays(stored) ?? '0',
    derived: formatDays(derived) ?? '0',
    verdict:
      row?.consistent === true
        ? 'Agrees with the ledger'
        : kinds.length === 0
          ? `Differs by ${formatDays(derived - stored) ?? '0'}`
          : kinds.join(', ').replaceAll('_', ' ').toLowerCase(),
    consistent: row?.consistent === true,
  }
}

/**
 * The reconciliation columns, naming the employee and the leave type where the directory can.
 *
 * The payload carries ids only. A reader comparing a cached figure with a ledger figure needs to know
 * whose row it is, so an id that cannot be named falls back to the id rather than to a blank.
 */
function reconcileColumns({ nameOfEmployee, nameOfType }) {
  return [
    { key: 'employeeId', header: 'Employee', render: (row) => nameOfEmployee(row.employeeId) },
    { key: 'leaveTypeId', header: 'Leave type', render: (row) => nameOfType(row.leaveTypeId) },
    { key: 'periodYear', header: 'Year', width: '80px', render: (row) => row.periodYear },
    { key: 'stored', header: 'Cached', width: '100px', render: (row) => row.stored },
    { key: 'derived', header: 'From ledger', width: '110px', render: (row) => row.derived },
    {
      key: 'verdict',
      header: 'Verdict',
      render: (row) => (
        <Badge tone={row.consistent ? 'success' : 'danger'} dot>
          {row.verdict}
        </Badge>
      ),
    },
  ]
}

function LeaveAccrualPage() {
  const { permitted } = usePermissions()
  const employees = useLeaveEmployeeOptions()
  const types = useLeaveTypes()

  const [period, setPeriod] = useState(lastCompleteMonth)
  const [reconcileYear, setReconcileYear] = useState(currentPeriodYear)
  const [rebuild, setRebuild] = useState({ employeeId: '', periodYear: String(currentPeriodYear()) })
  const [pending, setPending] = useState(null)
  const [lastResult, setLastResult] = useState(null)

  const reconcile = useResource(`leave:reconcile:${reconcileYear}`, ({ signal }) =>
    reconcileLeaveAccrual({ periodYear: reconcileYear, pageSize: 50, signal }),
  )

  const record = (kind) => (result) => setLastResult({ kind, result })
  const run = useMutation(runLeaveAccrual, { invalidates: ['leave'], onSuccess: record('run') })
  const carry = useMutation(carryForwardLeave, { invalidates: ['leave'], onSuccess: record('carry') })
  const expire = useMutation(expireLeaveCarryForward, { invalidates: ['leave'], onSuccess: record('expiry') })
  const recompute = useMutation(rebuildLeaveAccrual, { invalidates: ['leave'], onSuccess: record('rebuild') })

  const writes = { run, carry, expiry: expire, rebuild: recompute }
  const busy = run.pending || carry.pending || expire.pending || recompute.pending
  const failure = run.failure ?? carry.failure ?? expire.failure ?? recompute.failure ?? null

  const confirm = async () => {
    if (pending === null) return
    await writes[pending.kind].run(pending.body)
    setPending(null)
  }

  const reconciled = reconcile.status === 'ready' ? (reconcile.data.rows ?? []).map(reconcileRow) : []
  const totals = reconcile.status === 'ready' ? reconcile.data : null

  return (
    <div className="org-page">
      <Card
        description="Accrual, carry-forward, expiry and rebuild, then the reconciliation that proves the cached balances still equal the ledger. Every write is offered as a dry run first."
        actions={
          reconcile.status === 'ready' ? (
            <Button size="sm" variant="quiet" onClick={() => reconcile.reload?.()}>
              Reconcile again
            </Button>
          ) : null
        }
      >
        <Can
          permission={PERMISSIONS.LEAVE.ACCRUAL_EXECUTE}
          fallback={
            <InlineNotice tone="info" title="Read-only">
              <p>
                Running or rebuilding an accrual needs <code>leave_accrual.execute</code>. The
                reconciliation below is readable with your current access.
              </p>
            </InlineNotice>
          }
        >
          <div className="leave-accrual__grid">
            <section className="leave-accrual__panel">
              <h3 className="leave-accrual__title">Accrue a month</h3>
              <p className="org-page__hint">
                Grants one period of accrual to everyone whose policy accrues. A month that has not
                ended is refused by the server, so the form starts at the last complete one.
              </p>
              <div className="leave-accrual__pair">
                <TextField
                  label="Year"
                  type="number"
                  min={2000}
                  max={2100}
                  value={String(period.year)}
                  onChange={(event) => setPeriod((current) => ({ ...current, year: Number(event.target.value) }))}
                />
                <Select
                  label="Month"
                  options={MONTHS.map((name, index) => ({ value: String(index + 1), label: name }))}
                  value={String(period.month)}
                  onChange={(event) => setPeriod((current) => ({ ...current, month: Number(event.target.value) }))}
                />
              </div>
              <div className="org-page__actions">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    setPending({ kind: 'run', body: { periodYear: period.year, periodMonth: period.month, dryRun: true } })
                  }
                >
                  Preview this month
                </Button>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    setPending({ kind: 'run', body: { periodYear: period.year, periodMonth: period.month, dryRun: false } })
                  }
                >
                  Accrue this month
                </Button>
              </div>
            </section>

            <section className="leave-accrual__panel">
              <h3 className="leave-accrual__title">Carry forward into next year</h3>
              <p className="org-page__hint">
                Opens the next year with what each policy allows to carry, up to its limit and expiry.
                A policy that carries nothing is skipped rather than counted as a failure.
              </p>
              <div className="org-page__actions">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setPending({ kind: 'carry', body: { dryRun: true } })}
                >
                  Preview carry-forward
                </Button>
                <Button size="sm" disabled={busy} onClick={() => setPending({ kind: 'carry', body: { dryRun: false } })}>
                  Run carry-forward
                </Button>
              </div>
            </section>

            <section className="leave-accrual__panel">
              <h3 className="leave-accrual__title">Expire lapsed carry-forward</h3>
              <p className="org-page__hint">
                Lapses carried days whose expiry month has passed. Running it twice writes nothing the
                second time, because each lapse is keyed by the entry it consumes.
              </p>
              <div className="org-page__actions">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setPending({ kind: 'expiry', body: { dryRun: true } })}
                >
                  Preview expiry
                </Button>
                <Button size="sm" disabled={busy} onClick={() => setPending({ kind: 'expiry', body: { dryRun: false } })}>
                  Expire lapsed days
                </Button>
              </div>
            </section>

            <section className="leave-accrual__panel">
              <h3 className="leave-accrual__title">Rebuild one employee</h3>
              <p className="org-page__hint">
                Recomputes a year for one employee from their policy history. It is the correction of
                last resort, and it rewrites rather than adds.
              </p>
              <div className="leave-accrual__pair">
                <Select
                  label="Employee"
                  options={employees.rows.map((row) => ({ value: row.id, label: employeeOptionLabel(row) }))}
                  placeholder={employees.status === 'ready' ? 'Choose an employee' : 'Directory unavailable'}
                  value={rebuild.employeeId}
                  onChange={(event) => setRebuild((current) => ({ ...current, employeeId: event.target.value }))}
                  disabled={employees.status !== 'ready'}
                />
                <TextField
                  label="Year"
                  type="number"
                  min={2000}
                  max={2100}
                  value={rebuild.periodYear}
                  onChange={(event) => setRebuild((current) => ({ ...current, periodYear: event.target.value }))}
                />
              </div>
              <div className="org-page__actions">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy || rebuild.employeeId === ''}
                  onClick={() =>
                    setPending({
                      kind: 'rebuild',
                      body: { employeeId: rebuild.employeeId, periodYear: Number(rebuild.periodYear), dryRun: true },
                    })
                  }
                >
                  Preview rebuild
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busy || rebuild.employeeId === ''}
                  onClick={() =>
                    setPending({
                      kind: 'rebuild',
                      body: { employeeId: rebuild.employeeId, periodYear: Number(rebuild.periodYear), dryRun: false },
                    })
                  }
                >
                  Rebuild this year
                </Button>
              </div>
            </section>
          </div>
        </Can>

        {failure === null ? null : (
          <InlineNotice tone="danger" title={failure.title}>
            <p>{failure.message}</p>
          </InlineNotice>
        )}

        {lastResult === null ? null : (
          <div className="leave-accrual__result">
            <h3 className="leave-accrual__title">
              {lastResult.result?.dryRun === true ? 'What the dry run found' : 'What the run recorded'}
            </h3>
            <FactGrid rows={describeResult(lastResult)} />
          </div>
        )}
      </Card>

      <Card
        description="Every balance the year holds, with the figure the cache stores beside the figure the ledger implies. A row that disagrees is what to look at after any write above."
        actions={
          <TextField
            label="Reconcile year"
            type="number"
            min={2000}
            max={2100}
            value={String(reconcileYear)}
            onChange={(event) => setReconcileYear(Number(event.target.value))}
          />
        }
      >
        {totals === null ? null : (
          <p className="org-page__hint">
            {totals.checked ?? 0} balances checked · {totals.inconsistent ?? 0} disagree ·{' '}
            {totals.missingCacheRows ?? 0} without a cache row · {totals.storedBalances ?? 0} stored
          </p>
        )}

        <ResourceView
          resource={reconcile}
          permission={PERMISSIONS.LEAVE.BALANCE_READ}
          area="the leave accrual reconciliation"
          loading={<SkeletonTable rows={4} columns={5} />}
          empty={
            <EmptyState
              title="No balance to reconcile"
              description="Nothing is stored for this year yet. Accruing a month or opening a balance is what puts rows here."
            />
          }
        >
          {() =>
            reconciled.length === 0 ? (
              <EmptyState
                title="No balance to reconcile"
                description="Nothing is stored for this year yet. Accruing a month or opening a balance is what puts rows here."
              />
            ) : (
              <DataTable
                caption="Balance reconciliation"
                columns={reconcileColumns({
                  nameOfEmployee: (id) =>
                    employeeName(employees.byId.get(id)) ?? <span className="u-mono">{id}</span>,
                  nameOfType: (id) => types.rows.find((type) => type.id === id)?.name ?? <span className="u-mono">{id}</span>,
                })}
                rows={reconciled}
                rowKey={(row) => row.key}
                dense
              />
            )
          }
        </ResourceView>
      </Card>

      <p className="org-page__hint">
        {permitted(PERMISSIONS.LEAVE.ACCRUAL_EXECUTE)
          ? 'Each operation is idempotent: a second run of the same month, or of the same lapse, writes nothing new.'
          : 'Running accruals needs leave_accrual.execute. Reading the reconciliation needs leave_balance.read.'}
      </p>

      <ConfirmDialog
        open={pending !== null}
        title={pending?.body?.dryRun === true ? 'Preview this operation?' : 'Write these ledger entries?'}
        body={
          pending?.body?.dryRun === true
            ? 'A dry run reads the same people and policies and reports what it would write, without writing anything.'
            : 'This writes ledger entries for a whole population, in one batch. The reconciliation below is how you check the result.'
        }
        confirmLabel={pending?.body?.dryRun === true ? 'Run the preview' : 'Write the entries'}
        tone={pending?.body?.dryRun === true ? 'primary' : 'danger'}
        busy={busy}
        onConfirm={confirm}
        onClose={() => setPending(null)}
      />
    </div>
  )
}

export default LeaveAccrualPage
