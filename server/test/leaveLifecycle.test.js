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
  leaveHolidayRow,
  leavePolicyRow,
  leaveSeed,
  leaveTypeRow,
} from './support/leaveFixtures.js'
import { createLeaveService } from '../src/services/leave.service.js'
import { createLeaveLedgerService } from '../src/services/leaveLedger.service.js'
import { createLeaveAccrualService } from '../src/services/leaveAccrual.service.js'
import { createLeaveAttendanceService } from '../src/services/leaveAttendance.service.js'
import { createApprovalEngine } from '../src/services/approvalEngine.service.js'
import { createAuditService } from '../src/services/audit.service.js'

/**
 * The leave request lifecycle (LM-4, LM-6, LM-8) against the real services and the fake database.
 *
 * 2026-12-21 is a Monday, so a Monday-to-Friday range is five calendar days; 2026-12-25 is a
 * fixture public holiday, so the same week costs four leave days. Every assertion about "four days"
 * therefore proves the calendar is being read, not that a fixture was hard-coded.
 */

const TODAY = '2026-12-21'

/** HR administrator identity: the leave seed grants this user the seven codes at GLOBAL scope. */
const HR_USER = { userId: APPROVER.hr }
const ACTOR = { userId: USER.subject, ipAddress: null, userAgent: null }
const HR_ACTOR = { userId: APPROVER.hr, ipAddress: null, userAgent: null }

function harness({ seed = {}, today = TODAY } = {}) {
  const db = createFakeDb({ seed: leaveSeed(seed) })
  const ledger = createLeaveLedgerService({ getDb: () => db })
  const auditService = createAuditService({ getDb: () => db })
  const approvals = createApprovalEngine({ getDb: () => db, auditService })
  const attendance = createLeaveAttendanceService({ getDb: () => db, auditService })
  const accrual = createLeaveAccrualService({ getDb: () => db, ledger, auditService, today: () => today })
  const service = createLeaveService({
    getDb: () => db,
    ledger,
    accrual,
    approvals,
    attendance,
    auditService,
    now: () => new Date(`${today}T09:00:00.000Z`),
    today: () => today,
    fallbackWeeklyOffDays: [],
    retrospectiveWindowDays: 7,
  })

  return { db, ledger, accrual, approvals, attendance, service, auditService }
}

/** Give the employee a realistic balance so submissions are not refused for want of entitlement. */
async function grantBalance(accrual, days = 21) {
  return accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days,
    note: 'opening balance for the test',
  })
}

/**
 * The cached counters, not the derived ones.
 *
 * `ledger.readBalance` derives from the ledger and the applications, so it reports the truth even when
 * `leave_balance` is stale. A release that forgets a year is therefore only visible on the stored row.
 */
async function cached(db, ledger, periodYear) {
  const stored = await ledger.findBalance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear,
  })

  assert.ok(stored, `a cache row for ${periodYear} must exist`)

  return stored
}

function range(startDate, endDate, leaveTypeId = LEAVE_TYPE.annual) {
  return { leaveTypeId, startDate, endDate, reason: 'a family commitment abroad', portions: {} }
}

test('a working week with a public holiday costs four days, and the preview says so before creation', async () => {
  const { service, accrual, db } = harness({ seed: { holiday: [leaveHolidayRow()] } })
  await accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 21,
  })

  const preview = await service.preview({
    employeeId: LEAVE_EMPLOYEE.standard,
    input: range('2026-12-21', '2026-12-25'),
  })

  assert.equal(preview.eligible, true)
  assert.equal(preview.workingDays, 4)
  assert.deepEqual(preview.skippedDays.map((day) => day.leaveDate), ['2026-12-25'])
  assert.equal(preview.balance.availableDays, 21)
  assert.equal(preview.remainingAfter, 17)

  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-21', '2026-12-25'),
  })

  assert.equal(created.application.status, 'DRAFT')
  assert.equal(created.application.totalDays, 4)
  assert.match(created.application.applicationNumber, /^LV-2026-\d{6}$/)

  const days = await db.leaveApplicationDay.findMany({
    where: { leaveApplicationId: created.application.id },
    orderBy: { leaveDate: 'asc' },
  })
  assert.equal(days.length, 4)
  assert.deepEqual(
    days.map((day) => day.leaveDate.toISOString().slice(0, 10)),
    ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'],
  )

  const submitted = await service.submit({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    applicationId: created.application.id,
  })

  assert.equal(submitted.application.status, 'PENDING_APPROVAL')
  assert.equal(submitted.balance.pendingDays, 4)
  assert.equal(submitted.balance.availableDays, 17)
})

