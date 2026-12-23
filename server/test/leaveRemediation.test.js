import assert from 'node:assert/strict'
import test from 'node:test'
import { createFakeDb } from './support/fakeDb.js'
import {
  APPROVER,
  LEAVE_EMPLOYEE,
  LEAVE_POLICY,
  LEAVE_TYPE,
  USER,
  dateValue,
  leaveEmployeeRow,
  leaveSeed,
} from './support/leaveFixtures.js'
import { createLeaveService, SYSTEM_MAX_REQUEST_DAYS } from '../src/services/leave.service.js'
import { createLeaveLedgerService } from '../src/services/leaveLedger.service.js'
import { createLeaveAccrualService } from '../src/services/leaveAccrual.service.js'
import { createLeaveAttendanceService } from '../src/services/leaveAttendance.service.js'
import { createLeaveConfigurationService } from '../src/services/leaveConfiguration.service.js'
import { createApprovalEngine } from '../src/services/approvalEngine.service.js'
import { createAuditService, AuditWriteError } from '../src/services/audit.service.js'

/**
 * The specific behaviours the remediation findings claim (LM-R1 to LM-R4), each asserted directly
 * rather than inferred from a passing suite.
 */

const TODAY = '2026-12-21'
const HR_USER = { userId: APPROVER.hr }
const HR_ACTOR = { userId: APPROVER.hr, ipAddress: null, userAgent: null }
const EMPLOYEE_ACTOR = { userId: USER.subject, ipAddress: null, userAgent: null }

function harness({ seed = {}, today = TODAY } = {}) {
  const db = createFakeDb({ seed: leaveSeed(seed) })
  const ledger = createLeaveLedgerService({ getDb: () => db })
  const audit = createAuditService({ getDb: () => db })
  const approvals = createApprovalEngine({ getDb: () => db, auditService: audit })
  const attendance = createLeaveAttendanceService({ getDb: () => db, auditService: audit })
  const accrual = createLeaveAccrualService({ getDb: () => db, ledger, auditService: audit, today: () => today })
  const configuration = createLeaveConfigurationService({ getDb: () => db, auditService: audit, today: () => today })
  const service = createLeaveService({
    getDb: () => db,
    ledger,
    accrual,
    approvals,
    attendance,
    auditService: audit,
    now: () => new Date(`${today}T09:00:00.000Z`),
    today: () => today,
    fallbackWeeklyOffDays: [],
    retrospectiveWindowDays: 7,
  })

  return { db, ledger, accrual, attendance, approvals, configuration, service }
}

function input({ startDate = '2026-12-21', endDate = '2026-12-22', leaveTypeId = LEAVE_TYPE.annual } = {}) {
  return { leaveTypeId, startDate, endDate, reason: 'a family commitment', portions: {} }
}

async function submitted(workspace, { employeeId = LEAVE_EMPLOYEE.standard } = {}) {
  const created = await workspace.service.create({ employeeId, actor: EMPLOYEE_ACTOR, input: input() })
  await workspace.service.submit({ employeeId, actor: EMPLOYEE_ACTOR, applicationId: created.application.id })

  return created.application.id
}

/** The projection input for an application: its stored day rows, as the attendance service reads them. */
async function projectionInput(workspace, applicationId) {
  const application = await workspace.db.leaveApplication.findFirst({ where: { id: applicationId } })
  const days = await workspace.db.leaveApplicationDay.findMany({
    where: { leaveApplicationId: applicationId },
    orderBy: { leaveDate: 'asc' },
  })

  return { ...application, days }
}

async function withBalance(workspace, days = 10) {
  await workspace.accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days,
  })
}

/** An attendance row as the attendance module would leave it. */
function attendanceRow(overrides = {}) {
  return {
    id: overrides.id ?? `attendance:${overrides.workDate ?? '2026-12-21'}`,
    employeeId: LEAVE_EMPLOYEE.standard,
    workDate: dateValue(overrides.workDate ?? '2026-12-21'),
    status: 'ABSENT',
    source: 'SYSTEM',
    leaveApplicationId: null,
    isCorrected: false,
    firstClockInAt: null,
    lastClockOutAt: null,
    ...overrides,
  }
}

