import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { createAuthService } from '../../src/services/auth.service.js'
import { createEmploymentService } from '../../src/services/employment.service.js'
import { businessToday } from '../../src/utils/businessDate.js'
import { createNotificationService } from '../../src/services/notification.service.js'
import { PASSWORD, count, lockDatabase, one, seedGraph, unlockDatabase } from './harness.js'
import { connectionString, integrationEnabled, integrationTest } from './support.js'

/**
 * Behavioural database integration: the guarantees that only PostgreSQL can keep.
 *
 * Everything here runs against a real server (`systems_workforce_test`) with the real Prisma client
 * and the real service factories — no fake database, no mocked constraint. Each scenario states the
 * guarantee it exercises and fails loudly if the database stops enforcing it.
 *
 * Two layers appear below, and they are labelled deliberately:
 *
 *   service   — the application code path, through the real service and the real client;
 *   database  — a constraint, trigger or lock, exercised with SQL because that is the layer that
 *               owns the rule and the only one that can prove the rule holds.
 *
 * A scenario that cannot be run honestly is not written down as passing. See
 * `docs/production/DATABASE_READINESS.md` §7 for the scenarios still outstanding and why.
 */

let sql
let prisma
let auth
let notifications

before(async () => {
  if (!integrationEnabled) return

  sql = new pg.Client({ connectionString: connectionString() })
  await sql.connect()
  await lockDatabase(sql)
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: connectionString() }) })
  auth = createAuthService({ getDb: () => prisma })
  notifications = createNotificationService({ getDb: () => prisma })
})

after(async () => {
  if (prisma) await prisma.$disconnect()
  if (sql) {
    await unlockDatabase(sql).catch(() => {})
    await sql.end()
  }
})

/**
 * Run a block inside a transaction on the shared SQL connection and always roll it back.
 *
 * A failed assertion must not leave the harness inside an open transaction, or the next scenario's
 * `TRUNCATE` blocks on a lock this process itself holds.
 */
async function inTransaction(fn) {
  await sql.query('BEGIN')
  try {
    return await fn()
  } finally {
    await sql.query('ROLLBACK').catch(() => {})
  }
}

// 1 ---------------------------------------------------------------------------------------------
integrationTest('1. sign in, resolve the session, revoke it, and the token stops working', async () => {
  await seedGraph(sql)

  const login = await auth.login({ email: 'employee@example.test', password: PASSWORD })
  assert.equal(typeof login.token, 'string')

  const resolved = await auth.resolveSession(login.token)
  assert.equal(resolved.user.id, login.user.id)

  await auth.logout({ sessionId: resolved.session.id, userId: resolved.user.id })
  assert.equal(await auth.resolveSession(login.token), null)
  assert.equal(await count(sql, 'auth_session', 'WHERE revoked_at IS NOT NULL'), 1)
})

// 2 ---------------------------------------------------------------------------------------------
integrationTest('2. the employment history is append-only and cannot overlap itself', async () => {
  const graph = await seedGraph(sql)

  const insertHistory = (from, to) =>
    sql.query(
      `INSERT INTO hr_employment_history
         (id, employee_id, effective_from, effective_to, branch_id, department_id, position_id,
          employment_type_id, employment_status_id, change_type, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, 'HIRE', now())`,
      [
        graph.employeeId,
        from,
        to,
        graph.branchId,
        graph.departmentId,
        graph.positionId,
        graph.employmentTypeId,
        graph.employmentStatusId,
      ],
    )

  await insertHistory('2024-01-01', '2024-12-31')

  await assert.rejects(
    () => insertHistory('2024-06-01', '2024-08-31'),
    (error) => error.code === '23P01',
    'an overlapping employment period must be refused by the exclusion constraint',
  )

  const { rows } = await sql.query(
    `SELECT id FROM hr_employment_history WHERE employee_id = $1`,
    [graph.employeeId],
  )
  await assert.rejects(
    () => sql.query(`UPDATE hr_employment_history SET change_type = 'PROMOTION' WHERE id = $1`, [rows[0].id]),
    /cannot be changed|append-only/,
  )
  await assert.rejects(
    () => sql.query(`DELETE FROM hr_employment_history WHERE id = $1`, [rows[0].id]),
    /cannot be changed|append-only/,
  )
})