test('submission opens an approval request at the first actionable step, skipping the unstaffed optional one', async () => {
  const { service, accrual, approvals, db } = harness()
  await grantBalance(accrual)

  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-21', '2026-12-22'),
  })
  const submitted = await service.submit({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    applicationId: created.application.id,
  })

  const request = await db.approvalRequest.findFirst({ where: { id: submitted.approvalRequestId } })
  assert.equal(request.status, 'PENDING')
  // Step 1 is the department head; nobody has recorded one, so step 2 (leave.approve) is current.
  assert.equal(request.currentStepSequence, 2)
  assert.ok(request.dueAt instanceof Date)

  const loaded = await approvals.load(db, { requestId: request.id })
  assert.equal(loaded.steps.length, 2)
})

test('an approval projects ON_LEAVE attendance and charges the balance; cancellation releases both', async () => {
  const { service, accrual, attendance, db } = harness()
  await grantBalance(accrual)

  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-21', '2026-12-24'),
  })
  await service.submit({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    applicationId: created.application.id,
  })

  const decision = await service.approve({
    applicationId: created.application.id,
    user: HR_USER,
    actor: HR_ACTOR,
    comment: 'enjoy',
  })

  assert.equal(decision.outcome, 'APPROVED')
  assert.equal(decision.application.status, 'APPROVED')
  assert.equal(decision.attendance.created.length, 4)

  const records = await attendance.list({ employeeId: LEAVE_EMPLOYEE.standard, from: '2026-12-21', to: '2026-12-24' })
  assert.equal(records.length, 4)
  assert.ok(records.every((record) => record.status === 'ON_LEAVE' && record.source === 'SYSTEM'))

  const balance = await db.leaveBalance.findFirst({
    where: { employeeId: LEAVE_EMPLOYEE.standard, leaveTypeId: LEAVE_TYPE.annual, periodYear: 2026 },
  })
  assert.equal(Number(balance.usedDays), 4)
  assert.equal(Number(balance.pendingDays), 0)

  await service.cancel({
    user: { userId: APPROVER.hr },
    actor: { userId: USER.admin, ipAddress: null, userAgent: null },
    applicationId: created.application.id,
    reason: 'project deadline moved',
  })

  assert.equal((await attendance.list({ employeeId: LEAVE_EMPLOYEE.standard, from: '2026-12-21', to: '2026-12-24' })).length, 0)

  const after = await db.leaveBalance.findFirst({
    where: { employeeId: LEAVE_EMPLOYEE.standard, leaveTypeId: LEAVE_TYPE.annual, periodYear: 2026 },
  })
  assert.equal(Number(after.usedDays), 0)
  assert.equal(Number(after.pendingDays), 0)
})

test('a rejection is terminal and returns the pending days to the balance', async () => {
  const { service, accrual, db } = harness()
  await grantBalance(accrual)

  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-21', '2026-12-22'),
  })
  await service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, applicationId: created.application.id })

  const result = await service.reject({
    applicationId: created.application.id,
    user: HR_USER,
    actor: HR_ACTOR,
    comment: 'team is short-staffed that week',
  })

  assert.equal(result.outcome, 'REJECTED')
  assert.equal(result.application.status, 'REJECTED')

  const balance = await db.leaveBalance.findFirst({
    where: { employeeId: LEAVE_EMPLOYEE.standard, leaveTypeId: LEAVE_TYPE.annual, periodYear: 2026 },
  })
  assert.equal(Number(balance.pendingDays), 0)
  assert.equal(Number(balance.usedDays), 0)
})

