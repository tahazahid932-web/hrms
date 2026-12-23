import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  BASELINE_PATH,
  compareDrift,
  loadBaseline,
  splitStatements,
  statementKey,
} from '../scripts/lib/schemaDrift.js'

/** The diff `prisma migrate diff` produced against the test database on 2026-12-23. */
const REAL_DIFF = `-- DropIndex
DROP INDEX "ix_core_audit_log_occurred_at_brin";
-- AlterTable
ALTER TABLE "core_audit_log" ALTER COLUMN "changed_fields" DROP DEFAULT;
-- RenameIndex
ALTER INDEX "leave_accrual_employee_id_leave_type_id_period_year_period_mo_k" RENAME TO "leave_accrual_employee_id_leave_type_id_period_year_period__key";
-- RenameIndex
ALTER INDEX "leave_application_status_history_leave_application_id_occurre_i" RENAME TO "leave_application_status_history_leave_application_id_occur_idx";
-- RenameIndex
ALTER INDEX "leave_attendance_projection_attendance_record_id_leave_applicat" RENAME TO "leave_attendance_projection_attendance_record_id_leave_appl_key";
-- RenameIndex
ALTER INDEX "leave_employee_policy_employee_id_leave_policy_id_effective_f_k" RENAME TO "leave_employee_policy_employee_id_leave_policy_id_effective_key";
`

const serverRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

test('a diff script is split into single statements, without comments or noise', () => {
  const statements = splitStatements(
    `npm notice run prisma\nLoaded Prisma config from prisma.config.mjs.\n\n${REAL_DIFF}`,
  )

  assert.equal(statements.length, 6)
  for (const statement of statements) {
    assert.ok(!statement.includes('--'), `comment survived: ${statement}`)
    assert.ok(!statement.startsWith('npm'), `noise survived: ${statement}`)
    assert.ok(!statement.endsWith(';'), `statement not normalised: ${statement}`)
  }
})

test('each accepted object produces the key the baseline records', () => {
  const keys = splitStatements(REAL_DIFF).map(statementKey).sort()

  assert.deepEqual(keys, [
    'drop-column-default:core_audit_log.changed_fields',
    'drop-index:ix_core_audit_log_occurred_at_brin',
    'rename-index:leave_accrual_employee_id_leave_type_id_period_year_period_mo_k->leave_accrual_employee_id_leave_type_id_period_year_period__key',
    'rename-index:leave_application_status_history_leave_application_id_occurre_i->leave_application_status_history_leave_application_id_occur_idx',
    'rename-index:leave_attendance_projection_attendance_record_id_leave_applicat->leave_attendance_projection_attendance_record_id_leave_appl_key',
    'rename-index:leave_employee_policy_employee_id_leave_policy_id_effective_f_k->leave_employee_policy_employee_id_leave_policy_id_effective_key',
  ])
})

test('the accepted baseline explains exactly the six known differences', async () => {
  const baseline = await loadBaseline(path.join(serverRoot, BASELINE_PATH))
  const actual = splitStatements(REAL_DIFF)
  const result = compareDrift({ actual, baseline: baseline.entries })

  assert.equal(baseline.entries.length, 6)
  assert.equal(baseline.acceptedDifferenceCount, 6)
  assert.equal(result.accepted.length, 6)
  assert.equal(result.unexpected.length, 0)
  assert.equal(result.stale.length, 0)
})

test('an additional difference is reported as unexpected, not accepted', async () => {
  const baseline = await loadBaseline(path.join(serverRoot, BASELINE_PATH))
  const actual = [...splitStatements(REAL_DIFF), 'CREATE INDEX "ix_surprise" ON "core_audit_log"("module")']

  const result = compareDrift({ actual, baseline: baseline.entries })

  assert.equal(result.accepted.length, 6)
  assert.equal(result.unexpected.length, 1)
  assert.equal(statementKey(result.unexpected[0]), 'create-index:ix_surprise')
  assert.equal(result.stale.length, 0)
})

test('a dropped index that is not in the baseline is unexpected', async () => {
  const baseline = await loadBaseline(path.join(serverRoot, BASELINE_PATH))
  const actual = [...splitStatements(REAL_DIFF), 'DROP INDEX "uq_hr_employee_work_email_live"']

  const result = compareDrift({ actual, baseline: baseline.entries })

  assert.equal(result.unexpected.length, 1)
  assert.equal(statementKey(result.unexpected[0]), 'drop-index:uq_hr_employee_work_email_live')
})