test('a failed audit write rolls the adjustment back and leaves the ledger untouched', async () => {
  const workspace = harness()
  const { db, accrual } = workspace

  // The audit store fails for the adjustment only, so the setup itself can be recorded.
  const auditService = {
    record: async (event, options) => {
      if (event.action === 'UPDATE') {
        throw new AuditWriteError(new Error('audit store unavailable'))
      }

      return createAuditService({ getDb: () => db }).record(event, options)
    },
  }
  const failing = createLeaveAccrualService({
    getDb: () => db,
    ledger: workspace.ledger,
    auditService,
    today: () => TODAY,
  })

  await withBalance(workspace, 10)

  await assert.rejects(
    () =>
      failing.adjustBalance({
        user: HR_USER,
        actor: HR_ACTOR,
        employeeId: LEAVE_EMPLOYEE.standard,
        leaveTypeId: LEAVE_TYPE.annual,
        periodYear: 2026,
        days: -2,
        reason: 'correction',
        operationKey: 'rollback-audit-1',
      }),
    AuditWriteError,
  )

  const entries = await db.leaveAccrual.findMany({
    where: { employeeId: LEAVE_EMPLOYEE.standard, entryType: 'ADJUSTMENT' },
  })
  assert.equal(entries.length, 0, 'the adjustment entry was rolled back')

  const balance = await workspace.ledger.readBalance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })
  assert.equal(Number(balance.availableDays), 10)

})

test('a day with recorded punches is reported as a conflict and never overwritten', async () => {
  const workspace = harness({ seed: { attendanceRecord: [attendanceRow({ firstClockInAt: dateValue('2026-12-21') })] } })
  const { db, attendance } = workspace

  await withBalance(workspace)
  const applicationId = await submitted(workspace)
  const application = await projectionInput(workspace, applicationId)

  const result = await attendance.apply(db, { application, actor: HR_ACTOR })

  assert.equal(result.conflicts.length, 1)
  assert.equal(result.conflicts[0].reason, 'RECORDED_WORK')

  const row = await db.attendanceRecord.findFirst({ where: { employeeId: LEAVE_EMPLOYEE.standard } })
  assert.equal(row.status, 'ABSENT')
  assert.notEqual(row.firstClockInAt, null)
})

test('an administratively corrected day is left alone by the projection', async () => {
  const workspace = harness({ seed: { attendanceRecord: [attendanceRow({ isCorrected: true, status: 'HALF_DAY' })] } })
  const { db, attendance } = workspace

  await withBalance(workspace)
  const applicationId = await submitted(workspace)
  const application = await projectionInput(workspace, applicationId)

  const result = await attendance.apply(db, { application, actor: HR_ACTOR })

  assert.equal(result.conflicts.length, 1)
  assert.equal(result.conflicts[0].reason, 'ADMINISTRATIVE_CORRECTION')

  const row = await db.attendanceRecord.findFirst({ where: { employeeId: LEAVE_EMPLOYEE.standard } })
  assert.equal(row.status, 'HALF_DAY')
})

test('a row that belongs to another leave application is not repointed', async () => {
  const other = 'application:someone-else'
  const workspace = harness({
    seed: {
      attendanceRecord: [attendanceRow({ leaveApplicationId: other, status: 'ON_LEAVE' })],
    },
  })
  const { db, attendance } = workspace

  await withBalance(workspace)
  const applicationId = await submitted(workspace)
  const application = await projectionInput(workspace, applicationId)

  const result = await attendance.apply(db, { application, actor: HR_ACTOR })

  assert.equal(result.conflicts[0].reason, 'OWNED_BY_ANOTHER_APPLICATION')

  const row = await db.attendanceRecord.findFirst({ where: { employeeId: LEAVE_EMPLOYEE.standard } })
  assert.equal(row.leaveApplicationId, other)
})

