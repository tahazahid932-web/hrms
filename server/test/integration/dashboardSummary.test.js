import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import { hash } from '@node-rs/argon2'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { createAttendanceService } from '../../src/services/attendance.service.js'
import { createAttendanceCorrectionService } from '../../src/services/attendanceCorrection.service.js'
import { createAuthorizationService } from '../../src/services/authorization.service.js'
import {
  createDashboardService,
  DASHBOARD_SECTION,
  SECTION_OMISSION,
  SECTION_PERMISSION,
} from '../../src/services/dashboard.service.js'
import { createEmployeeService } from '../../src/services/employee.service.js'
import { createEssLeaveCancellationService } from '../../src/services/essLeaveCancellation.service.js'
import { createEssProfileChangeService } from '../../src/services/essProfileChange.service.js'
import { createLeaveReportService } from '../../src/services/leaveReport.service.js'
import { createLeaveService } from '../../src/services/leave.service.js'
import { provisionRbac } from '../../src/provisioning/rbacProvisioning.service.js'
import { businessToday } from '../../src/utils/businessDate.js'
import { one, seedGraph, lockDatabase, unlockDatabase } from './harness.js'
import { connectionString, integrationEnabled, integrationTest } from './support.js'

/**
 * `GET /dashboard/summary` against the real database, for all five system roles.
 *
 * Every number below comes from the module that owns it: the employee directory counts the
 * population, the attendance report counts today, the three review queues count what waits for a
 * decision, and the liability report derives the days. The dashboard only asks, so these tests are
 * about the two properties a client cannot prove on its own:
 *
 * 1. **The permission decides the section.** Each role's section list is checked against the matrix
 *    the role catalogue declares, so a section cannot be opened to a role that cannot act on it.
 * 2. **The scope decides the number.** The same section, for a department manager and an
 *    administrator, reports different totals because each reads its own rows — never because the
 *    client hid something.
 *
 * The roles are the real system roles, provisioned by `provisionRbac`, not hand-written grants.
 */

let sql
let prisma
let graph
let dashboard

const TODAY = businessToday()
const YEAR = Number(TODAY.slice(0, 4))

/** Two departments in one branch: dept 1 holds two employees, dept 2 holds one. */
let dept2

/** The five system roles plus one account with no role at all. */
const accounts = {}

before(async () => {
  if (!integrationEnabled) return

  sql = new pg.Client({ connectionString: connectionString() })
  await sql.connect()
  await lockDatabase(sql)
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: connectionString() }) })

  const authorization = createAuthorizationService({ getDb: () => prisma })
  const leave = createLeaveService({ getDb: () => prisma, authorization })

  dashboard = createDashboardService({
    authorization,
    employees: createEmployeeService({ getDb: () => prisma, authorization }),
    leave,
    attendance: createAttendanceService({ db: prisma, authorization }),
    corrections: createAttendanceCorrectionService({ db: prisma, authorization }),
    cancellations: createEssLeaveCancellationService({ getDb: () => prisma, authorization }),
    profileChanges: createEssProfileChangeService({ getDb: () => prisma, authorization }),
    leaveReports: createLeaveReportService({ getDb: () => prisma, authorization }),
    logger: { warn: () => {} },
  })
})

after(async () => {
  if (prisma) await prisma.$disconnect()
  if (sql) {
    await unlockDatabase(sql).catch(() => {})
    await sql.end()
  }
})

const passwordHash = () => hash('correct horse battery staple')

async function makeUser(email) {
  return one(
    sql,
    `INSERT INTO auth_user (id, email, username, password_hash, account_type, updated_at)
     VALUES (gen_random_uuid(), $1, $1, $2, 'EMPLOYEE', now()) RETURNING id`,
    [email, await passwordHash()],
  )
}

async function assignSystemRole(userId, roleCode, scope = { type: 'GLOBAL' }) {
  const role = await one(sql, `SELECT id FROM auth_role WHERE code = $1`, [roleCode])

  await sql.query(
    `INSERT INTO auth_user_role_assignment
       (id, user_id, role_id, scope_type, branch_id, department_id, effective_from, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now() - interval '30 days', now())`,
    [userId, role.id, scope.type, scope.branchId ?? null, scope.departmentId ?? null],
  )
}

