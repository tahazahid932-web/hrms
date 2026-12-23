import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import pg from 'pg'
import { lockDatabase, unlockDatabase } from './harness.js'
import { connectionString, integrationEnabled, integrationTest } from './support.js'

/**
 * Catalog verification: does the database that the migrations produced match what the SQL claims?
 *
 * This is the first layer of PostgreSQL verification, and the only one that needs no fixtures. It
 * reads `pg_catalog` and asserts that the objects the application depends on exist, with the
 * predicates and targets that were written. It cannot tell you whether a constraint *refuses* the
 * wrong write — that needs behavioural probes, which need fixture data and come next
 * (`docs/production/DATABASE_READINESS.md` §6).
 *
 * Every expectation below is a constant taken from the migration SQL by hand. If a migration
 * changes one, change the number here deliberately.
 */

/**
 * Migrations that are written and audited but deliberately not applied yet.
 *
 * They are listed with the reason so that both states are visible: the catalog suite asserts they
 * are *absent* while here, and fails the moment one of them is applied, which is the prompt to
 * remove it from this list. Nothing is skipped silently.
 *
 * Empty since M-9 (`20261225090000_audit_log_truncate_guard`) was approved, applied to
 * `systems_workforce_test` and verified against it. The mechanism stays so the next prepared
 * migration has somewhere honest to wait.
 */
const PENDING_MIGRATIONS = new Map()

const EXPECTED = {
  migrations: 15,
  tables: 61,
  foreignKeys: 141,
  exclusionConstraints: [
    'ex_hr_employment_history_no_overlap',
    'ex_hr_contract_no_overlap',
    'ex_auth_user_role_assignment_global',
    'ex_auth_user_role_assignment_self',
    'ex_auth_user_role_assignment_branch',
    'ex_auth_user_role_assignment_department',
    'ex_auth_user_role_assignment_location',
    'ex_att_schedule_assignment_no_overlap',
    'ex_leave_application_no_overlap',
  ],
  triggers: [
    'trg_core_audit_log_immutable',
    'trg_core_audit_log_no_truncate',
    'trg_hr_employment_history_append_only',
    'trg_att_clock_event_immutable',
    'trg_att_clock_event_no_truncate',
    'trg_leave_accrual_immutable',
    'trg_leave_accrual_no_truncate',
    'trg_leave_status_history_immutable',
  ],
  partialUniqueIndexes: [
    'uq_auth_user_email_live',
    'uq_auth_user_username_live',
    'uq_hr_employee_user_id_live',
    'uq_hr_employee_work_email_live',
    'uq_core_organization_single_active',
    'uq_org_holiday_date_company',
    'uq_org_holiday_date_branch',
    'uq_core_approval_request_open',
  ],
  checkConstraints: [
    'chk_att_record_leave_link',
    'chk_att_record_punch_count',
    'chk_leave_balance_counters',
    'ck_auth_user_role_assignment_window',
  ],
  views: ['v_leave_balance_available'],
}

let client
let catalog

before(async () => {
  if (!integrationEnabled) return

  client = new pg.Client({ connectionString: connectionString() })
  await client.connect()
  await lockDatabase(client)

  const query = async (sql, params) => (await client.query(sql, params)).rows

  catalog = {
    migrations: await query(
      `SELECT count(*)::int AS applied
         FROM _prisma_migrations
        WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
    ),
    failedMigrations: await query(
      `SELECT migration_name FROM _prisma_migrations
        WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL`,
    ),
    appliedNames: new Set(
      (
        await query(
          `SELECT migration_name FROM _prisma_migrations
            WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
        )
      ).map((row) => row.migration_name),
    ),
    tables: await query(
      `SELECT c.relname
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'`,
    ),
    tablesWithoutPrimaryKey: await query(
      `SELECT c.relname
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'
          AND NOT EXISTS (
            SELECT 1 FROM pg_constraint p
             WHERE p.conrelid = c.oid AND p.contype = 'p'
          )`,
    ),
    extensions: await query(`SELECT extname FROM pg_extension`),
    exclusions: await query(
      `SELECT conname FROM pg_constraint WHERE contype = 'x'`,
    ),
    triggers: await query(
      `SELECT t.tgname
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal AND t.tgenabled <> 'D'`,
    ),
    foreignKeys: await query(`SELECT count(*)::int AS total FROM pg_constraint WHERE contype = 'f'`),
    indexes: await query(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'`,
    ),
    checks: await query(`SELECT conname FROM pg_constraint WHERE contype = 'c'`),
    views: await query(
      `SELECT table_name FROM information_schema.views WHERE table_schema = 'public'`,
    ),
  }
})