test('a statement shape the module does not recognise is never silently accepted', async () => {
  const baseline = await loadBaseline(path.join(serverRoot, BASELINE_PATH))
  const actual = [...splitStatements(REAL_DIFF), 'GRANT SELECT ON "core_audit_log" TO "somebody"']

  const result = compareDrift({ actual, baseline: baseline.entries })

  assert.equal(result.unexpected.length, 1)
  assert.ok(statementKey(result.unexpected[0]).startsWith('statement:'))
})

test('a renamed index with a different target is unexpected and leaves the original stale', async () => {
  const baseline = await loadBaseline(path.join(serverRoot, BASELINE_PATH))
  const actual = splitStatements(REAL_DIFF).map((statement) =>
    statement.replace('RENAME TO "leave_employee_policy_employee_id_leave_policy_id_effective_key"', 'RENAME TO "ix_something_else"'),
  )

  const result = compareDrift({ actual, baseline: baseline.entries })

  assert.equal(result.unexpected.length, 1)
  assert.equal(result.stale.length, 1)
  assert.equal(
    result.stale[0].key,
    'rename-index:leave_employee_policy_employee_id_leave_policy_id_effective_f_k->leave_employee_policy_employee_id_leave_policy_id_effective_key',
  )
})

test('an accepted difference that no longer occurs is reported as stale', async () => {
  const baseline = await loadBaseline(path.join(serverRoot, BASELINE_PATH))
  const actual = splitStatements(REAL_DIFF).filter(
    (statement) => !statement.includes('ix_core_audit_log_occurred_at_brin'),
  )

  const result = compareDrift({ actual, baseline: baseline.entries })

  assert.equal(result.unexpected.length, 0)
  assert.equal(result.stale.length, 1)
  assert.equal(result.stale[0].key, 'drop-index:ix_core_audit_log_occurred_at_brin')
})

test('statement order does not change the verdict', async () => {
  const baseline = await loadBaseline(path.join(serverRoot, BASELINE_PATH))
  const reversed = [...splitStatements(REAL_DIFF)].reverse()

  const result = compareDrift({ actual: reversed, baseline: [...baseline.entries].reverse() })

  assert.equal(result.accepted.length, 6)
  assert.equal(result.unexpected.length, 0)
  assert.equal(result.stale.length, 0)
})

test('every baseline entry names a reason and an authoritative source', async () => {
  const baseline = await loadBaseline(path.join(serverRoot, BASELINE_PATH))

  for (const entry of baseline.entries) {
    assert.ok(entry.reason.length > 20, `${entry.key} has a thin reason`)
    assert.match(entry.authoritativeSource, /^prisma\/migrations\/\d+_\w+\/migration\.sql:\d+/)
    assert.ok(!entry.key.startsWith('statement:'), `${entry.key} is not a recognised shape`)
  }
})

test('a malformed baseline is refused rather than read as an empty one', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'sw-drift-'))
  const file = path.join(directory, 'baseline.json')

  const valid = {
    key: 'drop-index:x',
    reason: 'because the database says so and the schema cannot',
    authoritativeSource: 'a:1',
    consequenceIfLost: 'a scan would fall back to a sequential read',
  }

  const cases = [
    { entries: [{ key: 'drop-index:x' }], acceptedDifferenceCount: 1, message: /no reason/ },
    {
      entries: [{ ...valid, reason: 'because' }],
      acceptedDifferenceCount: 1,
      message: /too short/,
    },
    {
      entries: [{ ...valid, authoritativeSource: '   ' }],
      acceptedDifferenceCount: 1,
      message: /no authoritative source/,
    },
    {
      entries: [{ ...valid, consequenceIfLost: '' }],
      acceptedDifferenceCount: 1,
      message: /does not say what breaks/,
    },
    { entries: [], acceptedDifferenceCount: 'six', message: /acceptedDifferenceCount/ },
    { entries: [valid, valid], acceptedDifferenceCount: 2, message: /duplicate key/ },
  ]

  try {
    for (const { entries, acceptedDifferenceCount, message } of cases) {
      await writeFile(file, JSON.stringify({ entries, acceptedDifferenceCount }))
      await assert.rejects(() => loadBaseline(file), message)
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
