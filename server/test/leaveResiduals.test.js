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
  leaveAssignmentRow,
  leaveEmployeeRow,
  leavePolicyRow,
  leaveSeed,
} from './support/leaveFixtures.js'
import { createLeaveService } from '../src/services/leave.service.js'
import { createLeaveLedgerService } from '../src/services/leaveLedger.service.js'
import { createLeaveAccrualService } from '../src/services/leaveAccrual.service.js'
import { createLeaveAttendanceService } from '../src/services/leaveAttendance.service.js'
import { createLeaveConfigurationService } from '../src/services/leaveConfiguration.service.js'
import { createApprovalEngine } from '../src/services/approvalEngine.service.js'
import { createAuditService } from '../src/services/audit.service.js'

/**
 * The LM-R5 closeout findings that had no regression test.
 *
 * Each case drives a service and asserts the stored outcome: what was written, what was refused and
 * who the audit log says did it. None of them reads a helper to decide the answer.
 */

const TODAY = '2026-12-21'
const HR_USER = { userId: APPROVER.hr }
const HR_ACTOR = { userId: APPROVER.hr, ipAddress: '10.0.0.9', userAgent: 'hr-console' }
const EMPLOYEE_ACTOR = { userId: USER.subject, ipAddress: '10.0.0.7', userAgent: 'employee-portal' }
const EXEC_POLICY = '00000000-0000-7000-8000-0000000009a1'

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

  return { db, ledger, accrual, configuration, service }
}

function input({ startDate = '2026-12-21', endDate = '2026-12-22', leaveTypeId = LEAVE_TYPE.annual } = {}) {
  return { leaveTypeId, startDate, endDate, reason: 'a family commitment', portions: {} }
}

async function withBalance(workspace, days = 30, { employeeId = LEAVE_EMPLOYEE.standard } = {}) {
  await workspace.accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days,
  })
}

/** The message of the first validation problem, which is what a caller would read. */
function problemOf(error) {
  return (error.details ?? []).map((entry) => entry.message).join(' | ')
}

// 1. Batch accrual isolation --------------------------------------------------------------------

test("one employee's accrual failure is reported and neither rolls back nor hides the other's credit", async () => {
  const workspace = harness({
    seed: {
      employee: [leaveEmployeeRow(), leaveEmployeeRow({ id: LEAVE_EMPLOYEE.newHire, userId: null })],
      scheduleAssignment: [
        leaveAssignmentRow(),
        leaveAssignmentRow({ employeeId: LEAVE_EMPLOYEE.newHire }),
      ],
    },
  })
  const { db, accrual } = workspace

  // The second employee is already at the policy cap (30), so the November accrual would breach it.
  await withBalance(workspace, 30, { employeeId: LEAVE_EMPLOYEE.newHire })

  // Accrual runs in arrears: a December run credits November (LD-02).
  const report = await accrual.runMonthlyAccrual({
    user: HR_USER,
    actor: HR_ACTOR,
    periodYear: 2026,
    periodMonth: 12,
  })

  assert.equal(report.processed, 2)
  assert.equal(report.failed, 1)
  assert.equal(report.created, 1)
  assert.equal(report.failures.length, 1)
  assert.equal(report.failures[0].employeeId, LEAVE_EMPLOYEE.newHire)
  assert.match(report.failures[0].message, /caps the available balance at 30/)

  // The successful employee is credited exactly once, and the report counts what was written.
  const credited = await db.leaveAccrual.findMany({
    where: { employeeId: LEAVE_EMPLOYEE.standard, entryType: 'ACCRUAL' },
  })
  assert.equal(credited.length, 1)
  assert.equal(Number(credited[0].days), 1.75)
  assert.equal(credited[0].sourceKey, '2026-11')
  assert.equal(report.days, 1.75)

  // The failing employee gains no ledger row, so the balance the cap refused is still 30.
  const refused = await db.leaveAccrual.findMany({
    where: { employeeId: LEAVE_EMPLOYEE.newHire, entryType: 'ACCRUAL' },
  })
  assert.equal(refused.length, 0)

  const balance = await workspace.ledger.deriveCounters(db, {
    employeeId: LEAVE_EMPLOYEE.newHire,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    tolerateNegative: true,
  })
  assert.equal(balance.availableDays, 30)

  // The batch does not report success for the employee it could not credit.
  assert.equal(report.entries.filter((entry) => entry.employeeId === LEAVE_EMPLOYEE.newHire).length, 0)
})