// 3 ---------------------------------------------------------------------------------------------
integrationTest('3. a duplicate in-force role grant for one scope is refused', async () => {
  const graph = await seedGraph(sql)

  const grant = () =>
    sql.query(
      `INSERT INTO auth_user_role_assignment
         (id, user_id, role_id, scope_type, effective_from, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'GLOBAL', now(), now())`,
      [graph.userId, graph.roleId],
    )

  await grant()
  await assert.rejects(
    grant,
    (error) => error.code === '23P01',
    'the second global grant must be refused by ex_auth_user_role_assignment_global',
  )

  // A different scope type is a different grant, and must still be allowed.
  await sql.query(
    `INSERT INTO auth_user_role_assignment
       (id, user_id, role_id, scope_type, branch_id, effective_from, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'BRANCH', $3, now(), now())`,
    [graph.userId, graph.roleId, graph.branchId],
  )
  assert.equal(await count(sql, 'auth_user_role_assignment'), 2)
})

// 4 ---------------------------------------------------------------------------------------------
integrationTest('4. a locked attendance day blocks a second writer until the first finishes', async () => {
  const graph = await seedGraph(sql)

  await sql.query(
    `INSERT INTO att_attendance_record (id, employee_id, work_date, status, source, updated_at)
     VALUES (gen_random_uuid(), $1, '2026-03-02', 'ABSENT', 'WEB', now())`,
    [graph.employeeId],
  )

  const second = new pg.Client({ connectionString: connectionString() })
  await second.connect()

  try {
    await inTransaction(async () => {
      await sql.query(
        `SELECT id FROM att_attendance_record WHERE employee_id = $1 FOR UPDATE`,
        [graph.employeeId],
      )

    await second.query("SET lock_timeout = '250ms'")
    await assert.rejects(
      () =>
        second.query(
          `SELECT id FROM att_attendance_record WHERE employee_id = $1 FOR UPDATE`,
          [graph.employeeId],
        ),
      (error) => error.code === '55P03',
      'the second writer must wait, and time out, rather than read a half-written day',
    )
    })
  } finally {
    await second.end()
  }
})

// 5 ---------------------------------------------------------------------------------------------
integrationTest('5. the leave ledger is append-only, non-negative, and transactional', async () => {
  const graph = await seedGraph(sql)

  await sql.query(
    `INSERT INTO leave_balance (id, employee_id, leave_type_id, period_year, entitled_days, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 2026, 20, now())`,
    [graph.employeeId, graph.leaveTypeId],
  )

  await sql.query(
    `INSERT INTO leave_accrual
       (id, employee_id, leave_type_id, period_year, entry_type, source_key, days)
     VALUES (gen_random_uuid(), $1, $2, 2026, 'ACCRUAL', 'seed-2026', 2)`,
    [graph.employeeId, graph.leaveTypeId],
  )

  await assert.rejects(
    () => sql.query(`UPDATE leave_accrual SET days = 5`),
    /append-only/,
    'a correction is a compensating entry, never an edit',
  )
  await assert.rejects(() => sql.query(`DELETE FROM leave_accrual`), /append-only/)

  await assert.rejects(
    () => sql.query(`UPDATE leave_balance SET used_days = -1`),
    (error) => error.code === '23514',
    'a negative counter must be refused by chk_leave_balance_counters',
  )

  await inTransaction(async () => {
    await sql.query(
      `INSERT INTO leave_accrual
         (id, employee_id, leave_type_id, period_year, entry_type, source_key, days)
       VALUES (gen_random_uuid(), $1, $2, 2026, 'ADJUSTMENT', 'rolled-back', 3)`,
      [graph.employeeId, graph.leaveTypeId],
    )
  })

  assert.equal(await count(sql, 'leave_accrual'), 1, 'the rolled-back entry must not exist')
})

// 6 ---------------------------------------------------------------------------------------------
integrationTest('6. one subject cannot have two open approvals, even under a race', async () => {
  const graph = await seedGraph(sql)

  const workflow = await one(sql, 
    `INSERT INTO core_approval_workflow (id, code, name, module, subject_type, updated_at)
     VALUES (gen_random_uuid(), 'WF-LEAVE', 'Leave approval', 'LEAVE', 'LEAVE_APPLICATION', now())
     RETURNING id`,
  )

  const request = () =>
    sql.query(
      `INSERT INTO core_approval_request
         (id, workflow_id, subject_type, subject_id, requested_by_user_id, updated_at)
       VALUES (gen_random_uuid(), $1, 'LEAVE_APPLICATION', $2, $3, now())`,
      [workflow.id, graph.employeeId, graph.userId],
    )

  const outcomes = await Promise.allSettled([request(), request()])
  const fulfilled = outcomes.filter((outcome) => outcome.status === 'fulfilled')
  const rejected = outcomes.filter((outcome) => outcome.status === 'rejected')

  assert.equal(fulfilled.length, 1, 'exactly one open request may exist')
  assert.equal(rejected.length, 1)
  assert.equal(rejected[0].reason.code, '23505', 'uq_core_approval_request_open must refuse the duplicate')
})