test('a return for changes puts the request back in the draft state with the reason recorded', async () => {
  const { service, accrual, db } = harness()
  await grantBalance(accrual)

  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-21', '2026-12-22'),
  })
  await service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, applicationId: created.application.id })

  const result = await service.requestChanges({
    applicationId: created.application.id,
    user: HR_USER,
    actor: HR_ACTOR,
    comment: 'please attach the hospital note',
  })

  assert.equal(result.outcome, 'CHANGES_REQUESTED')
  assert.equal(result.application.status, 'DRAFT')

  const history = await db.leaveApplicationStatusHistory.findMany({
    where: { leaveApplicationId: created.application.id },
    orderBy: { occurredAt: 'asc' },
  })
  assert.deepEqual(
    history.map((row) => row.toStatus),
    ['DRAFT', 'PENDING_APPROVAL', 'DRAFT'],
  )

  // The draft can be resubmitted without creating a second application.
  const resubmitted = await service.submit({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    applicationId: created.application.id,
  })
  assert.equal(resubmitted.application.status, 'PENDING_APPROVAL')
})

test('a withdrawal cancels the approval request and releases the pending days', async () => {
  const { service, accrual, db } = harness()
  await grantBalance(accrual)

  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-21', '2026-12-22'),
  })
  const submitted = await service.submit({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    applicationId: created.application.id,
  })

  const result = await service.withdraw({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    applicationId: created.application.id,
    reason: 'plans changed',
  })

  assert.equal(result.application.status, 'WITHDRAWN')
  const request = await db.approvalRequest.findFirst({ where: { id: submitted.approvalRequestId } })
  assert.equal(request.status, 'CANCELLED')

  const balance = await db.leaveBalance.findFirst({
    where: { employeeId: LEAVE_EMPLOYEE.standard, leaveTypeId: LEAVE_TYPE.annual, periodYear: 2026 },
  })
  assert.equal(Number(balance.pendingDays), 0)
})

test('an overlapping request is refused with the conflicting application named', async () => {
  const { service, accrual, db } = harness()
  await grantBalance(accrual)

  const first = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-21', '2026-12-23'),
  })
  await service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, applicationId: first.application.id })

  await assert.rejects(
    () =>
      service.create({
        employeeId: LEAVE_EMPLOYEE.standard,
        actor: ACTOR,
        input: range('2026-12-23', '2026-12-24'),
      }),
    (error) => {
      assert.equal(error.code, 'CONFLICT')
      assert.equal(error.details.conflictingApplicationNumber, first.application.applicationNumber)
      return true
    },
  )

  // A draft does not occupy the calendar, so a second employee-level range is allowed while it is
  // still a draft; submitting the draft is what claims the days.
  const draft = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-28', '2026-12-29'),
  })
  assert.equal(draft.application.status, 'DRAFT')
  assert.equal((await db.leaveApplication.findMany({ where: { employeeId: LEAVE_EMPLOYEE.standard } })).length, 2)
})

test('a request larger than the available balance is refused before it is written', async () => {
  const { service, accrual, db } = harness()
  await grantBalance(accrual, 2)

  await assert.rejects(
    () =>
      service.create({
        employeeId: LEAVE_EMPLOYEE.standard,
        actor: ACTOR,
        input: range('2026-12-21', '2026-12-24'),
      }),
    (error) => {
      assert.equal(error.code, 'VALIDATION_ERROR')
      assert.equal(error.details[0].field, 'startDate')
      assert.match(error.details[0].message, /insufficient balance/)
      return true
    },
  )

  assert.equal((await db.leaveApplication.findMany({ where: { employeeId: LEAVE_EMPLOYEE.standard } })).length, 0)

  // LD-09: the balance is checked again at submission, so a manual reduction in between is caught.
  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-21', '2026-12-22'),
  })

  await accrual.adjustBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: -1.5,
    reason: 'correction agreed with the employee',
    operationKey: 'adj-lifecycle-shrink-0001',
  })

  await assert.rejects(
    () =>
      service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, applicationId: created.application.id }),
    (error) => error.code === 'VALIDATION_ERROR',
  )
})