// 2. Probation ----------------------------------------------------------------------------------

test('an unconfirmed employee cannot use a policy that requires confirmation, and can once confirmed', async () => {
  const workspace = harness({
    seed: {
      employee: [
        leaveEmployeeRow({ id: LEAVE_EMPLOYEE.standard, confirmationDate: null }),
        leaveEmployeeRow({ id: LEAVE_EMPLOYEE.newHire, userId: null, confirmationDate: dateValue('2025-01-01') }),
      ],
      leavePolicy: [leavePolicyRow({ requiresConfirmation: true })],
      scheduleAssignment: [
        leaveAssignmentRow(),
        leaveAssignmentRow({ employeeId: LEAVE_EMPLOYEE.newHire }),
      ],
    },
  })
  const { db, service } = workspace

  await withBalance(workspace)
  await withBalance(workspace, 30, { employeeId: LEAVE_EMPLOYEE.newHire })

  const blocked = await service.preview({ employeeId: LEAVE_EMPLOYEE.standard, input: input() })
  assert.equal(blocked.eligible, false)
  assert.equal(blocked.reason, 'PROBATION_NOT_CONFIRMED')

  await assert.rejects(
    () => service.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, input: input() }),
    (error) => {
      assert.match(problemOf(error), /PROBATION_NOT_CONFIRMED/)
      return true
    },
  )

  // Same policy, same type, same date: the confirmed employee is allowed, so the gate is the flag.
  const allowed = await service.preview({ employeeId: LEAVE_EMPLOYEE.newHire, input: input() })
  assert.equal(allowed.eligible, true)
  await service.create({ employeeId: LEAVE_EMPLOYEE.newHire, actor: EMPLOYEE_ACTOR, input: input() })

  // Confirming the employee opens the same policy for them.
  await db.employee.update({
    where: { id: LEAVE_EMPLOYEE.standard },
    data: { confirmationDate: dateValue('2026-12-01') },
  })

  const confirmed = await service.preview({ employeeId: LEAVE_EMPLOYEE.standard, input: input() })
  assert.equal(confirmed.eligible, true)
  const created = await service.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, input: input() })
  assert.equal(created.application.status, 'DRAFT')
})

// 3. Override precedence -----------------------------------------------------------------------

test('an employee override beats the scoped policy, and only for the employee it names', async () => {
  const workspace = harness({
    seed: {
      leavePolicy: [
        leavePolicyRow(),
        // Factory-scoped, so scope resolution cannot offer it to an office employee at all.
        leavePolicyRow({
          id: EXEC_POLICY,
          code: 'ANNUAL-EXEC',
          establishmentType: 'FACTORY',
          annualEntitlementDays: 30,
          statutoryMinimumDays: null,
          legalVerificationStatus: 'UNDER_REVIEW',
          statutoryNote: null,
        }),
      ],
      employee: [leaveEmployeeRow(), leaveEmployeeRow({ id: LEAVE_EMPLOYEE.newHire, userId: null })],
      scheduleAssignment: [
        leaveAssignmentRow(),
        leaveAssignmentRow({ employeeId: LEAVE_EMPLOYEE.newHire }),
      ],
    },
  })
  const { db, configuration, service } = workspace

  await withBalance(workspace)
  await withBalance(workspace, 30, { employeeId: LEAVE_EMPLOYEE.newHire })

  const before = await service.preview({ employeeId: LEAVE_EMPLOYEE.standard, input: input() })
  assert.equal(before.policySource, 'SCOPE')
  assert.equal(before.policyId, LEAVE_POLICY.annual)
  assert.equal(before.statutory.effectiveEntitlementDays, 21)

  await configuration.assignOverride({
    actor: HR_ACTOR,
    input: {
      employeeId: LEAVE_EMPLOYEE.standard,
      leavePolicyId: EXEC_POLICY,
      effectiveFrom: '2026-01-01',
      overrideReason: 'approved executive package',
    },
  })

  const after = await service.preview({ employeeId: LEAVE_EMPLOYEE.standard, input: input() })
  assert.equal(after.policySource, 'EMPLOYEE_OVERRIDE')
  assert.equal(after.policyId, EXEC_POLICY)
  assert.equal(after.statutory.effectiveEntitlementDays, 30)

  // The override is per employee: the other employee still resolves the scoped policy.
  const other = await service.preview({ employeeId: LEAVE_EMPLOYEE.newHire, input: input() })
  assert.equal(other.policySource, 'SCOPE')
  assert.equal(other.policyId, LEAVE_POLICY.annual)

  // An override that has not started yet is ignored rather than treated as a revocation.
  const future = await configuration.assignOverride({
    actor: HR_ACTOR,
    input: {
      employeeId: LEAVE_EMPLOYEE.newHire,
      leavePolicyId: EXEC_POLICY,
      effectiveFrom: '2027-01-01',
      overrideReason: 'starts next year',
    },
  })
  assert.ok(future.override.id)
  const stillScoped = await service.preview({ employeeId: LEAVE_EMPLOYEE.newHire, input: input() })
  assert.equal(stillScoped.policySource, 'SCOPE')
  assert.equal(stillScoped.policyId, LEAVE_POLICY.annual)

  // The draft records the policy that was in force, which is the override.
  const created = await service.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, input: input() })
  assert.equal(created.application.leavePolicyId, EXEC_POLICY)

  const overrides = await db.employeeLeavePolicy.findMany({ where: { employeeId: LEAVE_EMPLOYEE.standard } })
  assert.equal(overrides.length, 1)
})