test('cancellation restores the day it replaced instead of deleting it', async () => {
  const workspace = harness({ seed: { attendanceRecord: [attendanceRow()] } })
  const { db, attendance } = workspace

  await withBalance(workspace)
  const applicationId = await submitted(workspace)

  // Project the first day, then cancel through the lifecycle so approval and release both run.
  await workspace.service.approve({ applicationId, user: HR_USER, actor: HR_ACTOR })
  const cancelled = await workspace.service.cancel({
    user: HR_USER,
    actor: HR_ACTOR,
    applicationId,
    reason: 'the trip was called off',
  })

  assert.equal(cancelled.application.status, 'CANCELLED')

  const rows = await db.attendanceRecord.findMany({ where: { employeeId: LEAVE_EMPLOYEE.standard } })
  const firstDay = rows.find((row) => row.workDate.getTime() === dateValue('2026-12-21').getTime())

  assert.ok(firstDay !== undefined, 'the pre-existing row still exists')
  assert.equal(firstDay.status, 'ABSENT')
  assert.equal(firstDay.leaveApplicationId, null)

  const projections = await db.leaveAttendanceProjection.findMany({ where: { leaveApplicationId: applicationId } })
  assert.equal(projections.every((row) => row.releasedAt !== null), true)

})

test('an opening balance above the policy cap is refused by the same guard the accrual run uses', async () => {
  const workspace = harness()
  const { accrual } = workspace

  // The fixture annual policy caps the available balance at 30 days.
  await assert.rejects(
    () =>
      accrual.recordOpeningBalance({
        user: HR_USER,
        actor: HR_ACTOR,
        employeeId: LEAVE_EMPLOYEE.standard,
        leaveTypeId: LEAVE_TYPE.annual,
        periodYear: 2026,
        days: 40,
      }),
    (error) => error.name === 'ValidationError',
  )

  const balance = await workspace.db.leaveBalance.findFirst({
    where: { employeeId: LEAVE_EMPLOYEE.standard, leaveTypeId: LEAVE_TYPE.annual, periodYear: 2026 },
  })
  assert.equal(balance, null)
})

test('a request longer than the system maximum is refused before any calendar work', async () => {
  const workspace = harness()
  const { db } = workspace

  const start = '2026-01-01'
  const end = '2027-01-05'

  const span = Math.round((dateValue(end) - dateValue(start)) / 86_400_000) + 1
  assert.ok(span > SYSTEM_MAX_REQUEST_DAYS)

  await assert.rejects(
    () =>
      workspace.service.create({
        employeeId: LEAVE_EMPLOYEE.standard,
        actor: EMPLOYEE_ACTOR,
        input: input({ startDate: start, endDate: end }),
      }),
    (error) => error.name === 'ValidationError' && /span/.test(JSON.stringify(error.details)),
  )

  const applications = await db.leaveApplication.findMany({ where: { employeeId: LEAVE_EMPLOYEE.standard } })
  assert.equal(applications.length, 0)
})

test('an employment that has ended cannot create or submit leave', async () => {
  const workspace = harness({
    seed: { employee: [leaveEmployeeRow({ terminationDate: dateValue('2026-11-30') })] },
  })
  const { db } = workspace

  await assert.rejects(
    () =>
      workspace.service.create({
        employeeId: LEAVE_EMPLOYEE.standard,
        actor: EMPLOYEE_ACTOR,
        input: input(),
      }),
    (error) => error.name === 'ValidationError',
  )

  assert.equal((await db.leaveApplication.findMany({ where: { employeeId: LEAVE_EMPLOYEE.standard } })).length, 0)
})