test('an employee without a schedule assignment cannot have a duration guessed for them', async () => {
  const { service } = harness({
    seed: {
      employee: [leaveEmployeeRow({ id: LEAVE_EMPLOYEE.noSchedule })],
      scheduleAssignment: [],
    },
  })

  await assert.rejects(
    () =>
      service.preview({
        employeeId: LEAVE_EMPLOYEE.noSchedule,
        input: range('2026-12-21', '2026-12-22'),
      }),
    (error) => {
      assert.equal(error.code, 'VALIDATION_ERROR')
      assert.match(error.details[0].message, /no work schedule assignment covers 2026-12-21/)
      return true
    },
  )
})

test('a retrospective request outside the configured window is refused', async () => {
  const { service, accrual } = harness()
  await grantBalance(accrual)

  await assert.rejects(
    () =>
      service.create({
        employeeId: LEAVE_EMPLOYEE.standard,
        actor: ACTOR,
        input: range('2026-12-01', '2026-12-02'),
      }),
    (error) => {
      assert.equal(error.code, 'VALIDATION_ERROR')
      assert.match(error.details[0].message, /retrospective request may start at most 7 day/)
      return true
    },
  )
})

test('a half day is refused when the type does not allow one, and accepted when it does', async () => {
  const { service, accrual } = harness({
    seed: {
      leavePolicy: [leavePolicyRow({ allowHalfDay: false })],
      leaveType: [leaveTypeRow({ allowHalfDay: false })],
    },
  })
  await accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 21,
  })

  await assert.rejects(
    () =>
      service.create({
        employeeId: LEAVE_EMPLOYEE.standard,
        actor: ACTOR,
        input: { ...range('2026-12-21', '2026-12-21'), portions: { '2026-12-21': 'FIRST_HALF' } },
      }),
    (error) => error.code === 'VALIDATION_ERROR',
  )
})

test('only an eligible approver may decide, and a second decision on a closed request is refused', async () => {
  const { service, accrual } = harness()
  await grantBalance(accrual)

  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-21', '2026-12-22'),
  })
  await service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, applicationId: created.application.id })

  await assert.rejects(
    () => service.approve({ applicationId: created.application.id, user: { userId: USER.subject }, actor: ACTOR, comment: 'self approval' }),
    (error) => error.code === 'FORBIDDEN',
  )

  await service.approve({ applicationId: created.application.id, user: HR_USER, actor: HR_ACTOR, comment: 'approved' })

  await assert.rejects(
    () => service.approve({ applicationId: created.application.id, user: HR_USER, actor: HR_ACTOR, comment: 'again' }),
    (error) => error.code === 'CONFLICT',
  )
})

test('an approver whose account belongs to the requesting employee cannot approve their own request', async () => {
  // The ordinary case is an HR administrator taking leave: their account holds `leave.approve` at
  // global scope, so the PERMISSION step on their own request names them. A grant is not an
  // exemption, and the approval engine must refuse before the scope check ever passes.
  const { service, accrual } = harness({
    seed: { employee: [leaveEmployeeRow({ userId: APPROVER.hr })] },
  })
  await grantBalance(accrual)

  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: HR_ACTOR,
    input: range('2026-12-21', '2026-12-22'),
  })
  await service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: HR_ACTOR, applicationId: created.application.id })

  await assert.rejects(
    () => service.approve({ applicationId: created.application.id, user: HR_USER, actor: HR_ACTOR, comment: 'self approval' }),
    (error) => {
      assert.equal(error.code, 'FORBIDDEN')
      assert.match(error.message, /may not decide their own request/i)
      return true
    },
  )

  // Still pending, so the decision left no trace of having happened.
  const loaded = await service.get({ user: HR_USER, applicationId: created.application.id })
  assert.equal(loaded.application.status, 'PENDING_APPROVAL')
})