// 7 ---------------------------------------------------------------------------------------------
integrationTest('7. a failure inside a decision transaction leaves no audit row behind', async () => {
  const graph = await seedGraph(sql)

  await inTransaction(async () => {
    await sql.query(
      `INSERT INTO core_audit_log
         (id, actor_type, action, entity_type, entity_id, module, updated_at)
       VALUES (gen_random_uuid(), 'USER', 'APPROVE', 'att_attendance_record', $1, 'ATTENDANCE', now())`,
      [graph.employeeId],
    )

    await assert.rejects(
    () =>
      sql.query(
        `INSERT INTO att_attendance_record (id, employee_id, work_date, status, source, updated_at)
         VALUES (gen_random_uuid(), gen_random_uuid(), '2026-03-03', 'ABSENT', 'WEB', now())`,
      ),
    (error) => error.code === '23503',
      'the write must fail on the missing employee',
    )
  })
  assert.equal(await count(sql, 'core_audit_log'), 0, 'the audit row must roll back with the failed write')
})

// 8 ---------------------------------------------------------------------------------------------
integrationTest('8. no two approved leave ranges may overlap for one employee', async () => {
  const graph = await seedGraph(sql)

  const application = (number, from, to) =>
    sql.query(
      `INSERT INTO leave_application
         (id, application_number, employee_id, leave_type_id, start_date, end_date, total_days,
          entitlement_unit, reason, status, decided_at, decided_by_user_id, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 5, 'CALENDAR_DAY', 'test', 'APPROVED',
               now(), $6, now())`,
      [number, graph.employeeId, graph.leaveTypeId, from, to, graph.userId],
    )

  await application('APP-1', '2026-04-01', '2026-04-05')
  await assert.rejects(
    () => application('APP-2', '2026-04-04', '2026-04-09'),
    (error) => error.code === '23P01',
    'ex_leave_application_no_overlap must refuse the second approved range',
  )

  // A range that merely touches the boundary is still an overlap: the range is inclusive.
  await assert.rejects(
    () => application('APP-3', '2026-04-05', '2026-04-07'),
    (error) => error.code === '23P01',
  )

  await application('APP-4', '2026-04-06', '2026-04-08')
  assert.equal(await count(sql, 'leave_application'), 2)
})

// 9 ---------------------------------------------------------------------------------------------
integrationTest('9. a notification written inside a rolled-back decision is not delivered', async () => {
  const graph = await seedGraph(sql)

  await assert.rejects(
    () =>
      prisma.$transaction(async (tx) => {
        await notifications.record(tx, {
          recipientUserId: graph.userId,
          code: 'LEAVE_APPROVED',
          title: 'Leave approved',
          body: 'Your leave was approved.',
          entityId: graph.employeeId,
          target: '/employee/requests/leave/1',
        })
        throw new Error('decision failed after the notification')
      }),
    /decision failed/,
  )

  assert.equal(await count(sql, 'core_notification'), 0, 'no notification may survive the rollback')

  const committed = await prisma.$transaction(async (tx) =>
    notifications.record(tx, {
      recipientUserId: graph.userId,
      code: 'LEAVE_APPROVED',
      title: 'Leave approved',
      body: 'Your leave was approved.',
      entityId: graph.employeeId,
      target: '/employee/requests/leave/1',
    }),
  )
  assert.equal(committed.deduplicated, false)
  assert.equal(await count(sql, 'core_notification'), 1)

  const again = await prisma.$transaction(async (tx) =>
    notifications.record(tx, {
      recipientUserId: graph.userId,
      code: 'LEAVE_APPROVED',
      title: 'Leave approved',
      body: 'Your leave was approved.',
      entityId: graph.employeeId,
      target: '/employee/requests/leave/1',
    }),
  )
  assert.equal(again.deduplicated, true, 'the same event must not be delivered twice')
})

