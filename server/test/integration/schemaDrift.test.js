import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before } from 'node:test'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { collectDiffStatements, compareDrift, loadBaseline } from '../../scripts/lib/schemaDrift.js'
import { lockDatabase, unlockDatabase } from './harness.js'
import { connectionString, integrationEnabled, integrationTest } from './support.js'

/**
 * Schema drift against the real database.
 *
 * The unit tests prove the comparison is correct; this proves the database actually produces exactly
 * the accepted differences and nothing else. It also asserts that the objects the baseline protects
 * are still present with the properties that make them worth protecting — a baseline that accepted a
 * difference whose object had quietly disappeared would be the failure mode this file exists to stop.
 *
 * `prisma/expected-schema-drift.json` names the authoritative source of each accepted difference.
 */

const serverRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

let client
let drift
let catalog

before(async () => {
  if (!integrationEnabled) return

  client = new pg.Client({ connectionString: connectionString() })
  await client.connect()
  await lockDatabase(client)

  const baseline = await loadBaseline(path.join(serverRoot, 'prisma', 'expected-schema-drift.json'))
  const actual = await collectDiffStatements({
    cwd: serverRoot,
    databaseUrl: connectionString(),
  })

  drift = { baseline, actual, result: compareDrift({ actual, baseline: baseline.entries }) }

  const brin = await client.query(
    `SELECT indexdef FROM pg_indexes
      WHERE schemaname = 'public' AND indexname = 'ix_core_audit_log_occurred_at_brin'`,
  )
  const changedFields = await client.query(
    `SELECT column_default, is_nullable
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'core_audit_log'
        AND column_name = 'changed_fields'`,
  )
  const renamed = await client.query(
    `SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public' AND indexname = ANY($1::text[])`,
    [
      [
        'leave_accrual_employee_id_leave_type_id_period_year_period_mo_k',
        'leave_application_status_history_leave_application_id_occurre_i',
        'leave_attendance_projection_attendance_record_id_leave_applicat',
        'leave_employee_policy_employee_id_leave_policy_id_effective_f_k',
      ],
    ],
  )

  catalog = { brin: brin.rows, changedFields: changedFields.rows, renamed: renamed.rows }
})

after(async () => {
  if (!integrationEnabled) return
  await unlockDatabase(client)
  await client.end()
})

integrationTest('the database differs from schema.prisma only by the accepted six', () => {
  assert.equal(drift.actual.length, 6, 'the number of differences changed; review the diff')
  assert.equal(drift.result.accepted.length, 6)
  assert.deepEqual(
    drift.result.unexpected.map((statement) => statement),
    [],
    'unexpected drift: the database contains something the repository does not describe',
  )
  assert.deepEqual(
    drift.result.stale.map((entry) => entry.key),
    [],
    'stale baseline: an accepted difference no longer occurs',
  )
})

integrationTest('every accepted difference still names an object that exists', () => {
  const keys = drift.result.accepted

  assert.ok(keys.includes('drop-index:ix_core_audit_log_occurred_at_brin'))
  assert.equal(catalog.brin.length, 1)
  assert.match(catalog.brin[0].indexdef, /USING brin \(occurred_at\)/)

  assert.ok(keys.includes('drop-column-default:core_audit_log.changed_fields'))
  assert.equal(catalog.changedFields.length, 1)
  assert.match(catalog.changedFields[0].column_default, /'\{\}'/)
  assert.equal(catalog.changedFields[0].is_nullable, 'NO')

  const renameSources = keys
    .filter((key) => key.startsWith('rename-index:'))
    .map((key) => key.slice('rename-index:'.length).split('->')[0])
  assert.equal(renameSources.length, 4)
  assert.deepEqual(
    catalog.renamed.map((row) => row.indexname).sort(),
    [...renameSources].sort(),
    'a truncated index name that the baseline accepts as a rename source is missing',
  )
})