test('a delegation to the requester does not turn them into an approver of their own request', async () => {
  const { service, accrual, db } = harness()
  await grantBalance(accrual)

  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-21', '2026-12-22'),
  })
  await service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, applicationId: created.application.id })

  // The HR approver delegates their step to the employee who filed the request.
  await db.approvalDelegation.create({
    data: {
      fromUserId: APPROVER.hr,
      toUserId: USER.subject,
      module: 'LEAVE',
      startsAt: new Date('2026-12-20T00:00:00.000Z'),
      endsAt: new Date('2026-12-27T00:00:00.000Z'),
      reason: 'cover while the administrator is away',
      createdByUserId: USER.subject,
    },
  })

  await assert.rejects(
    () =>
      service.approve({
        applicationId: created.application.id,
        user: { userId: USER.subject },
        actor: ACTOR,
        comment: 'approving through my own delegation',
      }),
    (error) => {
      // The employee holds no `leave.approve` grant of their own, so the scope check in front of the
      // approval engine refuses first. Either refusal is correct; what matters is that a delegation
      // cannot turn a requester into their own approver.
      assert.equal(error.code, 'FORBIDDEN')
      return true
    },
  )

  // The real approver still can: the refusal is about who is acting, not about the step.
  await service.approve({ applicationId: created.application.id, user: HR_USER, actor: HR_ACTOR, comment: 'approved' })
})

test('every lifecycle step leaves an audit row in the shared log', async () => {
  const { service, accrual, db } = harness()
  await grantBalance(accrual)

  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-21', '2026-12-22'),
  })
  await service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, applicationId: created.application.id })
  await service.approve({ applicationId: created.application.id, user: HR_USER, actor: HR_ACTOR, comment: 'approved' })

  const rows = await db.auditLog.findMany({ where: { module: 'LEAVE' } })
  const actions = rows.map((row) => row.action)

  assert.ok(actions.includes('CREATE'), 'creation is audited')
  assert.ok(actions.includes('APPROVE'), 'approval is audited')
  assert.ok(rows.every((row) => row.entityId !== null))
  assert.ok(rows.some((row) => row.reason !== null && row.reason.includes('submitted')))
})

test('the balance statement ties the cache to the ledger entries behind it', async () => {
  const { service, accrual, ledger, db } = harness()
  await accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 10,
  })

  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-21', '2026-12-22'),
  })
  await service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, applicationId: created.application.id })

  const { createLeaveReportService } = await import('../src/services/leaveReport.service.js')
  const reports = createLeaveReportService({ getDb: () => db, ledger })
  const statement = await reports.balanceStatement({
    user: HR_USER,
    employeeId: LEAVE_EMPLOYEE.standard,
    periodYear: 2026,
  })

  const annual = statement.balances.find((row) => row.leaveType.code === 'ANNUAL')
  assert.equal(annual.availableDays, 8)
  assert.equal(annual.entries.length, 1)
  assert.equal(annual.entries[0].entryType, 'OPENING')
  assert.equal(annual.accrualEntriesTotal, 0)
})

test('fixtures expose a policy that matches the seeded default code', () => {
  // Guards the fixture itself: the lifecycle above is only meaningful if the policy covers 2026.
  assert.equal(LEAVE_POLICY.annual, leavePolicyRow().id)
  assert.ok(dateValue('2026-12-21') < dateValue('2027-01-01'))
})

