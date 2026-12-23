import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { createAttendanceCorrectionService } from '../../src/services/attendanceCorrection.service.js'
import { createAuthorizationService } from '../../src/services/authorization.service.js'
import { businessToday } from '../../src/utils/businessDate.js'
import { count, lockDatabase, one, seedGraph, unlockDatabase } from './harness.js'
import { connectionString, integrationEnabled, integrationTest } from './support.js'

/**
 * Scenario 4 of `DATABASE_READINESS.md` §7: two administrative corrections for one attendance day.
 *
 * The correction service takes the employee's row lock before it reads the current values, so two
 * corrections for the same day queue rather than race. What this file proves is the property that
 * matters under concurrency — no lost update and no half-applied state: whichever correction wins,
 * the day ends as one coherent correction, both are recorded in `att_attendance_correction`, and both
 * leave an audit row. It also proves the service's self-edit refusal against real rows.
 */

let sql
let prisma
let corrections
let graph

const REASON = 'Clock machine was offline for the morning'

before(async () => {
  if (!integrationEnabled) return

  sql = new pg.Client({ connectionString: connectionString() })
  await sql.connect()
  await lockDatabase(sql)
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: connectionString() }) })
  corrections = createAttendanceCorrectionService({
    db: prisma,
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

/** Grant one permission to one account through the real catalogue tables. */
async function grant(userId, code) {
  const permission = await one(
    sql,
    `INSERT INTO auth_permission (id, code, module, resource, action, updated_at)
     VALUES (gen_random_uuid(), $1, 'ATTENDANCE', 'attendance', 'UPDATE', now()) RETURNING id`,
    [code],
  )
  const role = await one(
    sql,
    `INSERT INTO auth_role (id, code, name, updated_at)
     VALUES (gen_random_uuid(), $1, $1, now()) RETURNING id`,
    [`ROLE_${code.replace('.', '_').toUpperCase()}`],
  )
  await sql.query(
    `INSERT INTO auth_role_permission (id, role_id, permission_id)
     VALUES (gen_random_uuid(), $1, $2)`,
    [role.id, permission.id],
  )
  await sql.query(
    `INSERT INTO auth_user_role_assignment (id, user_id, role_id, scope_type, effective_from, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'GLOBAL', now(), now())`,
    [userId, role.id],
  )
}

async function seedDay() {
  graph = await seedGraph(sql)
  await grant(graph.otherUserId, 'attendance.update')

  const workDate = businessToday(new Date())
  const record = await one(
    sql,
    `INSERT INTO att_attendance_record
       (id, employee_id, work_date, first_clock_in_at, last_clock_out_at, worked_minutes,
        status, source, updated_at)
     VALUES (gen_random_uuid(), $1, $2,
             ($2::date + time '09:00') AT TIME ZONE 'UTC',
             ($2::date + time '17:00') AT TIME ZONE 'UTC',
             480, 'PRESENT', 'WEB', now())
     RETURNING id`,
    [graph.employeeId, workDate],
  )

  return { recordId: record.id, workDate }
}

const clock = (workDate, time) => `${workDate}T${time}:00.000Z`

integrationTest('4. two concurrent corrections for one day never leave a mixed record', async () => {
  const { recordId, workDate } = await seedDay()

  const first = {
    firstClockInAt: clock(workDate, '08:30'),
    lastClockOutAt: clock(workDate, '16:30'),
    reason: REASON,
  }
  const second = {
    firstClockInAt: clock(workDate, '09:15'),
    lastClockOutAt: clock(workDate, '17:45'),
    reason: REASON,
  }

  const actor = { userId: graph.otherUserId }
  const results = await Promise.allSettled([
    corrections.directEdit(recordId, first, actor),
    corrections.directEdit(recordId, second, actor),
  ])

  for (const result of results) {
    assert.equal(result.status, 'fulfilled', `a correction failed: ${result.reason?.message}`)
  }

  const record = await one(
    sql,
    `SELECT first_clock_in_at, last_clock_out_at, status, is_corrected
       FROM att_attendance_record WHERE id = $1`,
    [recordId],
  )

  const applied = [first, second].filter(
    (candidate) =>
      record.first_clock_in_at.toISOString() === candidate.firstClockInAt &&
      record.last_clock_out_at.toISOString() === candidate.lastClockOutAt,
  )

  assert.equal(applied.length, 1, 'the day holds one whole correction, never a mix of the two')
  assert.equal(record.is_corrected, true)
  assert.equal(record.status, 'PRESENT')

  assert.equal(
    await count(sql, 'att_attendance_correction', 'WHERE attendance_record_id = $1', [recordId]),
    2,
    'both corrections are recorded, so the history is not rewritten by the winner',
  )
  assert.equal(
    await count(sql, 'core_audit_log', 'WHERE entity_id = $1', [recordId]),
    2,
    'each correction leaves its own audit row',
  )
})

integrationTest('4b. an administrator cannot correct their own attendance, and nothing changes', async () => {
  const { recordId, workDate } = await seedDay()
  await grant(graph.userId, 'attendance.update.self')

  await assert.rejects(
    () =>
      corrections.directEdit(
        recordId,
        { firstClockInAt: clock(workDate, '08:00'), reason: REASON },
        { userId: graph.userId },
      ),
    (error) => error.name === 'ForbiddenError',
    'the self-edit refusal is enforced by the service, not by the interface',
  )

  const record = await one(
    sql,
    `SELECT first_clock_in_at, is_corrected FROM att_attendance_record WHERE id = $1`,
    [recordId],
  )
  assert.equal(record.first_clock_in_at.toISOString(), clock(workDate, '09:00'))
  assert.equal(record.is_corrected, false, 'a refused correction writes nothing')
  assert.equal(
    await count(sql, 'att_attendance_correction', 'WHERE attendance_record_id = $1', [recordId]),
    0,
  )
})
