import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { createAuthorizationService } from '../../src/services/authorization.service.js'
import { createLeaveAccrualService } from '../../src/services/leaveAccrual.service.js'
import { createLeaveService } from '../../src/services/leave.service.js'
import { count, lockDatabase, one, seedGraph, unlockDatabase } from './harness.js'
import { connectionString, integrationEnabled, integrationTest } from './support.js'

/**
 * Scenario 5 of `DATABASE_READINESS.md` §7: approve, reject and cancel leave, and watch the balance.
 *
 * Every call below is the real service: `leave.create` validates policy eligibility, overlap and
 * availability; `submit` opens a real approval request through the approval engine; `approve`,
 * `reject` and `cancel` run the engine's decision against a real workflow step and move days between
 * `pendingDays` and `usedDays`. Nothing is mocked, and every assertion reads the persisted rows.
 *
 * The fixtures are a monthly-accruing policy, a twelve-day opening balance recorded by the accrual
 * service, and one PERMISSION approval step holding `leave.approve`.
 */

let sql
let prisma
let leave
let accrual
let graph

const OPENING_DAYS = 12
const BALANCE_YEAR = 2027

before(async () => {
  if (!integrationEnabled) return

  sql = new pg.Client({ connectionString: connectionString() })
  await sql.connect()
  await lockDatabase(sql)
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: connectionString() }) })
  const authorization = createAuthorizationService({ getDb: () => prisma })
  leave = createLeaveService({ getDb: () => prisma, authorization })
  accrual = createLeaveAccrualService({ getDb: () => prisma, authorization })
})

after(async () => {
  if (prisma) await prisma.$disconnect()
  if (sql) {
    await unlockDatabase(sql).catch(() => {})
    await sql.end()
  }
})

async function grant(userId, codes) {
  const role = await one(
    sql,
    `INSERT INTO auth_role (id, code, name, updated_at)
     VALUES (gen_random_uuid(), $1, $1, now()) RETURNING id`,
    [`ROLE_${userId.slice(0, 8).toUpperCase()}`],
  )

  for (const code of codes) {
    const [resource, action] = code.split('.')
    const permission = await one(
      sql,
      `INSERT INTO auth_permission (id, code, module, resource, action, updated_at)
       VALUES (gen_random_uuid(), $1, 'LEAVE', $2, $3, now()) RETURNING id`,
      [code, resource, action.toUpperCase()],
    )
    await sql.query(
      `INSERT INTO auth_role_permission (id, role_id, permission_id) VALUES (gen_random_uuid(), $1, $2)`,
      [role.id, permission.id],
    )
  }

  await sql.query(
    `INSERT INTO auth_user_role_assignment (id, user_id, role_id, scope_type, effective_from, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'GLOBAL', now(), now())`,
    [userId, role.id],
  )
}

/** Policy, approval workflow and opening balance: everything a request needs to exist. */
async function seedLeave() {
  graph = await seedGraph(sql)

  await sql.query(`UPDATE hr_employee SET hire_date = '2026-01-05' WHERE id = $1`, [graph.employeeId])

  await sql.query(
    `INSERT INTO leave_policy
       (id, code, name, leave_type_id, entitlement_unit, annual_entitlement_days,
        accrual_frequency, accrual_amount, effective_from, updated_at)
     VALUES (gen_random_uuid(), 'ANNUAL-STD', 'Annual leave, standard', $1, 'WORKING_DAY', 30,
             'MONTHLY', 2.5, '2026-01-01', now())`,
    [graph.leaveTypeId],
  )

  // Leave duration is counted against the employee's work schedule, so the fixtures include one:
  // Monday to Friday working, assigned from the start of 2027.
  const schedule = await one(
    sql,
    `INSERT INTO att_work_schedule (id, code, name, is_active, updated_at)
     VALUES (gen_random_uuid(), 'STD-WEEK', 'Standard week', true, now()) RETURNING id`,
  )
  const shift = await one(
    sql,
    `INSERT INTO att_shift
       (id, code, name, start_time, end_time, crosses_midnight, break_minutes, grace_minutes, is_active, updated_at)
     VALUES (gen_random_uuid(), 'DAY', 'Day shift', '09:00', '17:00', false, 60, 10, true, now()) RETURNING id`,
  )
  for (const dayOfWeek of [1, 2, 3, 4, 5]) {
    await sql.query(
      `INSERT INTO att_work_schedule_day (id, work_schedule_id, day_of_week, shift_id, is_working_day, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, true, now())`,
      [schedule.id, dayOfWeek, shift.id],
    )
  }
  await sql.query(
    `INSERT INTO att_schedule_assignment
       (id, employee_id, work_schedule_id, effective_from, assigned_by_user_id, updated_at)
     VALUES (gen_random_uuid(), $1, $2, '2027-01-01', $3, now())`,
    [graph.employeeId, schedule.id, graph.otherUserId],
  )

  const workflow = await one(
    sql,
    `INSERT INTO core_approval_workflow (id, code, name, module, subject_type, updated_at)
     VALUES (gen_random_uuid(), 'LEAVE-STD', 'Leave approval', 'LEAVE', 'LEAVE_APPLICATION', now())
     RETURNING id`,
  )
  await sql.query(
    `INSERT INTO core_approval_workflow_step
       (id, workflow_id, sequence, name, approver_type, permission_code, updated_at)
     VALUES (gen_random_uuid(), $1, 1, 'HR approval', 'PERMISSION', 'leave.approve', now())`,
    [workflow.id],
  )

  const approver = { userId: graph.otherUserId }
  await grant(graph.otherUserId, ['leave.approve', 'leave.read', 'leave.update', 'leave_balance.update'])

  await accrual.recordOpeningBalance({
    actor: approver,
    user: approver,
    employeeId: graph.employeeId,
    leaveTypeId: graph.leaveTypeId,
    periodYear: BALANCE_YEAR,
    days: OPENING_DAYS,
  })

  return { approver }
}