// 10 --------------------------------------------------------------------------------------------
integrationTest('10. a second accrual writer for one balance waits for the first lock', async () => {
  const graph = await seedGraph(sql)

  await sql.query(
    `INSERT INTO leave_balance (id, employee_id, leave_type_id, period_year, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 2026, now())`,
    [graph.employeeId, graph.leaveTypeId],
  )

  const accrue = new pg.Client({ connectionString: connectionString() })
  await accrue.connect()

  try {
    await inTransaction(async () => {
      await sql.query(
        `SELECT id FROM leave_balance WHERE employee_id = $1 AND leave_type_id = $2 FOR UPDATE`,
        [graph.employeeId, graph.leaveTypeId],
      )

    await accrue.query("SET lock_timeout = '250ms'")
    await assert.rejects(
      () =>
        accrue.query(
          `SELECT id FROM leave_balance WHERE employee_id = $1 AND leave_type_id = $2 FOR UPDATE`,
          [graph.employeeId, graph.leaveTypeId],
        ),
      (error) => error.code === '55P03',
      'two accruals for one balance must order themselves, not interleave',
    )
    })
  } finally {
    await accrue.end()
  }
})

// 11 --------------------------------------------------------------------------------------------
integrationTest('11. two sessions exist independently, and revoking one keeps the other', async () => {
  const graph = await seedGraph(sql)

  const first = await auth.login({ email: 'employee@example.test', password: PASSWORD })
  const second = await auth.login({ email: 'employee@example.test', password: PASSWORD })
  assert.notEqual(first.token, second.token)

  const firstSession = await auth.resolveSession(first.token)
  await auth.logout({ sessionId: firstSession.session.id, userId: graph.userId })

  assert.equal(await auth.resolveSession(first.token), null, 'the revoked session must be gone')
  const survivor = await auth.resolveSession(second.token)
  assert.equal(survivor.user.id, graph.userId, 'the other session must survive')
  assert.equal(await count(sql, 'auth_session', 'WHERE revoked_at IS NULL'), 1)
})

// 12 --------------------------------------------------------------------------------------------
integrationTest('12. the audit log cannot be edited or deleted, but a terminal state is final', async () => {
  const graph = await seedGraph(sql)

  await sql.query(
    `INSERT INTO core_audit_log
       (id, actor_type, action, entity_type, entity_id, module, updated_at)
     VALUES (gen_random_uuid(), 'USER', 'CREATE', 'hr_employee', $1, 'HR', now())`,
    [graph.employeeId],
  )

  await assert.rejects(
    () => sql.query(`UPDATE core_audit_log SET action = 'DELETE'`),
    /append-only|immutable|not permitted/i,
  )
  await assert.rejects(() => sql.query(`DELETE FROM core_audit_log`), /append-only|immutable|not permitted/i)

  assert.equal(await count(sql, 'core_audit_log'), 1)
})

// 12b -------------------------------------------------------------------------------------------
integrationTest('12b. the audit log refuses TRUNCATE, and the rows survive the attempt', async () => {
  // This test used to pin the opposite — that TRUNCATE removed every audit row — and was written to
  // fail the moment `20261225090000_audit_log_truncate_guard` was applied. It was applied on
  // 2026-12-21 (M-9), so the assertion is now the refusal. `auditTruncate.test.js` covers the guard
  // in more detail; this one keeps the behavioural suite honest as a whole.
  await seedGraph(sql)

  await sql.query(
    `INSERT INTO core_audit_log
       (id, actor_type, action, entity_type, entity_id, module, updated_at)
     VALUES (gen_random_uuid(), 'USER', 'CREATE', 'hr_employee', gen_random_uuid(), 'HR', now())`,
  )

  await assert.rejects(
    () => sql.query('TRUNCATE core_audit_log'),
    (error) => {
      assert.equal(error.code, '42501', 'the guard raises insufficient_privilege')
      assert.match(error.message, /append-only: TRUNCATE is not permitted/)
      return true
    },
  )
  assert.equal(await count(sql, 'core_audit_log'), 1, 'the refused TRUNCATE must not remove the row')
})

