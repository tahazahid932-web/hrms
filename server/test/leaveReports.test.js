import assert from 'node:assert/strict'
import test from 'node:test'
import { createFakeDb } from './support/fakeDb.js'
import {
  APPROVER,
  LEAVE_EMPLOYEE,
  LEAVE_ROLE,
  LEAVE_TYPE,
  USER,
  dateValue,
  leaveEmployeeRow,
  leavePolicyRow,
  leaveRbacRows,
  leaveTypeRow,
} from './support/leaveFixtures.js'
import { createLeaveReportService } from '../src/services/leaveReport.service.js'
import { createLeaveLedgerService } from '../src/services/leaveLedger.service.js'

/**
 * Reports and the payroll boundary (LM-7, LM-9).
 *
 * Two claims are checked repeatedly: a period is measured by the day rows that fall inside it (so a
 * request crossing a month is split), and nothing here returns money. The payroll boundary is a
 * quantity boundary, and a report that quietly valued leave would cross it.
 */

/** Identity of the caller; the leave seed grants this user the seven leave codes at GLOBAL scope. */
const USER_CTX = { userId: APPROVER.hr }

function harness({ seed = {} } = {}) {
  const rbac = leaveRbacRows()

  const db = createFakeDb({
    seed: {
      permission: [...rbac.permissions],
      role: [{ id: LEAVE_ROLE.hrAdmin, code: 'HR_ADMIN', name: 'HR Administrator', priority: 700, isActive: true }],
      rolePermission: [...rbac.rolePermissions],
      userRoleAssignment: [rbac.assignment],
      employee: [leaveEmployeeRow()],
      leaveType: [
        leaveTypeRow(),
        leaveTypeRow({ id: LEAVE_TYPE.unpaid, code: 'UNPAID', name: 'Unpaid leave', isPaid: false }),
      ],
      leavePolicy: [
        leavePolicyRow(),
        leavePolicyRow({
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          code: 'UNPAID-DEFAULT',
          leaveTypeId: LEAVE_TYPE.unpaid,
          annualEntitlementDays: 0,
          accrualFrequency: 'NONE',
          accrualAmount: 0,
        }),
      ],
      ...seed,
    },
  })

  const ledger = createLeaveLedgerService({ getDb: () => db })
  const reports = createLeaveReportService({ getDb: () => db, ledger })

  return { db, ledger, reports }
}

async function approvedApplication(db, { id, leaveTypeId, startDate, endDate, days }) {
  await db.leaveApplication.create({
    data: {
      id,
      applicationNumber: `LV-2026-${id.slice(-4)}`,
      employeeId: LEAVE_EMPLOYEE.standard,
      leaveTypeId,
      status: 'APPROVED',
      startDate: dateValue(startDate),
      endDate: dateValue(endDate),
      totalDays: days.reduce((total, day) => total + day.days, 0),
      entitlementUnit: 'WORKING_DAY',
      reason: 'report fixture',
      submittedAt: dateValue(startDate),
      decidedAt: dateValue(endDate),
      decidedByUserId: USER.admin,
    },
  })

  await db.leaveApplicationDay.createMany({
    data: days.map((day) => ({
      leaveApplicationId: id,
      leaveDate: dateValue(day.leaveDate),
      dayPortion: day.dayPortion ?? 'FULL',
      days: day.days,
      isWorkingDay: true,
    })),
  })
}

