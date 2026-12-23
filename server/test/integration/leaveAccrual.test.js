import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { createAuthorizationService } from '../../src/services/authorization.service.js'
import { createLeaveAccrualService } from '../../src/services/leaveAccrual.service.js'
import { count, lockDatabase, one, seedGraph, unlockDatabase } from './harness.js'
import { connectionString, integrationEnabled, integrationTest } from './support.js'

/**
 * Scenario 13 of `DATABASE_READINESS.md` §7: monthly accrual in arrears, run twice concurrently.
 *
 * Accrual is per employee and per period, and the ledger is the record. Two concurrent runs for the
 * same period must therefore leave one entry, not two, and the balance cache must agree with it.
 * The month chosen is in the past because accrual in arrears refuses the current month.
 */

let sql
let prisma
let accrual
let graph

// Accrual is in arrears: running for December credits November.
const PERIOD_YEAR = 2026
const PERIOD_MONTH = 11
const RUN_YEAR = 2026
const RUN_MONTH = 12
const ACCRUAL_DAYS = 2.5

before(async () => {
  if (!integrationEnabled) return

  sql = new pg.Client({ connectionString: connectionString() })
  await sql.connect()
  await lockDatabase(sql)
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: connectionString() }) })
  accrual = createLeaveAccrualService({
    getDb: () => prisma,
    authorization: createAuthorizationService({ getDb: () => prisma }),
  })
})

after(async () => {
  if (prisma) await prisma.$disconnect()
  if (sql) {
    await unlockDatabase(sql).catch(() => {})
    await sql.end()
  }
})

async function seed() {
  graph = await seedGraph(sql)

  await sql.query(`UPDATE hr_employee SET hire_date = '2026-01-05' WHERE id = $1`, [
    graph.employeeId,
  ])

  await sql.query(
    `INSERT INTO leave_policy
       (id, code, name, leave_type_id, entitlement_unit, annual_entitlement_days,
        accrual_frequency, accrual_amount, effective_from, updated_at)
     VALUES (gen_random_uuid(), 'ANNUAL-STD', 'Annual leave, standard', $1, 'WORKING_DAY', 30,
             'MONTHLY', $2, '2026-01-01', now())`,
    [graph.leaveTypeId, ACCRUAL_DAYS],
  )

  const permission = await one(
    sql,
    `INSERT INTO auth_permission (id, code, module, resource, action, updated_at)
     VALUES (gen_random_uuid(), 'leave_accrual.execute', 'LEAVE', 'leave_accrual', 'EXECUTE', now())
     RETURNING id`,
  )
  const role = await one(
    sql,
    `INSERT INTO auth_role (id, code, name, updated_at)
     VALUES (gen_random_uuid(), 'ROLE_ACCRUAL', 'ROLE_ACCRUAL', now()) RETURNING id`,
  )
  await sql.query(
    `INSERT INTO auth_role_permission (id, role_id, permission_id) VALUES (gen_random_uuid(), $1, $2)`,
    [role.id, permission.id],
  )
  await sql.query(
    `INSERT INTO auth_user_role_assignment (id, user_id, role_id, scope_type, effective_from, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'GLOBAL', now(), now())`,
    [graph.otherUserId, role.id],
  )
}

integrationTest('13. two concurrent accrual runs credit each employee once, not twice', async () => {
  await seed()

  const run = () =>
    accrual.runMonthlyAccrual({
      user: { userId: graph.otherUserId },
      actor: { userId: graph.otherUserId },
      periodYear: RUN_YEAR,
      periodMonth: RUN_MONTH,
    })

  const results = await Promise.allSettled([run(), run()])

  for (const result of results) {
    assert.equal(result.status, 'fulfilled', `an accrual run failed: ${result.reason?.message}`)
  }

  // Idempotency is not "the ledger ends up right" — it is "neither run reports a failure". Before the
  // run took the employee row lock, the loser of this race hit the unique key, its transaction was
  // aborted, and the employee was reported as failed while the ledger still looked correct.
  for (const result of results) {
    assert.deepEqual(result.value.failures, [], 'a concurrent run reported no employee as failed')
    assert.equal(result.value.failed, 0, 'no employee failed during the race')
  }
  assert.equal(
    results.reduce((total, result) => total + result.value.created, 0),
    2,
    'each employee is credited once across the two runs',
  )

  const entries = await count(sql, 'leave_accrual', 'WHERE employee_id = $1', [graph.employeeId])
  assert.equal(entries, 1, 'accrual is idempotent per employee and period: one ledger entry')

  const entry = await one(
    sql,
    `SELECT days, period_year, period_month FROM leave_accrual WHERE employee_id = $1`,
    [graph.employeeId],
  )
  assert.equal(Number(entry.days), ACCRUAL_DAYS)
  assert.equal(entry.period_year, PERIOD_YEAR)
  assert.equal(entry.period_month, PERIOD_MONTH)

  const balance = await one(
    sql,
    `SELECT accrued_days FROM leave_balance
      WHERE employee_id = $1 AND period_year = $2`,
    [graph.employeeId, PERIOD_YEAR],
  )
  assert.equal(
    Number(balance.accrued_days),
    ACCRUAL_DAYS,
    'the balance cache equals the ledger, not twice the ledger',
  )

  // Both employees in the fixture graph accrue once each, so every reported entry must exist and
  // nothing may be reported that was not written:
  const reportedIds = [...new Set(results.flatMap((result) => result.value.entries.map((e) => e.id)))]
  const persisted = await sql.query(`SELECT id FROM leave_accrual WHERE id = ANY($1::uuid[])`, [
    reportedIds,
  ])
  assert.equal(persisted.rows.length, reportedIds.length, 'every reported entry was written once')
  assert.equal(await count(sql, 'leave_accrual'), 2, 'one entry per active employee, no duplicates')

  const replay = await accrual.runMonthlyAccrual({
    user: { userId: graph.otherUserId },
    actor: { userId: graph.otherUserId },
    periodYear: RUN_YEAR,
    periodMonth: RUN_MONTH,
  })
  assert.equal(replay.created, 0, 'a third run finds the entries and creates nothing')
  assert.equal(replay.failed, 0, 'the replay is a no-op, not a failure')
  assert.equal(await count(sql, 'leave_accrual'), 2, 'idempotency holds after the race')
})

integrationTest('13b. accrual for the current month is refused, and writes nothing', async () => {
  await seed()

  await assert.rejects(
    () =>
      accrual.runMonthlyAccrual({
        user: { userId: graph.otherUserId },
        actor: { userId: graph.otherUserId },
        periodYear: 2027,
        periodMonth: 1,
      }),
    (error) => {
      assert.equal(error.statusCode, 400)
      assert.match(JSON.stringify(error.details), /2026-12|month ends/i)
      return true
    },
    'monthly accrual runs in arrears: the month must have ended',
  )

  assert.equal(await count(sql, 'leave_accrual'), 0)
  assert.equal(await count(sql, 'leave_balance'), 0)
})