test('a newer policy of equal specificity wins, and retiring it restores the older one', async () => {
  const workspace = harness()
  const { service, db } = workspace

  // A second policy for the same type and scope, starting later than the fixture one: it is
  // equally specific but newer, so it is the one that governs. Ties on every rank are a different
  // case and are refused as ambiguous (covered by the policy resolution tests).
  const overridePolicyId = 'policy:override-equal-rank'
  await db.leavePolicy.create({
    data: {
      id: overridePolicyId,
      code: 'ANNUAL-EQUAL-RANK',
      name: 'Annual leave — negotiated',
      version: 1,
      leaveTypeId: LEAVE_TYPE.annual,
      entitlementUnit: 'WORKING_DAY',
      annualEntitlementDays: 5,
      statutoryMinimumDays: null,
      legalVerificationStatus: 'NOT_APPLICABLE',
      accrualFrequency: 'MONTHLY',
      accrualAmount: 1.75,
      carryForwardLimitDays: 0,
      maxBalanceDays: 30,
      maxDaysPerRequest: 2,
      allowHalfDay: true,
      requiresDocument: false,
      requiresConfirmation: false,
      effectiveFrom: dateValue('2026-01-01'),
      isActive: true,
    },
  })

  const newer = await service.preview({
    employeeId: LEAVE_EMPLOYEE.standard,
    input: { leaveTypeId: LEAVE_TYPE.annual, startDate: '2026-12-21', endDate: '2026-12-22', portions: {} },
  })

  assert.equal(newer.policySource, 'SCOPE')
  assert.equal(newer.policyId, overridePolicyId)

  // Retiring it leaves the older policy in force, which is the administrative remedy.
  await db.leavePolicy.update({ where: { id: overridePolicyId }, data: { isActive: false } })

  const resolved = await service.preview({
    employeeId: LEAVE_EMPLOYEE.standard,
    input: { leaveTypeId: LEAVE_TYPE.annual, startDate: '2026-12-21', endDate: '2026-12-22', portions: {} },
  })

  assert.equal(resolved.policySource, 'SCOPE')
  assert.equal(resolved.policyId, LEAVE_POLICY.annual)
})

test('a duplicate ledger entry that loses the race converges on the winner instead of double-crediting', async () => {
  const workspace = harness()
  const { db, accrual } = workspace

  await withBalance(workspace, 10)

  const original = db.leaveAccrual.create
  let threw = false
  db.leaveAccrual.create = async (args) => {
    if (threw === false && args.data.entryType === 'ADJUSTMENT') {
      threw = true
      // The competing request commits first, then this one loses the race on the unique key.
      await original(args)

      const error = new Error('duplicate key')
      error.code = 'P2002'
      error.meta = { target: ['employee_id', 'leave_type_id', 'period_year', 'entry_type', 'source_key'] }
      throw error
    }

    return original(args)
  }

  const first = await accrual.adjustBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 3,
    reason: 'one-off credit',
    operationKey: 'race-key-0001',
  })

  db.leaveAccrual.create = original

  const entries = await db.leaveAccrual.findMany({
    where: { employeeId: LEAVE_EMPLOYEE.standard, entryType: 'ADJUSTMENT' },
  })

  assert.equal(entries.length, 1, 'the retry reused the winning entry')
  assert.equal(Number(first.balance.availableDays), 13, 'three days were credited exactly once')
})

test('a unique violation inside a transaction surfaces as a retryable conflict, not a driver error', async () => {
  const ledger = createLeaveLedgerService()

  // PostgreSQL aborts a transaction at its first failed statement, so the convergence read above is
  // impossible inside one: it fails with 25P02 and says nothing about the ledger. The only honest
  // answer for the caller is that it must retry.
  const abortedTransaction = Object.assign(
    new Error('current transaction is aborted, commands ignored until end of transaction block'),
    { code: 'P2010', meta: { code: '25P02' } },
  )
  let reads = 0
  const db = {
    leaveAccrual: {
      async findFirst() {
        reads += 1
        if (reads === 1) return null
        throw abortedTransaction
      },
      async create() {
        throw Object.assign(new Error('duplicate key value violates unique constraint'), {
          code: 'P2002',
          meta: { target: ['employee_id', 'leave_type_id', 'period_year', 'entry_type', 'source_key'] },
        })
      },
    },
  }

  await assert.rejects(
    () =>
      ledger.append(db, {
        employeeId: LEAVE_EMPLOYEE.standard,
        leaveTypeId: LEAVE_TYPE.annual,
        periodYear: 2026,
        periodMonth: 12,
        entryType: 'ACCRUAL',
        sourceKey: '2026-12',
        days: 2,
      }),
    (error) => {
      assert.equal(error.name, 'ConflictError', 'the caller sees a conflict it can retry')
      assert.equal(error.statusCode, 409)
      assert.equal(error.code, 'CONFLICT')
      assert.match(error.message, /retry/i)
      return true
    },
  )
  assert.equal(reads, 2, 'the pre-check and the post-conflict read both ran')
})