async function makeEmployee({ number, userId, branchId, departmentId, positionId, employmentTypeId, employmentStatusId }) {
  return one(
    sql,
    `INSERT INTO hr_employee
       (id, employee_number, first_name, last_name, date_of_birth, gender, branch_id, department_id,
        position_id, employment_type_id, employment_status_id, hire_date, employee_category,
        user_id, updated_at)
     VALUES (gen_random_uuid(), $1, 'Fixture', $1, '1990-01-01', 'UNDISCLOSED', $2, $3, $4, $5, $6,
             '2024-01-01', 'OFFICE', $7, now())
     RETURNING id`,
    [number, branchId, departmentId, positionId, employmentTypeId, employmentStatusId, userId],
  )
}

/** One attendance record, and optionally the correction and profile change that follow it. */
async function seedWork(employee, user, { withRequests = true } = {}) {
  const present = await one(
    sql,
    `INSERT INTO att_attendance_record
       (id, employee_id, work_date, status, source, first_clock_in_at, last_clock_out_at, worked_minutes, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, 480, now()) RETURNING id`,
    [
      employee.id,
      TODAY,
      employee.status,
      employee.status === 'ABSENT' ? 'SYSTEM' : 'WEB',
      employee.status === 'ABSENT' ? null : new Date(`${TODAY}T09:00:00.000Z`),
      employee.status === 'ABSENT' ? null : new Date(`${TODAY}T17:00:00.000Z`),
    ],
  )

  if (withRequests !== true) return present

  await sql.query(
    `INSERT INTO att_attendance_correction
       (id, attendance_record_id, requested_by_user_id, requested_status, reason, status, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'PRESENT', 'Forgot to clock in at the branch terminal', 'PENDING', now())`,
    [present.id, user.id],
  )

  await sql.query(
    `INSERT INTO ess_profile_change_request
       (id, employee_id, field_key, current_value, proposed_value, reason, status, submitted_at, updated_at)
     VALUES (gen_random_uuid(), $1, 'PERSONAL_PHONE', '+92 300 0000000', $2,
             'New number after changing provider', 'PENDING', now(), now())`,
    [employee.id, `+92 300 ${String(employee.id).slice(0, 7).replace(/\D/g, '1')}`],
  )
}

async function seedAccrual(employee, days, year) {
  await sql.query(
    `INSERT INTO leave_accrual
       (id, employee_id, leave_type_id, period_year, period_month, entry_type, source_key, days, occurred_at)
     VALUES (gen_random_uuid(), $1, $2, $3, 0, 'OPENING', 'DASHBOARD-OPENING', $4, now())`,
    [employee.id, graph.leaveTypeId, year, days],
  )
}

/** Policy, schedule and approval workflow: everything `leave.create` and `submit` need. */
async function seedLeaveConfiguration() {
  await sql.query(
    `UPDATE hr_employee SET hire_date = '2026-01-05'`,
  )

  await sql.query(
    `INSERT INTO leave_policy
       (id, code, name, leave_type_id, entitlement_unit, annual_entitlement_days,
        accrual_frequency, accrual_amount, effective_from, updated_at)
     VALUES (gen_random_uuid(), 'DASH-ANNUAL', 'Annual leave, dashboard fixture', $1, 'WORKING_DAY', 30,
             'MONTHLY', 2.5, '2026-01-01', now())`,
    [graph.leaveTypeId],
  )

  const schedule = await one(
    sql,
    `INSERT INTO att_work_schedule (id, code, name, is_active, updated_at)
     VALUES (gen_random_uuid(), 'DASH-WEEK', 'Dashboard week', true, now()) RETURNING id`,
  )
  const shift = await one(
    sql,
    `INSERT INTO att_shift
       (id, code, name, start_time, end_time, crosses_midnight, break_minutes, grace_minutes, is_active, updated_at)
     VALUES (gen_random_uuid(), 'DASH-DAY', 'Dashboard day', '09:00', '17:00', false, 60, 10, true, now())
     RETURNING id`,
  )
  for (const dayOfWeek of [1, 2, 3, 4, 5]) {
    await sql.query(
      `INSERT INTO att_work_schedule_day (id, work_schedule_id, day_of_week, shift_id, is_working_day, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, true, now())`,
      [schedule.id, dayOfWeek, shift.id],
    )
  }

  const workflow = await one(
    sql,
    `INSERT INTO core_approval_workflow (id, code, name, module, subject_type, updated_at)
     VALUES (gen_random_uuid(), 'DASH-LEAVE', 'Dashboard leave approval', 'LEAVE', 'LEAVE_APPLICATION', now())
     RETURNING id`,
  )
  await sql.query(
    `INSERT INTO core_approval_workflow_step
       (id, workflow_id, sequence, name, approver_type, permission_code, updated_at)
     VALUES (gen_random_uuid(), $1, 1, 'HR approval', 'PERMISSION', 'leave.approve', now())`,
    [workflow.id],
  )

  return { schedule, shift }
}