test('payroll input splits a request that crosses a month boundary by its day rows', async () => {
  const { db, reports } = harness()

  await approvedApplication(db, {
    id: '11111111-1111-4111-8111-111111111111',
    leaveTypeId: LEAVE_TYPE.annual,
    startDate: '2026-12-30',
    endDate: '2027-01-04',
    days: [
      { leaveDate: '2026-12-30', days: 1 },
      { leaveDate: '2026-12-31', days: 1 },
      { leaveDate: '2027-01-01', days: 1 },
      { leaveDate: '2027-01-04', days: 1 },
    ],
  })

  const december = await reports.payrollInputs({ user: USER_CTX, from: '2026-12-01', to: '2026-12-31' })
  assert.equal(december.employees.length, 1)
  assert.equal(december.employees[0].paidDays, 2)
  assert.equal(december.employees[0].unpaidDays, 0)
  assert.equal(december.boundary, 'QUANTITY_ONLY')

  const january = await reports.payrollInputs({ user: USER_CTX, from: '2027-01-01', to: '2027-01-31' })
  assert.equal(january.employees[0].paidDays, 2)

  // No money-shaped field may appear in the payload.
  const keys = Object.keys(january.employees[0]).sort()
  assert.deepEqual(keys, ['byType', 'employeeId', 'paidDays', 'unpaidDays'])
})

test('unpaid leave is reported as unpaid days and named by its type', async () => {
  const { db, reports } = harness()

  await approvedApplication(db, {
    id: '22222222-2222-4222-8222-222222222222',
    leaveTypeId: LEAVE_TYPE.unpaid,
    startDate: '2026-12-21',
    endDate: '2026-12-22',
    days: [
      { leaveDate: '2026-12-21', days: 1 },
      { leaveDate: '2026-12-22', days: 1 },
    ],
  })

  const result = await reports.payrollInputs({ user: USER_CTX, from: '2026-12-01', to: '2026-12-31' })

  assert.equal(result.employees[0].paidDays, 0)
  assert.equal(result.employees[0].unpaidDays, 2)
  assert.deepEqual(result.employees[0].byType, [{ leaveType: 'UNPAID', days: 2, isPaid: false }])
})

test('a pending request is counted as pending in the summary, never as approved absence', async () => {
  const { db, reports } = harness()

  const workflow = await db.approvalWorkflow.create({
    data: {
      id: '44444444-4444-4444-8444-444444444444',
      code: 'LEAVE_APPLICATION_DEFAULT',
      name: 'Report fixture workflow',
      module: 'LEAVE',
      subjectType: 'LEAVE_APPLICATION',
      version: 1,
      isActive: true,
    },
  })
  const request = await db.approvalRequest.create({
    data: {
      id: '55555555-5555-4555-8555-555555555555',
      workflowId: workflow.id,
      subjectType: 'LEAVE_APPLICATION',
      subjectId: '33333333-3333-4333-8333-333333333333',
      requestedByUserId: USER.subject,
      status: 'PENDING',
      currentStepSequence: 1,
    },
  })

  await db.leaveApplication.create({
    data: {
      id: '33333333-3333-4333-8333-333333333333',
      applicationNumber: 'LV-2026-0033',
      employeeId: LEAVE_EMPLOYEE.standard,
      leaveTypeId: LEAVE_TYPE.annual,
      status: 'PENDING_APPROVAL',
      startDate: dateValue('2026-12-21'),
      endDate: dateValue('2026-12-23'),
      totalDays: 3,
      entitlementUnit: 'WORKING_DAY',
      reason: 'pending fixture',
      submittedAt: dateValue('2026-12-01'),
      approvalRequestId: request.id,
    },
  })

  const summary = await reports.absenceSummary({ user: USER_CTX, from: '2026-12-01', to: '2026-12-31' })

  assert.equal(summary.totals.length, 1)
  assert.equal(summary.totals[0].pendingDays, 3)
  assert.equal(summary.totals[0].approvedDays, 0)
})