test('a colliding application number is retried rather than failing the request', async () => {
  const workspace = harness()
  const { db, service } = workspace

  await withBalance(workspace)

  const original = db.leaveApplication.create
  let attempts = 0
  db.leaveApplication.create = async (args) => {
    attempts += 1
    if (attempts === 1) {
      const error = new Error('unique violation')
      error.code = 'P2002'
      error.meta = { target: ['application_number'] }
      throw error
    }

    return original(args)
  }

  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: EMPLOYEE_ACTOR,
    input: input(),
  })

  db.leaveApplication.create = original

  assert.equal(attempts, 2)
  assert.ok(created.application.applicationNumber.startsWith('LV-'))

  const applications = await db.leaveApplication.findMany({ where: { employeeId: LEAVE_EMPLOYEE.standard } })
  assert.equal(applications.length, 1)
})

test('a malformed identifier is refused as a validation error, not as a server failure', async () => {
  const workspace = harness()
  const { service } = workspace

  await withBalance(workspace)

  // The drivers raise on the uuid comparison before any handler can refuse the value, which used to
  // surface as a `500` on four leave routes while employees, branches and attendance answered `400`.
  const cases = [
    () => service.get({ user: { userId: USER.subject }, applicationId: 'not-a-uuid' }),
    () => service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, applicationId: 'not-a-uuid' }),
    () => service.withdraw({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, applicationId: 'not-a-uuid' }),
    () =>
      service.approve({
        applicationId: 'not-a-uuid',
        user: HR_USER,
        actor: HR_ACTOR,
      }),
  ]

  for (const attempt of cases) {
    await assert.rejects(attempt, (error) => {
      assert.equal(error.statusCode, 400)
      assert.equal(error.details[0].field, 'applicationId')
      return true
    })
  }
})

test('a decision computed against a stale row is refused and writes nothing', async () => {
  const workspace = harness()
  const { db, service } = workspace

  await withBalance(workspace)
  const applicationId = await submitted(workspace)

  const original = db.leaveApplication.updateMany
  db.leaveApplication.updateMany = async () => ({ count: 0 })

  await assert.rejects(
    () => service.approve({ applicationId, user: HR_USER, actor: HR_ACTOR }),
    (error) => error.name === 'ConflictError',
  )

  db.leaveApplication.updateMany = original

  const history = await db.leaveApplicationStatusHistory.findMany({ where: { leaveApplicationId: applicationId } })
  assert.equal(history.filter((row) => row.toStatus === 'APPROVED').length, 0)

  const application = await db.leaveApplication.findFirst({ where: { id: applicationId } })
  assert.equal(application.status, 'PENDING_APPROVAL')

  const records = await db.attendanceRecord.findMany({ where: { leaveApplicationId: applicationId } })
  assert.equal(records.length, 0)
})

test('probation confirmation and statutory verification are independent flags', async () => {
  const workspace = harness()
  const { configuration, db } = workspace

  const created = await configuration.createPolicy({
    actor: HR_ACTOR,
    input: {
      code: 'ANNUAL-TEST-INDEPENDENT',
      name: 'Annual leave — probation gated',
      leaveTypeId: LEAVE_TYPE.annual,
      entitlementUnit: 'WORKING_DAY',
      annualEntitlementDays: 10,
      accrualFrequency: 'MONTHLY',
      accrualAmount: 0.83,
      requiresConfirmation: true,
      requiresDocument: false,
      allowHalfDay: true,
      effectiveFrom: '2026-01-01',
    },
  })

  const row = await db.leavePolicy.findFirst({ where: { id: created.leavePolicy.id } })

  // No statutory figure is claimed, so the row is not "pending verification" — and the probation
  // flag is not evidence of a statutory floor.
  assert.equal(row.statutoryMinimumDays, null)
  // Not `NOT_APPLICABLE` either: nobody has assessed the statutory position of a policy that was
  // just written, and "not assessed" must not be published as "no obligation applies" (LM-R5-A).
  assert.equal(row.legalVerificationStatus, 'UNDER_REVIEW')
  assert.equal(row.requiresConfirmation, true)

})