async function assignSchedule(scheduleId, employeeId, userId) {
  await sql.query(
    `INSERT INTO att_schedule_assignment
       (id, employee_id, work_schedule_id, effective_from, assigned_by_user_id, updated_at)
     VALUES (gen_random_uuid(), $1, $2, '2027-01-01', $3, now())`,
    [employeeId, scheduleId, userId],
  )
}

const sectionOf = (summary, key) => summary.sections.find((section) => section.key === key)
const includedKeys = (summary) => summary.sections.filter((section) => section.included).map((s) => s.key)

integrationTest('phase 4: the five system roles see exactly the sections their permissions open', async () => {
  graph = await seedGraph(sql)
  await provisionRbac({ db: prisma })

  dept2 = await one(
    sql,
    `INSERT INTO org_department (id, branch_id, code, name, department_type, updated_at)
     VALUES (gen_random_uuid(), $1, 'DEP-2', 'Field Operations', 'OPERATIONAL', now()) RETURNING id`,
    [graph.branchId],
  )
  const emptyDepartment = await one(
    sql,
    `INSERT INTO org_department (id, branch_id, code, name, department_type, updated_at)
     VALUES (gen_random_uuid(), $1, 'DEP-3', 'Estates', 'OPERATIONAL', now()) RETURNING id`,
    [graph.branchId],
  )

  // The third employee sits in the second department, so a department-scoped role must not count them.
  const thirdUser = await makeUser('third@example.test')
  const thirdEmployee = await makeEmployee({
    number: 'E-0003',
    userId: thirdUser.id,
    branchId: graph.branchId,
    departmentId: dept2.id,
    positionId: graph.positionId,
    employmentTypeId: graph.employmentTypeId,
    employmentStatusId: graph.employmentStatusId,
  })

  for (const [key, roleCode, scope] of [
    ['admin', 'SYSTEM_ADMIN', { type: 'GLOBAL' }],
    ['hrAdmin', 'HR_ADMIN', { type: 'GLOBAL' }],
    ['hrManager', 'HR_MANAGER', { type: 'DEPARTMENT', departmentId: graph.departmentId }],
    ['opsManager', 'OPERATIONS_MANAGER', { type: 'BRANCH', branchId: graph.branchId }],
    ['deptManager', 'DEPARTMENT_MANAGER', { type: 'DEPARTMENT', departmentId: graph.departmentId }],
    ['emptyDeptManager', 'DEPARTMENT_MANAGER', { type: 'DEPARTMENT', departmentId: emptyDepartment.id }],
  ]) {
    const account = await makeUser(`${key}@example.test`)
    await assignSystemRole(account.id, roleCode, scope)
    accounts[key] = account
  }

  // Today: two employees in department 1 (one present, one absent) and one in department 2.
  await seedWork({ id: graph.employeeId, status: 'PRESENT' }, { id: graph.userId })
  // The absent employee files nothing: the queues must differ from the population for a scope test.
  await seedWork({ id: graph.otherEmployeeId, status: 'ABSENT' }, { id: graph.otherUserId }, { withRequests: false })
  await seedWork({ id: thirdEmployee.id, status: 'PRESENT' }, thirdUser)

  const { schedule } = await seedLeaveConfiguration()
  await assignSchedule(schedule.id, graph.employeeId, accounts.admin.id)
  await assignSchedule(schedule.id, thirdEmployee.id, accounts.admin.id)

  await seedAccrual({ id: graph.employeeId }, 12, YEAR)
  await seedAccrual({ id: thirdEmployee.id }, 8, YEAR)
  await seedAccrual({ id: graph.employeeId }, 30, YEAR + 1)
  await seedAccrual({ id: thirdEmployee.id }, 30, YEAR + 1)

  const leave = createLeaveService({ getDb: () => prisma, authorization: createAuthorizationService({ getDb: () => prisma }) })

  // Two applications waiting for a decision: one in each department.
  for (const [employeeId, userId, startDate, endDate] of [
    [graph.employeeId, graph.userId, `${YEAR + 1}-03-01`, `${YEAR + 1}-03-03`],
    [thirdEmployee.id, thirdUser.id, `${YEAR + 1}-03-02`, `${YEAR + 1}-03-03`],
  ]) {
    const created = await leave.create({
      employeeId,
      actor: { userId },
      input: { leaveTypeId: graph.leaveTypeId, startDate, endDate, reason: 'Family event out of town' },
    })
    await leave.submit({ employeeId, actor: { userId }, applicationId: created.application.id })
  }

  // One approved application in department 1, with a cancellation request waiting for a decision.
  const approved = await leave.create({
    employeeId: graph.employeeId,
    actor: { userId: graph.userId },
    input: {
      leaveTypeId: graph.leaveTypeId,
      startDate: `${YEAR + 1}-04-01`,
      endDate: `${YEAR + 1}-04-02`,
      reason: 'Long weekend away',
    },
  })
  await leave.submit({ employeeId: graph.employeeId, actor: { userId: graph.userId }, applicationId: approved.application.id })
  await leave.approve({ applicationId: approved.application.id, user: { userId: accounts.hrAdmin.id }, actor: { userId: accounts.hrAdmin.id } })

  await sql.query(
    `INSERT INTO ess_leave_cancellation_request
       (id, leave_application_id, employee_id, reason, status, requested_by_user_id, submitted_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'Plans changed at home', 'PENDING', $3, now(), now())`,
    [approved.application.id, graph.employeeId, graph.userId],
  )

  const summaryFor = (account) => dashboard.summary({ userId: account.id })

  // ---- SYSTEM_ADMIN and HR_ADMIN hold every permission, so they see every section.
  for (const key of ['admin', 'hrAdmin']) {
    const summary = await summaryFor(accounts[key])

    assert.deepEqual(includedKeys(summary), [
      DASHBOARD_SECTION.WORKFORCE,
      DASHBOARD_SECTION.ATTENDANCE_TODAY,
      DASHBOARD_SECTION.LEAVE,
      DASHBOARD_SECTION.LEAVE_CANCELLATIONS,
      DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS,
      DASHBOARD_SECTION.PROFILE_CHANGES,
      DASHBOARD_SECTION.LEAVE_BALANCES,
    ])
    assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.WORKFORCE).data, { employees: 3 })
    assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.ATTENDANCE_TODAY).data, {
      date: TODAY,
      records: 3,
      byStatus: { ABSENT: 1, PRESENT: 2 },
    })
    assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.LEAVE).data, { pendingApprovals: 2 })
    assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.LEAVE_CANCELLATIONS).data, { pendingCancellations: 1 })
    assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS).data, { pendingCorrections: 2 })
    assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.PROFILE_CHANGES).data, { pendingProfileChanges: 2 })
    assert.deepEqual(sectionOf(summary, DASHBOARD_SECTION.LEAVE_BALANCES).data, {
      periodYear: YEAR,
      balances: 2,
      availableDays: 20,
    })
  }

  // ---- HR_MANAGER: the same sections, counted inside its department.
  const hrManager = await summaryFor(accounts.hrManager)
  assert.deepEqual(includedKeys(hrManager), [
    DASHBOARD_SECTION.WORKFORCE,
    DASHBOARD_SECTION.ATTENDANCE_TODAY,
    DASHBOARD_SECTION.LEAVE,
    DASHBOARD_SECTION.LEAVE_CANCELLATIONS,
    DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS,
    DASHBOARD_SECTION.PROFILE_CHANGES,
    DASHBOARD_SECTION.LEAVE_BALANCES,
  ])
  assert.deepEqual(sectionOf(hrManager, DASHBOARD_SECTION.WORKFORCE).data, { employees: 2 }, 'department 2 is out of scope')
  assert.deepEqual(sectionOf(hrManager, DASHBOARD_SECTION.ATTENDANCE_TODAY).data, {
    date: TODAY,
    records: 2,
    byStatus: { ABSENT: 1, PRESENT: 1 },
  })
  assert.deepEqual(sectionOf(hrManager, DASHBOARD_SECTION.LEAVE).data, { pendingApprovals: 1 })
  assert.deepEqual(sectionOf(hrManager, DASHBOARD_SECTION.LEAVE_CANCELLATIONS).data, { pendingCancellations: 1 })
  assert.deepEqual(sectionOf(hrManager, DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS).data, { pendingCorrections: 1 })
  assert.deepEqual(sectionOf(hrManager, DASHBOARD_SECTION.PROFILE_CHANGES).data, { pendingProfileChanges: 1 })
  assert.deepEqual(sectionOf(hrManager, DASHBOARD_SECTION.LEAVE_BALANCES).data, {
    periodYear: YEAR,
    balances: 1,
    availableDays: 12,
  })

  // ---- OPERATIONS_MANAGER: attendance only. It holds no employee grant and no approval grant.
  const opsManager = await summaryFor(accounts.opsManager)
  assert.deepEqual(includedKeys(opsManager), [DASHBOARD_SECTION.ATTENDANCE_TODAY])
  assert.deepEqual(sectionOf(opsManager, DASHBOARD_SECTION.ATTENDANCE_TODAY).data, {
    date: TODAY,
    records: 3,
    byStatus: { ABSENT: 1, PRESENT: 2 },
  }, 'branch scope reaches all three employees')
  for (const key of [
    DASHBOARD_SECTION.WORKFORCE,
    DASHBOARD_SECTION.LEAVE,
    DASHBOARD_SECTION.LEAVE_CANCELLATIONS,
    DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS,
    DASHBOARD_SECTION.PROFILE_CHANGES,
    DASHBOARD_SECTION.LEAVE_BALANCES,
  ]) {
    assert.deepEqual(sectionOf(opsManager, key), {
      key,
      permission: SECTION_PERMISSION[key],
      included: false,
      reason: SECTION_OMISSION.PERMISSION_NOT_HELD,
    })
    assert.equal('data' in sectionOf(opsManager, key), false, 'an omitted section carries no numbers')
  }

  // ---- DEPARTMENT_MANAGER: decides, but cannot update a record or a cancellation.
  const deptManager = await summaryFor(accounts.deptManager)
  assert.deepEqual(includedKeys(deptManager), [
    DASHBOARD_SECTION.WORKFORCE,
    DASHBOARD_SECTION.ATTENDANCE_TODAY,
    DASHBOARD_SECTION.LEAVE,
    DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS,
    DASHBOARD_SECTION.LEAVE_BALANCES,
  ])
  assert.equal(sectionOf(deptManager, DASHBOARD_SECTION.LEAVE_CANCELLATIONS).reason, SECTION_OMISSION.PERMISSION_NOT_HELD)
  assert.equal(sectionOf(deptManager, DASHBOARD_SECTION.PROFILE_CHANGES).reason, SECTION_OMISSION.PERMISSION_NOT_HELD)
  assert.deepEqual(sectionOf(deptManager, DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS).data, { pendingCorrections: 1 })
  assert.deepEqual(sectionOf(deptManager, DASHBOARD_SECTION.LEAVE_BALANCES).data, {
    periodYear: YEAR,
    balances: 1,
    availableDays: 12,
  })

  // ---- A manager of an empty department: every section is included, and every number is zero.
  const empty = await summaryFor(accounts.emptyDeptManager)
  assert.deepEqual(includedKeys(empty), [
    DASHBOARD_SECTION.WORKFORCE,
    DASHBOARD_SECTION.ATTENDANCE_TODAY,
    DASHBOARD_SECTION.LEAVE,
    DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS,
    DASHBOARD_SECTION.LEAVE_BALANCES,
  ], 'a zero is a fact, so the section stays')
  assert.deepEqual(sectionOf(empty, DASHBOARD_SECTION.WORKFORCE).data, { employees: 0 })
  assert.deepEqual(sectionOf(empty, DASHBOARD_SECTION.ATTENDANCE_TODAY).data, {
    date: TODAY,
    records: 0,
    byStatus: {},
  })
  assert.deepEqual(sectionOf(empty, DASHBOARD_SECTION.LEAVE).data, { pendingApprovals: 0 })
  assert.deepEqual(sectionOf(empty, DASHBOARD_SECTION.ATTENDANCE_CORRECTIONS).data, { pendingCorrections: 0 })
  assert.deepEqual(sectionOf(empty, DASHBOARD_SECTION.LEAVE_BALANCES).data, {
    periodYear: YEAR,
    balances: 0,
    availableDays: 0,
  })

  // ---- An account with no role at all: seven sections, seven reasons, no numbers.
  const plain = await summaryFor({ id: graph.userId })
  assert.deepEqual(includedKeys(plain), [])
  assert.deepEqual(
    plain.sections.map((section) => section.reason),
    Array(7).fill(SECTION_OMISSION.PERMISSION_NOT_HELD),
  )

  // ---- Nothing in any answer names an employee, or carries a value an employee proposed.
  const payload = JSON.stringify([
    await summaryFor(accounts.admin),
    hrManager,
    opsManager,
    deptManager,
  ])

  for (const forbidden of [
    'E-0001',
    'E-0002',
    'E-0003',
    'employee@example.test',
    'third@example.test',
    'Fixture',
    graph.employeeId,
    thirdEmployee.id,
    '+92 300',
  ]) {
    assert.equal(payload.includes(forbidden), false, `the summary must not expose ${forbidden}`)
  }
})