test('the liability report is a quantity statement and says so', async () => {
  const { db, reports } = harness()

  // Ledger entries carry the entitlement; applications carry the usage.
  await db.leaveAccrual.create({
    data: {
      employeeId: LEAVE_EMPLOYEE.standard,
      leaveTypeId: LEAVE_TYPE.annual,
      periodYear: 2026,
      periodMonth: 0,
      entryType: 'OPENING',
      sourceKey: 'OPENING-2026',
      days: 21,
      note: 'Opening balance',
    },
  })
  await db.leaveAccrual.create({
    data: {
      employeeId: LEAVE_EMPLOYEE.standard,
      leaveTypeId: LEAVE_TYPE.annual,
      periodYear: 2026,
      periodMonth: 0,
      entryType: 'CARRY_FORWARD',
      sourceKey: 'CARRY-2025',
      days: 2,
      note: 'Carried forward',
    },
  })

  await approvedApplication(db, {
    id: '66666666-6666-4666-8666-666666666666',
    leaveTypeId: LEAVE_TYPE.annual,
    startDate: '2026-03-02',
    endDate: '2026-03-06',
    days: [
      { leaveDate: '2026-03-02', days: 1 },
      { leaveDate: '2026-03-03', days: 1 },
      { leaveDate: '2026-03-04', days: 1 },
      { leaveDate: '2026-03-05', days: 1 },
      { leaveDate: '2026-03-06', days: 1 },
    ],
  })

  const workflow = await db.approvalWorkflow.create({
    data: {
      id: '88888888-8888-4888-8888-888888888888',
      code: 'LEAVE_APPLICATION_DEFAULT',
      name: 'Liability fixture workflow',
      module: 'LEAVE',
      subjectType: 'LEAVE_APPLICATION',
      version: 1,
      isActive: true,
    },
  })
  const request = await db.approvalRequest.create({
    data: {
      id: '99999999-9999-4999-8999-999999999999',
      workflowId: workflow.id,
      subjectType: 'LEAVE_APPLICATION',
      subjectId: '77777777-7777-4777-8777-777777777777',
      requestedByUserId: USER.subject,
      status: 'PENDING',
      currentStepSequence: 1,
    },
  })

  await db.leaveApplication.create({
    data: {
      id: '77777777-7777-4777-8777-777777777777',
      applicationNumber: 'LV-2026-0077',
      approvalRequestId: request.id,
      employeeId: LEAVE_EMPLOYEE.standard,
      leaveTypeId: LEAVE_TYPE.annual,
      status: 'PENDING_APPROVAL',
      startDate: dateValue('2026-04-01'),
      endDate: dateValue('2026-04-01'),
      totalDays: 1,
      entitlementUnit: 'WORKING_DAY',
      reason: 'pending fixture',
      submittedAt: dateValue('2026-03-01'),
    },
  })
  await db.leaveApplicationDay.create({
    data: {
      leaveApplicationId: '77777777-7777-4777-8777-777777777777',
      leaveDate: dateValue('2026-04-01'),
      dayPortion: 'FULL',
      days: 1,
    },
  })

  const liability = await reports.liability({ user: USER_CTX, periodYear: 2026 })

  assert.equal(liability.boundary, 'QUANTITY_ONLY')
  assert.match(liability.note, /Payroll/)
  assert.equal(liability.totalDays, 17)
  assert.equal(liability.rows[0].availableDays, 17)
})

test('the balance statement returns the ledger entries behind each total', async () => {
  const { db, ledger, reports } = harness()

  await ledger.append(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    periodMonth: 0,
    entryType: 'OPENING',
    sourceKey: 'OPENING-2026',
    days: 9,
    note: 'migrated balance',
    actorUserId: USER.admin,
  })
  await ledger.append(db, {
    employeeId: LEAVE_EMPLOYEE.standard,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    periodMonth: 2,
    entryType: 'ACCRUAL',
    sourceKey: '2026-02',
    days: 1.75,
    note: 'monthly accrual',
    actorUserId: null,
  })

  const statement = await reports.balanceStatement({ user: USER_CTX, employeeId: LEAVE_EMPLOYEE.standard, periodYear: 2026 })
  const annual = statement.balances.find((row) => row.leaveType.code === 'ANNUAL')

  assert.equal(annual.entries.length, 2)
  assert.equal(annual.accrualEntriesTotal, 1.75)
  // The cache is derived, so the statement's total and its entries agree.
  assert.equal(annual.availableDays, 10.75)
})