// 4. Termination -------------------------------------------------------------------------------

test('a draft cannot be submitted once the employment has ended', async () => {
  const workspace = harness()
  const { db, service } = workspace

  await withBalance(workspace)

  const created = await service.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, input: input() })

  // The employment ends the day before the leave would start, after the draft was written.
  await db.employee.update({
    where: { id: LEAVE_EMPLOYEE.standard },
    data: { terminationDate: dateValue('2026-12-20') },
  })

  await assert.rejects(
    () => service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, applicationId: created.application.id }),
    (error) => {
      assert.match(problemOf(error), /employment ends on 2026-12-20/)
      return true
    },
  )

  // The refusal is complete: the draft is untouched and no approval request was opened.
  const stored = await db.leaveApplication.findFirst({ where: { id: created.application.id } })
  assert.equal(stored.status, 'DRAFT')
  assert.equal(stored.approvalRequestId, null)
  assert.equal((await db.approvalRequest.findMany()).length, 0)

  // A new request for a range after the termination date is refused at creation too.
  await assert.rejects(
    () =>
      service.create({
        employeeId: LEAVE_EMPLOYEE.standard,
        actor: EMPLOYEE_ACTOR,
        input: input({ startDate: '2026-12-28', endDate: '2026-12-29' }),
      }),
    (error) => {
      assert.match(problemOf(error), /employment ends on 2026-12-20/)
      return true
    },
  )
})

// 5. noticeDays --------------------------------------------------------------------------------

test('the policy notice period is counted in calendar days from today', async () => {
  const workspace = harness({ seed: { leavePolicy: [leavePolicyRow({ noticeDays: 7 })] } })
  const { service } = workspace

  await withBalance(workspace)

  // Tomorrow is one day of notice, not seven.
  await assert.rejects(
    () => service.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, input: input({ startDate: '2026-12-22', endDate: '2026-12-23' }) }),
    (error) => {
      assert.match(problemOf(error), /requires 7 day\(s\) of notice/)
      return true
    },
  )

  const preview = await service.preview({ employeeId: LEAVE_EMPLOYEE.standard, input: input({ startDate: '2026-12-22', endDate: '2026-12-23' }) })
  assert.equal(preview.eligible, true)

  // Exactly seven days ahead is enough; the check is `< noticeDays`, not `<=`.
  const accepted = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: EMPLOYEE_ACTOR,
    input: input({ startDate: '2026-12-28', endDate: '2026-12-29' }),
  })
  assert.equal(accepted.application.totalDays, 2)
})

// 6. maxDaysPerRequest -------------------------------------------------------------------------

test('a policy maximum per request refuses the longer request and accepts one at the limit', async () => {
  const workspace = harness({ seed: { leavePolicy: [leavePolicyRow({ maxDaysPerRequest: 2 })] } })
  const { service } = workspace

  await withBalance(workspace)

  assert.equal(
    (await service.preview({ employeeId: LEAVE_EMPLOYEE.standard, input: input({ startDate: '2026-12-21', endDate: '2026-12-22' }) }))
      .workingDays,
    2,
  )

  await assert.rejects(
    () => service.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, input: input({ startDate: '2026-12-21', endDate: '2026-12-23' }) }),
    (error) => {
      assert.match(problemOf(error), /allows at most 2 day\(s\) per request/)
      return true
    },
  )

  const accepted = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: EMPLOYEE_ACTOR,
    input: input({ startDate: '2026-12-21', endDate: '2026-12-22' }),
  })
  assert.equal(accepted.application.totalDays, 2)
})

