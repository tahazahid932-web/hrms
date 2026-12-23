import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { after, before } from 'node:test'
import pg from 'pg'
import { lockDatabase, unlockDatabase } from './harness.js'
import { connectionString, integrationEnabled, integrationTest } from './support.js'

/**
 * M-9 — the audit log must refuse TRUNCATE as firmly as it refuses UPDATE and DELETE.
 *
 * `20261225090000_audit_log_truncate_guard` was approved, applied to `systems_workforce_test` with
 * `prisma migrate deploy`, and verified there. This file now has **one** state: the guard exists and
 * every requirement runs as a refusal. The former "pending" branch — which truncated the table to
 * pin the open gap — is gone, because a test that empties the audit log is not something to keep
 * once the hole is closed.
 *
 * The guard's limit is stated where it belongs (`DATABASE_READINESS.md`, `SECURITY_REVIEW.md`):
 * a role that may `ALTER TABLE … DISABLE TRIGGER` can still defeat it. This suite proves the
 * protection against a normal writer, not against a superuser.
 */

const MIGRATION = '20261225090000_audit_log_truncate_guard'
const TRIGGER = 'trg_core_audit_log_no_truncate'
const MESSAGE = 'core_audit_log is append-only: TRUNCATE is not permitted'

let sql

before(async () => {
  if (!integrationEnabled) return

  sql = new pg.Client({ connectionString: connectionString() })
  await sql.connect()
  await lockDatabase(sql)
})

after(async () => {
  if (sql) {
    await unlockDatabase(sql).catch(() => {})
    await sql.end()
  }
})

const auditCount = async () =>
  (await sql.query(`SELECT count(*)::int AS n FROM core_audit_log`)).rows[0].n

const insertAudit = () =>
  sql.query(
    `INSERT INTO core_audit_log (id, actor_type, action, entity_type, entity_id, module, updated_at)
     VALUES (gen_random_uuid(), 'USER', 'CREATE', 'hr_employee', gen_random_uuid(), 'HR', now())`,
  )

// static -----------------------------------------------------------------------------------------
integrationTest('the prepared migration defines a statement-level BEFORE TRUNCATE guard', () => {
  const file = path.join('prisma', 'migrations', MIGRATION, 'migration.sql')
  const sqlText = readFileSync(file, 'utf8').replace(/--[^\n]*/g, '')

  assert.match(
    sqlText,
    new RegExp(`CREATE\\s+TRIGGER\\s+"?${TRIGGER}"?\\s+BEFORE\\s+TRUNCATE\\s+ON\\s+"?core_audit_log"?`),
    'the trigger must be BEFORE TRUNCATE on core_audit_log',
  )
  assert.match(
    sqlText,
    /FOR\s+EACH\s+STATEMENT\s+EXECUTE\s+FUNCTION/,
    'TRUNCATE cannot be caught by a row trigger, so the trigger must be FOR EACH STATEMENT',
  )
  assert.match(sqlText, /RAISE\s+EXCEPTION/, 'the trigger must raise, not silently ignore')
  assert.doesNotMatch(
    sqlText,
    /DROP\s+TRIGGER|ALTER\s+TABLE\s+"?core_audit_log"?\s+DISABLE\s+TRIGGER/i,
    'the migration must not weaken the existing row-level protection',
  )
})

// 1 ----------------------------------------------------------------------------------------------
integrationTest('1. legitimate audit insertion still works', async () => {
  await insertAudit()

  const { rows } = await sql.query(`SELECT count(*)::int AS n FROM core_audit_log`)
  assert.ok(rows[0].n >= 1, 'the append-only rule must not block a write')
})

// 2 ----------------------------------------------------------------------------------------------
integrationTest('2. UPDATE is still rejected', async () => {
  await insertAudit()

  await assert.rejects(
    () => sql.query(`UPDATE core_audit_log SET action = 'DELETE'`),
    (error) => /append-only/.test(error.message),
  )
})

// 3 ----------------------------------------------------------------------------------------------
integrationTest('3. DELETE is still rejected', async () => {
  await insertAudit()

  await assert.rejects(
    () => sql.query(`DELETE FROM core_audit_log`),
    (error) => /append-only/.test(error.message),
  )
})

// 4 ----------------------------------------------------------------------------------------------
integrationTest('4. TRUNCATE is rejected with 42501 and removes nothing', async () => {
  await insertAudit()
  const before = await auditCount()

  await assert.rejects(
    () => sql.query('TRUNCATE core_audit_log'),
    (error) => {
      assert.equal(error.code, '42501', 'the guard raises insufficient_privilege')
      assert.match(error.message, new RegExp(MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      assert.match(error.hint ?? '', /retention process/, 'the hint must point at the retention route')
      return true
    },
  )

  assert.equal(await auditCount(), before, 'the refused TRUNCATE must not have removed anything')
})

integrationTest('4b. the guard is a non-deferrable, enabled, statement-level BEFORE TRUNCATE trigger', async () => {
  const { rows } = await sql.query(
    `SELECT t.tgenabled, t.tgdeferrable, t.tgtype, p.proname
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE c.relname = 'core_audit_log' AND t.tgname = $1 AND NOT t.tgisinternal`,
    [TRIGGER],
  )

  assert.equal(rows.length, 1, 'the trigger must exist on core_audit_log')
  assert.equal(rows[0].tgenabled, 'O', 'the trigger must be enabled')
  assert.equal(rows[0].tgdeferrable, false, 'a deferrable TRUNCATE guard could be postponed past commit')
  assert.equal(rows[0].proname, 'core_audit_log_block_truncate')
  // tgtype bit 0 (0x01) = ROW, so 0x20 (STATEMENT) without 0x01 is a statement-level trigger.
  assert.equal(rows[0].tgtype & 0x01, 0, 'a row-level trigger would never fire for TRUNCATE')
  assert.equal(rows[0].tgtype & 0x20, 0x20, 'the trigger must be FOR EACH STATEMENT')
})

integrationTest('4c. a TRUNCATE inside an explicit transaction aborts that transaction and the rows survive', async () => {
  await insertAudit()
  const before = await auditCount()

  await sql.query('BEGIN')
  await assert.rejects(() => sql.query('TRUNCATE core_audit_log'), (error) => error.code === '42501')
  await sql.query('ROLLBACK')

  assert.equal(await auditCount(), before, 'the aborted transaction must leave the audit log intact')
})

// 5 ----------------------------------------------------------------------------------------------
integrationTest('5. an ordinary application transaction can still write audit records', async () => {
  const previous = await auditCount()

  await sql.query('BEGIN')
  try {
    await insertAudit()
    await insertAudit()
    await sql.query('COMMIT')
  } catch (error) {
    await sql.query('ROLLBACK').catch(() => {})
    throw error
  }

  assert.equal(await auditCount(), previous + 2, 'both audit rows must commit with their transaction')
})

// 6 ----------------------------------------------------------------------------------------------
integrationTest('6. a failed business transaction still rolls its audit rows back', async () => {
  const previous = await auditCount()

  await sql.query('BEGIN')
  await insertAudit()

  await assert.rejects(
    () =>
      sql.query(
        `INSERT INTO att_attendance_record (id, employee_id, work_date, status, source, updated_at)
         VALUES (gen_random_uuid(), gen_random_uuid(), '2026-09-01', 'ABSENT', 'WEB', now())`,
      ),
    (error) => error.code === '23503',
  )

  await sql.query('ROLLBACK')

  assert.equal(await auditCount(), previous, 'the audit row must not survive a rolled-back transaction')
})