after(async () => {
  if (client) {
    await unlockDatabase(client).catch(() => {})
    await client.end()
  }
})

integrationTest('every prepared migration is applied and none failed', () => {
  assert.deepEqual(catalog.failedMigrations, [])

  const pending = [...PENDING_MIGRATIONS.keys()]
  assert.equal(
    catalog.migrations[0].applied,
    EXPECTED.migrations - pending.length,
    `applied migrations should be ${EXPECTED.migrations} minus ${pending.length} pending (${pending.join(', ')})`,
  )

  for (const [name, reason] of PENDING_MIGRATIONS) {
    assert.equal(
      catalog.appliedNames.has(name),
      false,
      `${name} is applied — remove it from PENDING_MIGRATIONS (${reason})`,
    )
  }
})

integrationTest('the M-9 guard is applied: migration recorded, trigger present', () => {
  assert.ok(
    catalog.appliedNames.has('20261225090000_audit_log_truncate_guard'),
    'the audit TRUNCATE guard must be recorded as applied — it was approved and verified on systems_workforce_test',
  )
  assert.ok(
    catalog.triggers.some((row) => row.tgname === 'trg_core_audit_log_no_truncate'),
    'the applied migration must have created its trigger',
  )
})

integrationTest('the schema has the expected tables and foreign keys', () => {
  assert.equal(catalog.tables.length, EXPECTED.tables)
  assert.deepEqual(catalog.tablesWithoutPrimaryKey, [])
  assert.equal(catalog.foreignKeys[0].total, EXPECTED.foreignKeys)
})

integrationTest('btree_gist is installed, because the exclusion constraints need it', () => {
  assert.ok(catalog.extensions.some((row) => row.extname === 'btree_gist'))
})

integrationTest('every exclusion constraint from the migrations exists', () => {
  const present = new Set(catalog.exclusions.map((row) => row.conname))
  for (const name of EXPECTED.exclusionConstraints) {
    assert.ok(present.has(name), `missing exclusion constraint ${name}`)
  }
})

integrationTest('every append-only and immutability trigger is installed and enabled', () => {
  const present = new Set(catalog.triggers.map((row) => row.tgname))
  for (const name of EXPECTED.triggers) {
    assert.ok(present.has(name), `missing or disabled trigger ${name}`)
  }
})

integrationTest('the partial unique indexes exist and still carry their predicate', () => {
  const definitions = new Map(catalog.indexes.map((row) => [row.indexname, row.indexdef]))
  for (const name of EXPECTED.partialUniqueIndexes) {
    const definition = definitions.get(name)
    assert.ok(definition, `missing index ${name}`)
    assert.match(definition, /UNIQUE INDEX/, `${name} is no longer unique`)
    assert.match(definition, /WHERE/, `${name} lost its partial predicate`)
  }
})

integrationTest('the CHECK constraints the application relies on exist', () => {
  const present = new Set(catalog.checks.map((row) => row.conname))
  for (const name of EXPECTED.checkConstraints) {
    assert.ok(present.has(name), `missing check constraint ${name}`)
  }
})

integrationTest('the reporting view exists', () => {
  const present = new Set(catalog.views.map((row) => row.table_name))
  for (const name of EXPECTED.views) {
    assert.ok(present.has(name), `missing view ${name}`)
  }
})