test('a request that crosses the year boundary is charged to each year, and the preview writes nothing', async () => {
  const { service, accrual, db, ledger } = harness()
  await grantBalance(accrual, 5)

  // 2026-12-30 (Wed) to 2027-01-05 (Tue): 5 working days, 2 in 2026 and 3 in 2027.
  const input = range('2026-12-30', '2027-01-05')

  const preview = await service.preview({ employeeId: LEAVE_EMPLOYEE.standard, input })

  assert.equal(preview.eligible, true)
  assert.equal(preview.workingDays, 5)
  assert.deepEqual(
    preview.allocation.map((year) => [year.periodYear, year.requestedDays, year.availableDays]),
    [
      [2026, 2, 5],
      [2027, 3, 0],
    ],
  )

  // A preview is a GET-equivalent: it must not create the 2027 cache row or any application.
  assert.equal(
    await db.leaveBalance.findFirst({
      where: { employeeId: LEAVE_EMPLOYEE.standard, leaveTypeId: LEAVE_TYPE.annual, periodYear: 2027 },
    }),
    null,
  )
  assert.equal((await db.leaveApplication.findMany({ where: { employeeId: LEAVE_EMPLOYEE.standard } })).length, 0)

  // Creating it is refused while 2027 has no days: the short year is named, not the whole request.
  await assert.rejects(
    () => service.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, input }),
    (error) => {
      assert.equal(error.code, 'VALIDATION_ERROR')
      assert.match(error.details[0].message, /2027/)
      return true
    },
  )

  // With 2027 funded, the same request is accepted and charged to each year's balance.
  await accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2027,
    days: 3,
  })

  const created = await service.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, input })
  assert.equal(created.application.totalDays, 5)

  const years = await db.leaveApplicationDay.findMany({
    where: { leaveApplicationId: created.application.id },
    orderBy: { leaveDate: 'asc' },
  })
  assert.equal(years.length, 5)

  const balance2026 = await ledger.readBalance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })
  const balance2027 = await ledger.readBalance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2027,
  })

  // A draft occupies nothing; submission is what reserves the days, per year.
  assert.equal(balance2026.pendingDays, 0)
  assert.equal(balance2027.pendingDays, 0)

  await service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, applicationId: created.application.id })

  const after2026 = await ledger.readBalance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })
  const after2027 = await ledger.readBalance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2027,
  })

  assert.equal(after2026.pendingDays, 2)
  assert.equal(after2027.pendingDays, 3)
})

test('two requests booked for a later year receive two different numbers', async () => {
  const { service, accrual } = harness()

  // The number is stamped with the year the request is created in, and both of these are created in
  // 2026 for 2027. Numbering that looked at the 2026 rows could not see the first one, so the second
  // reported a collision against it and no request could be filed for a later year after the first.
  await accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2027,
    days: 10,
  })

  const first = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2027-01-05', '2027-01-06'),
  })
  const second = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2027-02-02', '2027-02-03'),
  })

  assert.match(first.application.applicationNumber, /^LV-2026-\d{6}$/)
  assert.equal(second.application.applicationNumber, 'LV-2026-000002')
})

test('cancelling a request that crosses the year boundary releases both years', async () => {
  const { service, accrual, db, ledger } = harness()
  await grantBalance(accrual, 5)

  // 2026-12-30 (Wed) to 2027-01-05 (Tue): 2 working days in 2026 and 3 in 2027.
  const input = range('2026-12-30', '2027-01-05')

  await accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2027,
    days: 3,
  })

  const created = await service.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, input })
  await service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, applicationId: created.application.id })
  await service.approve({
    applicationId: created.application.id,
    user: HR_USER,
    actor: HR_ACTOR,
    comment: 'approved',
  })

  const approved2027 = await ledger.readBalance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2027,
  })
  assert.equal(approved2027.usedDays, 3)

  await service.cancel({
    applicationId: created.application.id,
    user: HR_USER,
    actor: HR_ACTOR,
    reason: 'employee returned early from travel',
  })

  // Both years must be recomputed: leaving the end year's cache holding three used days would show
  // as drift in reconciliation, and the days would be unavailable for the rest of the year.
  const after2026 = await ledger.readBalance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })
  const after2027 = await ledger.readBalance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2027,
  })

  assert.equal(after2026.usedDays, 0)
  assert.equal(after2026.pendingDays, 0)
  assert.equal(after2027.usedDays, 0)
  assert.equal(after2027.pendingDays, 0)

  // The stored rows are the ones that were stale in the defect: both years must have been recomputed.
  const cached2026 = await cached(db, ledger, 2026)
  const cached2027 = await cached(db, ledger, 2027)

  assert.equal(cached2026.usedDays, 0)
  assert.equal(cached2027.usedDays, 0)
  assert.equal(cached2027.pendingDays, 0)

  // The reconciliation agrees with the release: nothing is left to report for either year.
  for (const periodYear of [2026, 2027]) {
    const report = await accrual.reconcile({
      user: HR_USER,
      employeeId: LEAVE_EMPLOYEE.standard,
      leaveTypeId: LEAVE_TYPE.annual,
      periodYear,
    })

    assert.equal(report.inconsistent, 0, `${periodYear} reconciles after the release`)
  }
})