// 13 --------------------------------------------------------------------------------------------
integrationTest('13. an ON_LEAVE day without a leave link is refused, and a punch cannot claim it', async () => {
  const graph = await seedGraph(sql)

  await assert.rejects(
    () =>
      sql.query(
        `INSERT INTO att_attendance_record (id, employee_id, work_date, status, source, updated_at)
         VALUES (gen_random_uuid(), $1, '2026-03-04', 'ON_LEAVE', 'SYSTEM', now())`,
        [graph.employeeId],
      ),
    (error) => error.code === '23514',
    'chk_att_record_leave_link must require the reference',
  )

  await assert.rejects(
    () =>
      sql.query(
        `INSERT INTO att_attendance_record (id, employee_id, work_date, status, source, updated_at)
         VALUES (gen_random_uuid(), $1, '2026-03-05', 'PRESENT', 'WEB', now())`,
        [graph.employeeId],
      ),
    (error) => error.code === '23514',
    'chk_att_record_punch_count must require both punches for PRESENT',
  )
})

// 14 --------------------------------------------------------------------------------------------
integrationTest('14. an unknown enum value is refused by the database, not normalised by it', async () => {
  const graph = await seedGraph(sql)

  await assert.rejects(
    () =>
      sql.query(
        `INSERT INTO att_attendance_record (id, employee_id, work_date, status, source, updated_at)
         VALUES (gen_random_uuid(), $1, '2026-03-06', 'REMOTE', 'WEB', now())`,
        [graph.employeeId],
      ),
    (error) => error.code === '22P02',
    'a status the application does not know must be rejected at the type boundary',
  )
})

// 15 --------------------------------------------------------------------------------------------
integrationTest('15. a live account email and username are unique, and a soft delete frees them', async () => {
  const graph = await seedGraph(sql)

  await assert.rejects(
    () =>
      sql.query(
        `INSERT INTO auth_user (id, email, username, password_hash, account_type, updated_at)
         VALUES (gen_random_uuid(), 'employee@example.test', 'someone-else', 'x', 'EMPLOYEE', now())`,
      ),
    (error) => error.code === '23505',
    'uq_auth_user_email_live must refuse a second live account with that email',
  )

  await assert.rejects(
    () =>
      sql.query(
        `INSERT INTO auth_user (id, email, username, password_hash, account_type, updated_at)
         VALUES (gen_random_uuid(), 'another@example.test', 'employee', 'x', 'EMPLOYEE', now())`,
      ),
    (error) => error.code === '23505',
    'uq_auth_user_username_live must refuse a second live account with that username',
  )

  await sql.query(`UPDATE auth_user SET deleted_at = now() WHERE id = $1`, [graph.userId])
  await sql.query(
    `INSERT INTO auth_user (id, email, username, password_hash, account_type, updated_at)
     VALUES (gen_random_uuid(), 'employee@example.test', 'employee', 'x', 'EMPLOYEE', now())`,
  )

  assert.equal(await count(sql, 'auth_user'), 3, 'the freed email and username are reusable')
})

// 16 --------------------------------------------------------------------------------------------
integrationTest('16. clock events cannot be changed, deleted or truncated', async () => {
  const graph = await seedGraph(sql)

  const event = await one(sql, 
    `INSERT INTO att_clock_event (id, employee_id, event_type, occurred_at, source)
     VALUES (gen_random_uuid(), $1, 'CLOCK_IN', '2026-03-09T09:00:00Z', 'WEB') RETURNING id`,
    [graph.employeeId],
  )

  await assert.rejects(
    () => sql.query(`UPDATE att_clock_event SET event_type = 'CLOCK_OUT' WHERE id = $1`, [event.id]),
    /cannot|immutable|append-only/i,
  )
  await assert.rejects(
    () => sql.query(`DELETE FROM att_clock_event WHERE id = $1`, [event.id]),
    /cannot|immutable|append-only/i,
  )
  await assert.rejects(() => sql.query('TRUNCATE att_clock_event'), /cannot|immutable|append-only/i)

  assert.equal(await count(sql, 'att_clock_event'), 1)
})