// 7. maxConsecutiveDays ------------------------------------------------------------------------

test('the leave type consecutive-day limit refuses a longer run', async () => {
  const workspace = harness({
    seed: {
      leavePolicy: [leavePolicyRow({ maxDaysPerRequest: null })],
      leaveType: [
        {
          id: LEAVE_TYPE.annual,
          code: 'ANNUAL',
          name: 'Annual leave',
          isPaid: true,
          requiresDocument: false,
          requiresApproval: true,
          allowHalfDay: true,
          genderRestriction: null,
          maxConsecutiveDays: 2,
          isActive: true,
        },
      ],
    },
  })
  const { service } = workspace

  await withBalance(workspace)

  await assert.rejects(
    () => service.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, input: input({ startDate: '2026-12-21', endDate: '2026-12-23' }) }),
    (error) => {
      assert.match(problemOf(error), /Annual leave allows at most 2 consecutive day\(s\)/)
      return true
    },
  )

  const accepted = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: EMPLOYEE_ACTOR,
    input: input({ startDate: '2026-12-21', endDate: '2026-12-22' }),
  })
  assert.equal(accepted.application.totalDays, 2)
})

// 8. Audit identity ----------------------------------------------------------------------------

test('the audit log names the employee, the administrator and the system for what each did', async () => {
  const workspace = harness()
  const { db, service, accrual } = workspace

  await withBalance(workspace, 30)

  const created = await service.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, input: input() })
  await service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: EMPLOYEE_ACTOR, applicationId: created.application.id })
  await service.approve({ applicationId: created.application.id, user: HR_USER, actor: HR_ACTOR })

  // Self-service: the session principal, not the employee id from the body, is on the row.
  const employeeRows = await db.auditLog.findMany({
    where: { module: 'LEAVE', entityId: created.application.id, actorUserId: USER.subject },
  })
  assert.ok(employeeRows.length >= 2, 'create and submit are both attributed to the employee')
  for (const row of employeeRows) {
    assert.equal(row.actorType, 'USER')
    assert.equal(row.ipAddress, EMPLOYEE_ACTOR.ipAddress)
    assert.equal(row.userAgent, EMPLOYEE_ACTOR.userAgent)
  }

  // Administrative: the decision names the HR user who made it, and nobody else.
  const decisionRows = await db.auditLog.findMany({
    where: { module: 'LEAVE', entityId: created.application.id, action: 'APPROVE' },
  })
  assert.ok(decisionRows.length >= 1)
  for (const row of decisionRows) {
    assert.equal(row.actorUserId, APPROVER.hr)
    assert.equal(row.actorType, 'USER')
    assert.equal(row.ipAddress, HR_ACTOR.ipAddress)
  }

  // Background: the batch records the operator who asked for it, and the days it wrote are audited
  // to SYSTEM because no human signed them.
  const report = await accrual.runMonthlyAccrual({
    user: HR_USER,
    actor: HR_ACTOR,
    periodYear: 2026,
    periodMonth: 12,
  })
  assert.equal(report.created >= 1, true)

  const systemRows = await db.auditLog.findMany({
    where: { module: 'LEAVE', entityType: 'leave_accrual', actorType: 'SYSTEM' },
  })
  assert.equal(systemRows.length, report.created)
  for (const row of systemRows) {
    assert.equal(row.actorUserId, null)
    assert.match(row.reason, /^System credited 1\.75 day\(s\)/)
  }

  const batchRows = await db.auditLog.findMany({
    where: { module: 'LEAVE', entityType: 'leave_accrual', actorUserId: APPROVER.hr },
  })
  assert.equal(batchRows.length, report.created)
  for (const row of batchRows) {
    assert.equal(row.actorType, 'USER')
    assert.match(row.reason, /^Monthly accrual for 2026-11/)
  }

  // The ledger rows the system wrote carry no actor at all.
  const entries = await db.leaveAccrual.findMany({ where: { entryType: 'ACCRUAL', periodYear: 2026 } })
  assert.ok(entries.length >= 1)
  for (const entry of entries) assert.equal(entry.actorUserId, null)
})