const balanceOf = async () =>
  one(
    sql,
    `SELECT entitled_days, accrued_days, carried_forward_days, adjusted_days, used_days, pending_days,
            entitled_days + accrued_days + carried_forward_days + adjusted_days - used_days - pending_days
              AS available_days
       FROM leave_balance WHERE employee_id = $1 AND period_year = $2`,
    [graph.employeeId, BALANCE_YEAR],
  )

const applicationRow = async (id) =>
  one(sql, `SELECT status, total_days FROM leave_application WHERE id = $1`, [id])

async function request(input = {}) {
  const created = await leave.create({
    employeeId: graph.employeeId,
    actor: { userId: graph.userId },
    input: {
      leaveTypeId: graph.leaveTypeId,
      startDate: '2027-03-01',
      endDate: '2027-03-03',
      reason: 'Family event out of town',
      ...input,
    },
  })

  return created
}

const submit = (applicationId) =>
  leave.submit({ employeeId: graph.employeeId, actor: { userId: graph.userId }, applicationId })

integrationTest('5. an approved request moves three days from pending to used, once', async () => {
  const { approver } = await seedLeave()
  const created = await request()
  const applicationId = created.application.id

  await submit(applicationId)

  const pending = await balanceOf()
  assert.equal(Number(pending.pending_days), 3, 'submission reserves the days')
  assert.equal(Number(pending.used_days), 0, 'a pending request is not yet consumed')

  const approved = await leave.approve({ applicationId, user: approver, actor: approver })
  assert.equal(approved.application.status, 'APPROVED')

  const row = await applicationRow(applicationId)
  assert.equal(row.status, 'APPROVED')
  assert.equal(Number(row.total_days), 3)

  const balance = await balanceOf()
  assert.equal(Number(balance.pending_days), 0, 'approval releases the reservation')
  assert.equal(Number(balance.used_days), 3, 'and consumes exactly the requested days')
  assert.equal(
    Number(balance.available_days),
    OPENING_DAYS - 3,
    'available days follow from the persisted columns, not from a cached total',
  )

  assert.equal(
    await count(sql, 'core_audit_log', `WHERE entity_id = $1 AND action = 'APPROVE'`, [applicationId]),
    1,
    'approval leaves one audit row',
  )

  const approvalRequest = await one(
    sql,
    `SELECT status FROM core_approval_request WHERE subject_id = $1`,
    [applicationId],
  )
  assert.equal(approvalRequest.status, 'APPROVED')
})

integrationTest('5b. a rejected request releases the reservation and changes nothing else', async () => {
  const { approver } = await seedLeave()
  const created = await request()
  const applicationId = created.application.id

  await submit(applicationId)
  await leave.reject({ applicationId, user: approver, actor: approver, comment: 'Coverage unavailable' })

  const row = await applicationRow(applicationId)
  assert.equal(row.status, 'REJECTED')

  const balance = await balanceOf()
  assert.equal(Number(balance.pending_days), 0, 'rejection releases the reservation')
  assert.equal(Number(balance.used_days), 0, 'rejection consumes nothing')
  assert.equal(Number(balance.available_days), OPENING_DAYS, 'rejection returns the full opening balance')
})