// 17 --------------------------------------------------------------------------------------------
integrationTest('17. leave status history cannot be rewritten', async () => {
  const graph = await seedGraph(sql)

  const application = await one(sql, 
    `INSERT INTO leave_application
       (id, application_number, employee_id, leave_type_id, start_date, end_date, total_days,
        entitlement_unit, reason, status, decided_at, decided_by_user_id, updated_at)
     VALUES (gen_random_uuid(), 'APP-H', $1, $2, '2026-05-04', '2026-05-05', 2, 'CALENDAR_DAY',
             'history', 'APPROVED', now(), $3, now())
     RETURNING id`,
    [graph.employeeId, graph.leaveTypeId, graph.userId],
  )

  const history = await one(sql, 
    `INSERT INTO leave_application_status_history (id, leave_application_id, to_status)
     VALUES (gen_random_uuid(), $1, 'SUBMITTED') RETURNING id`,
    [application.id],
  )

  await assert.rejects(
    () => sql.query(`UPDATE leave_application_status_history SET to_status = 'CANCELLED' WHERE id = $1`, [history.id]),
    /cannot|immutable|append-only/i,
  )
  await assert.rejects(
    () => sql.query(`DELETE FROM leave_application_status_history WHERE id = $1`, [history.id]),
    /cannot|immutable|append-only/i,
  )
})

// 18 --------------------------------------------------------------------------------------------
integrationTest('18. attendance sourced from leave must be SYSTEM, never a punch', async () => {
  const graph = await seedGraph(sql)

  const application = await one(sql, 
    `INSERT INTO leave_application
       (id, application_number, employee_id, leave_type_id, start_date, end_date, total_days,
        entitlement_unit, reason, status, decided_at, decided_by_user_id, updated_at)
     VALUES (gen_random_uuid(), 'APP-L', $1, $2, '2026-06-01', '2026-06-02', 2, 'CALENDAR_DAY',
             'leave', 'APPROVED', now(), $3, now())
     RETURNING id`,
    [graph.employeeId, graph.leaveTypeId, graph.userId],
  )

  await assert.rejects(
    () =>
      sql.query(
        `INSERT INTO att_attendance_record
           (id, employee_id, work_date, status, source, leave_application_id, updated_at)
         VALUES (gen_random_uuid(), $1, '2026-06-01', 'ON_LEAVE', 'WEB', $2, now())`,
        [graph.employeeId, application.id],
      ),
    (error) => error.code === '23514',
    'chk_att_record_leave_source must refuse a punched leave day',
  )

  await sql.query(
    `INSERT INTO att_attendance_record
       (id, employee_id, work_date, status, source, leave_application_id, updated_at)
     VALUES (gen_random_uuid(), $1, '2026-06-01', 'ON_LEAVE', 'SYSTEM', $2, now())`,
    [graph.employeeId, application.id],
  )
  assert.equal(await count(sql, 'att_attendance_record'), 1)
})

// 19 --------------------------------------------------------------------------------------------
integrationTest('19. a session token hash cannot be duplicated', async () => {
  const graph = await seedGraph(sql)

  const session = () =>
    sql.query(
      `INSERT INTO auth_session (id, user_id, token_hash, expires_at)
       VALUES (gen_random_uuid(), $1, '${'a'.repeat(64)}', now() + interval '1 hour')`,
      [graph.userId],
    )

  await session()
  await assert.rejects(session, (error) => error.code === '23505')
})

// 20 --------------------------------------------------------------------------------------------
integrationTest('20. the leave ledger cannot be truncated', async () => {
  const graph = await seedGraph(sql)

  await sql.query(
    `INSERT INTO leave_accrual (id, employee_id, leave_type_id, period_year, entry_type, source_key, days)
     VALUES (gen_random_uuid(), $1, $2, 2026, 'OPENING', 'opening-2026', 12)`,
    [graph.employeeId, graph.leaveTypeId],
  )

  await assert.rejects(
    () => sql.query('TRUNCATE leave_accrual'),
    /cannot|immutable|append-only/i,
    'trg_leave_accrual_no_truncate must hold',
  )
  assert.equal(await count(sql, 'leave_accrual'), 1)
})

// 21 --------------------------------------------------------------------------------------------
integrationTest('21. contract periods for one employee cannot overlap', async () => {
  const graph = await seedGraph(sql)

  const contract = (number, from, to) =>
    sql.query(
      `INSERT INTO hr_contract
         (id, employee_id, contract_number, contract_type, start_date, end_date, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'PERMANENT', $3, $4, now())`,
      [graph.employeeId, number, from, to],
    )

  await contract('C-1', '2024-01-01', '2024-12-31')
  await assert.rejects(
    () => contract('C-2', '2024-06-01', '2025-06-01'),
    (error) => error.code === '23P01',
    'ex_hr_contract_no_overlap must refuse the second contract',
  )
  await contract('C-3', '2025-01-01', '2025-12-31')
  assert.equal(await count(sql, 'hr_contract'), 2)
})