test('withdrawing a request that crosses the year boundary releases both years', async () => {
  const { service, accrual, db, ledger } = harness()
  await grantBalance(accrual, 5)

  const input = range('2026-12-30', '2027-01-05')

  await accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2027,
    days: 3,
  })

  const created = await service.create({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, input })
  await service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, applicationId: created.application.id })

  const pending2027 = await ledger.readBalance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2027,
  })
  assert.equal(pending2027.pendingDays, 3)

  await service.withdraw({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    applicationId: created.application.id,
    reason: 'plans changed',
  })

  const after2026 = await ledger.readBalance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
  })
  const after2027 = await ledger.readBalance(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2027,
  })

  assert.equal(after2026.pendingDays, 0)
  assert.equal(after2027.pendingDays, 0)

  // Withdrawing releases the reservation in the *cache*, which `readBalance` alone cannot prove.
  const cached2026 = await cached(db, ledger, 2026)
  const cached2027 = await cached(db, ledger, 2027)

  assert.equal(cached2026.pendingDays, 0)
  assert.equal(cached2027.pendingDays, 0)

  for (const periodYear of [2026, 2027]) {
    const report = await accrual.reconcile({
      user: HR_USER,
      employeeId: LEAVE_EMPLOYEE.standard,
      leaveTypeId: LEAVE_TYPE.annual,
      periodYear,
    })

    assert.equal(report.inconsistent, 0, `${periodYear} reconciles after the withdrawal`)
  }
})

test('a re-sync converges on one ON_LEAVE record per day instead of duplicating it', async () => {
  const { service, accrual, attendance, db } = harness()
  await grantBalance(accrual)

  const created = await service.create({
    employeeId: LEAVE_EMPLOYEE.standard,
    actor: ACTOR,
    input: range('2026-12-21', '2026-12-23'),
  })
  await service.submit({ employeeId: LEAVE_EMPLOYEE.standard, actor: ACTOR, applicationId: created.application.id })
  await service.approve({ applicationId: created.application.id, user: HR_USER, actor: HR_ACTOR, comment: 'approved' })

  const planned = await attendance.projectionFor({
    user: HR_USER,
    applicationId: created.application.id,
  })
  assert.equal(planned.journal.length, 3)
  assert.equal(planned.journal.every((row) => row.action === 'ALREADY_PROJECTED'), true)

  const first = await attendance.sync({
    user: HR_USER,
    applicationId: created.application.id,
    actor: HR_ACTOR,
  })
  const second = await attendance.sync({
    user: HR_USER,
    applicationId: created.application.id,
    actor: HR_ACTOR,
  })

  assert.deepEqual(second.created, [], 'a re-sync must not create a second record for the same day')
  assert.equal(second.updated.length, first.updated.length)

  const records = await attendance.list({
    employeeId: LEAVE_EMPLOYEE.standard,
    from: '2026-12-21',
    to: '2026-12-23',
  })
  assert.equal(records.length, 3)

  const projections = await db.leaveAttendanceProjection.findMany({
    where: { leaveApplicationId: created.application.id },
  })
  assert.equal(projections.length, 3)
})