integrationTest('5c. cancelling approved leave restores the days exactly once', async () => {
  const { approver } = await seedLeave()
  const created = await request({ startDate: '2027-05-04', endDate: '2027-05-05' })
  const applicationId = created.application.id

  await submit(applicationId)
  await leave.approve({ applicationId, user: approver, actor: approver })

  const afterApproval = await balanceOf()
  assert.equal(Number(afterApproval.used_days), 2)

  await leave.cancel({
    user: approver,
    actor: approver,
    applicationId,
    reason: 'Employee withdrew the trip',
  })

  const afterCancel = await balanceOf()
  assert.equal(Number(afterCancel.used_days), 0, 'cancellation returns the days')
  assert.equal(Number(afterCancel.pending_days), 0)

  await assert.rejects(
    () =>
      leave.cancel({
        user: approver,
        actor: approver,
        applicationId,
        reason: 'Second attempt',
      }),
    (error) => ['ConflictError', 'ValidationError'].includes(error.name),
    'a cancelled application cannot be cancelled twice',
  )

  const afterSecond = await balanceOf()
  assert.equal(Number(afterSecond.used_days), 0, 'the refused second cancellation restores nothing extra')
  assert.equal(Number(afterSecond.available_days), OPENING_DAYS, 'and returns no days beyond the opening balance')
})

integrationTest('5d. a request larger than the available balance is refused before it is written', async () => {
  await seedLeave()

  await assert.rejects(
    () => request({ startDate: '2027-06-01', endDate: '2027-06-30', reason: 'A whole month away' }),
    (error) => {
      assert.equal(error.name, 'ValidationError')
      return true
    },
    'the availability check runs inside create, before the application row is written',
  )

  assert.equal(await count(sql, 'leave_application'), 0, 'a refused request leaves no row')
  const balance = await balanceOf()
  assert.equal(Number(balance.pending_days), 0)
})

integrationTest('5e. an approver without leave.approve is refused, and the request stays pending', async () => {
  await seedLeave()
  const created = await request()
  const applicationId = created.application.id
  await submit(applicationId)

  const outsider = { userId: graph.userId }
  await assert.rejects(
    () => leave.approve({ applicationId, user: outsider, actor: outsider }),
    (error) => error.name === 'ForbiddenError',
    'the employee who raised the request cannot approve it',
  )

  const row = await applicationRow(applicationId)
  assert.equal(row.status, 'PENDING_APPROVAL', 'a refused approval leaves the request pending')
  const balance = await balanceOf()
  assert.equal(Number(balance.used_days), 0)
  assert.equal(
    await count(sql, 'core_audit_log', `WHERE entity_id = $1 AND action = 'APPROVE'`, [applicationId]),
    0,
    'and writes no approval audit row',
  )
})

integrationTest('5f. two concurrent approvals decide once and consume the days once', async () => {
  const { approver } = await seedLeave()
  const created = await request({ startDate: '2027-07-01', endDate: '2027-07-02' })
  const applicationId = created.application.id
  await submit(applicationId)

  const results = await Promise.allSettled([
    leave.approve({ applicationId, user: approver, actor: approver }),
    leave.approve({ applicationId, user: approver, actor: approver }),
  ])

  const fulfilled = results.filter((result) => result.status === 'fulfilled')
  assert.equal(fulfilled.length, 1, 'the application row lock lets exactly one decision through')

  const rejected = results.filter((result) => result.status === 'rejected')
  assert.equal(rejected.length, 1)
  assert.equal(rejected[0].reason.name, 'ConflictError')

  const balance = await balanceOf()
  assert.equal(Number(balance.used_days), 2, 'the days are consumed once, not twice')
  assert.equal(Number(balance.pending_days), 0)
  assert.equal(
    await count(sql, 'core_audit_log', `WHERE entity_id = $1 AND action = 'APPROVE'`, [applicationId]),
    1,
    'and one approval audit row exists, not two',
  )
})

integrationTest('5g. a draft cannot be approved, and the refusal writes nothing', async () => {
  const { approver } = await seedLeave()
  const created = await request({ startDate: '2027-08-02', endDate: '2027-08-02' })
  const applicationId = created.application.id

  await assert.rejects(
    () => leave.approve({ applicationId, user: approver, actor: approver }),
    (error) => ['ConflictError', 'ValidationError'].includes(error.name),
    'approval without submission is an invalid transition',
  )

  const row = await applicationRow(applicationId)
  assert.equal(row.status, 'DRAFT')
  const balance = await balanceOf()
  assert.equal(Number(balance.used_days), 0)
  assert.equal(Number(balance.pending_days), 0)
})