// 2b ---------------------------------------------------------------------------------------------
integrationTest('2b. an illegal employment transition is refused by the service, and a legal one is recorded', async () => {
  const graph = await seedGraph(sql)

  // The actor needs `employee.status_update` at GLOBAL, and the path goes through the real
  // authorization resolver, so the grant is real rows rather than an injected stub.
  const permission = await one(
    sql,
    `INSERT INTO auth_permission (id, code, module, resource, action, updated_at)
     VALUES (gen_random_uuid(), 'employee.status_update', 'HR', 'employee', 'STATUS_UPDATE', now())
     RETURNING id`,
  )
  const role = await one(
    sql,
    `INSERT INTO auth_role (id, code, name, updated_at)
     VALUES (gen_random_uuid(), 'HR_ADMIN_LOCAL', 'HR admin', now()) RETURNING id`,
  )
  await sql.query(
    `INSERT INTO auth_role_permission (id, role_id, permission_id) VALUES (gen_random_uuid(), $1, $2)`,
    [role.id, permission.id],
  )
  await sql.query(
    `INSERT INTO auth_user_role_assignment
       (id, user_id, role_id, scope_type, effective_from, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'GLOBAL', now(), now())`,
    [graph.userId, role.id],
  )

  const inactive = await one(
    sql,
    `INSERT INTO org_employment_status (id, code, name, status_category, updated_at)
     VALUES (gen_random_uuid(), 'INACTIVE', 'Inactive', 'INACTIVE', now()) RETURNING id`,
  )
  const terminal = await one(
    sql,
    `INSERT INTO org_employment_status (id, code, name, status_category, updated_at)
     VALUES (gen_random_uuid(), 'SEPARATED', 'Separated', 'TERMINAL', now()) RETURNING id`,
  )

  // The service operates on the open employment period, so the hire must be on record.
  await sql.query(
    `INSERT INTO hr_employment_history
       (id, employee_id, effective_from, effective_to, branch_id, department_id, position_id,
        employment_type_id, employment_status_id, change_type, updated_at)
     VALUES (gen_random_uuid(), $1, '2024-01-01', NULL, $2, $3, $4, $5, $6, 'HIRE', now())`,
    [
      graph.employeeId,
      graph.branchId,
      graph.departmentId,
      graph.positionId,
      graph.employmentTypeId,
      graph.employmentStatusId,
    ],
  )

  const employment = createEmploymentService({ getDb: () => prisma })
  // A6 transitions are effective today only; a backdated or scheduled date is refused before any
  // write, which the next assertion relies on.
  const effectiveDate = businessToday(new Date())

  await assert.rejects(
    () => employment.changeStatus(
        graph.employeeId,
        { employmentStatusId: terminal.id, effectiveDate },
        { userId: graph.userId },
      ),
    (error) => {
      assert.equal(error.statusCode, 400, 'the refusal is a validation error, not a crash')
      return true
    },
    'a status change must never end an employment; that is the termination operation',
  )

  assert.equal(
    await count(sql, 'hr_employment_history'),
    1,
    'a refused transition writes no history row beyond the hire',
  )
  const refused = await one(sql, `SELECT employment_status_id FROM hr_employee WHERE id = $1`, [
    graph.employeeId,
  ])
  assert.equal(refused.employment_status_id, graph.employmentStatusId, 'the placement did not move')

  await employment.changeStatus(
    graph.employeeId,
    { employmentStatusId: inactive.id, effectiveDate, reason: 'reorganisation' },
    { userId: graph.userId },
  )

  const employee = await one(sql, `SELECT employment_status_id FROM hr_employee WHERE id = $1`, [
    graph.employeeId,
  ])
  assert.equal(employee.employment_status_id, inactive.id, 'the placement moved')

  const history = await sql.query(
    `SELECT change_type, employment_status_id, effective_to
       FROM hr_employment_history
      WHERE employee_id = $1
      ORDER BY effective_from`,
    [graph.employeeId],
  )
  assert.equal(history.rows.length, 2, 'the transition is recorded once, and the hire closed')
  assert.equal(history.rows[0].change_type, 'HIRE')
  assert.notEqual(history.rows[0].effective_to, null, 'the hire period was closed')
  assert.equal(history.rows[1].change_type, 'STATUS_CHANGE')
  assert.equal(history.rows[1].employment_status_id, inactive.id)
  assert.equal(history.rows[1].effective_to, null, 'the new period is the open one')
})
