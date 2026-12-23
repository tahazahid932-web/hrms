import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'

/**
 * Migration readiness.
 *
 * The migrations are written but never applied here — no PostgreSQL server is available — so the
 * only way to keep them trustworthy between now and the first deployment is to check the properties
 * that *can* be checked from the files: naming, ordering, and agreement with the Prisma schema.
 *
 * Two failure modes this catches, and nothing else would:
 *
 * - **A model added to `schema.prisma` without a migration.** The application would run against a
 *   database that has no such column, and every test would still pass because the tests use the fake
 *   database.
 * - **A migration that references a table created later.** Prisma applies migrations in filename
 *   order, so a forward reference fails on the first `prisma migrate deploy` — on a production
 *   machine, not here.
 *
 * It does not, and cannot, prove that PostgreSQL accepts the SQL. That remains an integration test
 * waiting for a database.
 */

const MIGRATIONS_DIR = new URL('../prisma/migrations/', import.meta.url)
const SCHEMA_PATH = new URL('../prisma/schema.prisma', import.meta.url)

const DIRECTORY_PATTERN = /^(\d{14})_([a-z0-9_]+)$/

const schemaText = readFileSync(SCHEMA_PATH, 'utf8')

const directories = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()

function migrationSql(name) {
  return readFileSync(new URL(`${name}/migration.sql`, MIGRATIONS_DIR), 'utf8')
}

const migrations = directories.map((name) => ({ name, sql: migrationSql(name) }))

/** Every model's mapped table name, plus its scalar columns (relations excluded). */
function schemaModels() {
  const blocks = [...schemaText.matchAll(/^model (\w+) \{(.*?)^\}/gms)].map((match) => ({
    model: match[1],
    body: match[2],
  }))

  // A field whose type is another model is a relation, not a column: `payrollProfile
  // EmployeePayrollProfile?` owns no column of its own. Knowing the model names is the only way to
  // tell those apart from enum-typed scalars such as `status LeaveStatus`.
  const modelNames = new Set(blocks.map((block) => block.model))

  return blocks.map((block) => {
    const tableMatch = /@@map\("([^"]+)"\)/.exec(block.body)
    return {
      model: block.model,
      table: tableMatch === null ? null : tableMatch[1],
      columns: scalarColumns(block.body, modelNames),
    }
  })
}

/**
 * The columns a model owns.
 *
 * A relation field is a foreign key that appears elsewhere as `<name>Id`, so it is skipped: the
 * foreign-key column is declared on the scalar field, and the check below would otherwise look for
 * a column that does not exist.
 */
function scalarColumns(body, modelNames) {
  const columns = []
  const relationFields = new Set()
  const lines = body.split('\n')

  for (const line of lines) {
    const relation = /^\s*(\w+)\s+(\w+)/.exec(line)
    if (relation !== null && (modelNames.has(relation[2]) || line.includes('@relation('))) {
      relationFields.add(relation[1])
    }
  }

  for (const line of lines) {
    const field = /^\s*(\w+)\s+(String|Int|BigInt|Float|Decimal|Boolean|DateTime|Json|Bytes)(\[\])?(\?)?/.exec(line)
    if (field === null) continue

    const [, name, , list, optional] = field
    if (list !== undefined) continue
    if (relationFields.has(name)) continue

    const mapped = /@map\("([^"]+)"\)/.exec(line)
    columns.push({
      field: name,
      column: mapped === null ? snakeCase(name) : mapped[1],
      optional: optional === '?',
    })
  }

  // Enum-typed fields are scalars too: `status LeaveStatus` declares a column.
  for (const line of lines) {
    const field = /^\s*(\w+)\s+([A-Z]\w*)(\?)?(\s|$)/.exec(line)
    if (field === null) continue

    const [, name, type, optional] = field
    if (modelNames.has(type)) continue
    if (['String', 'Int', 'BigInt', 'Float', 'Decimal', 'Boolean', 'DateTime', 'Json', 'Bytes'].includes(type)) continue
    if (relationFields.has(name)) continue

    const mapped = /@map\("([^"]+)"\)/.exec(line)
    const column = mapped === null ? snakeCase(name) : mapped[1]
    if (columns.some((entry) => entry.column === column)) continue

    columns.push({ field: name, column, optional: optional === '?' })
  }

  return columns
}

function snakeCase(value) {
  return value.replace(/(?<!^)(?=[A-Z])/g, '_').toLowerCase()
}

/**
 * Columns created per table, from `CREATE TABLE` bodies and later `ALTER TABLE … ADD COLUMN`.
 *
 * The second source matters: `att_attendance_record.leave_application_id` was added by a later
 * migration, and a check that only read `CREATE TABLE` would call it missing.
 */
function tableColumns(sql) {
  const columns = new Map()

  for (const match of sql.matchAll(/CREATE TABLE "([^"]+)" \((.*?)\n\);/gs)) {
    const [, table, body] = match
    const names = new Set()
    for (const line of body.split('\n')) {
      const column = /^\s{4}"([^"]+)"\s/.exec(line)
      if (column !== null) names.add(column[1])
    }
    columns.set(table, names)
  }

  // Whitespace is normalised first: `leave_remediation` writes one `ALTER TABLE` with several
  // `ADD COLUMN` lines, and a line-oriented regex would miss every one of them. Splitting on the
  // `ALTER TABLE` boundary keeps each added column attributed to its own table.
  const flat = sql.replace(/\s+/g, ' ')

  for (const statement of flat.split(/(?=ALTER TABLE ")/)) {
    const table = /^ALTER TABLE "([^"]+)"/.exec(statement)
    if (table === null) continue

    if (!columns.has(table[1])) columns.set(table[1], new Set())
    for (const column of statement.matchAll(/ADD COLUMN "([^"]+)"/g)) {
      columns.get(table[1]).add(column[1])
    }
  }

  return columns
}

const allSql = migrations.map((migration) => migration.sql).join('\n')
const allColumns = tableColumns(allSql)

test('every migration directory is timestamped, named, and holds exactly one migration', () => {
  assert.ok(directories.length > 0, 'the migrations directory must not be empty')

  for (const name of directories) {
    assert.match(name, DIRECTORY_PATTERN, `${name} must be <14 digits>_<lower_snake_case>`)

    const files = readdirSync(new URL(`${name}/`, MIGRATIONS_DIR))
    assert.deepEqual(files, ['migration.sql'], `${name} must hold exactly one migration.sql`)

    const { size } = statSync(new URL(`${name}/migration.sql`, MIGRATIONS_DIR))
    assert.ok(size > 0, `${name}/migration.sql must not be empty`)
  }
})

test('migration timestamps are unique and strictly increasing', () => {
  const timestamps = directories.map((name) => DIRECTORY_PATTERN.exec(name)[1])

  assert.equal(new Set(timestamps).size, timestamps.length, 'two migrations share a timestamp')
  assert.deepEqual([...timestamps].sort(), timestamps, 'directory order must be timestamp order')
})

test('the ESS migrations sort after the leave migrations they were written to accompany', () => {
  const names = directories.map((name) => name)
  const index = (needle) => {
    const found = names.findIndex((name) => name.endsWith(needle))
    assert.notEqual(found, -1, `${needle} is missing`)
    return found
  }

  // ESS-06 and ESS-09 both name `leave_application`, `hr_employee` and `auth_user`, so they cannot
  // precede the migrations that create those tables — and they must not precede the leave changes
  // they were reviewed against.
  assert.ok(index('ess_profile_change_requests') > index('leave_application_queue_index'))
  assert.ok(index('leave_cancellation_requests') > index('ess_profile_change_requests'))
})

test('every Prisma model has a table, and every table has a model', () => {
  const models = schemaModels()
  const mapped = models.filter((model) => model.table !== null)

  assert.equal(mapped.length, models.length, 'every model must declare @@map')

  const created = new Set()
  for (const match of allSql.matchAll(/CREATE TABLE "([^"]+)"/g)) created.add(match[1])

  const missing = mapped.filter((model) => !created.has(model.table)).map((model) => model.table)
  const orphaned = [...created].filter((table) => !mapped.some((model) => model.table === table))

  assert.deepEqual(missing, [], 'these models have no migration')
  assert.deepEqual(orphaned, [], 'these tables have no model')
})

test('every Prisma enum has a type, and every type has an enum', () => {
  const enums = [...schemaText.matchAll(/^enum (\w+) \{/gm)].map((match) => match[1])
  const created = new Set()
  for (const match of allSql.matchAll(/CREATE TYPE "([^"]+)"/g)) created.add(match[1])

  assert.deepEqual(enums.filter((name) => !created.has(name)), [], 'enum without a CREATE TYPE')
  assert.deepEqual(
    [...created].filter((name) => !enums.includes(name)),
    [],
    'type without a model enum',
  )
})

test('every scalar column a model declares is created by the migrations', () => {
  for (const model of schemaModels()) {
    const columns = allColumns.get(model.table)
    assert.ok(columns !== undefined, `no table for ${model.model}`)

    for (const entry of model.columns) {
      assert.ok(
        columns.has(entry.column),
        `${model.model}.${entry.field} expects column ${entry.column} on ${model.table}`,
      )
    }
  }
})

test('the ESS-06 and ESS-09 columns agree with the models, including nullability', () => {
  const ddl = {
    ess_profile_change_request: readFileSync(
      new URL('20261224090300_ess_profile_change_requests/migration.sql', MIGRATIONS_DIR),
      'utf8',
    ),
    ess_leave_cancellation_request: readFileSync(
      new URL('20261224090400_leave_cancellation_requests/migration.sql', MIGRATIONS_DIR),
      'utf8',
    ),
  }

  const models = schemaModels().filter((model) =>
    ['ess_profile_change_request', 'ess_leave_cancellation_request'].includes(model.table),
  )
  assert.equal(models.length, 2)

  for (const model of models) {
    const body = /CREATE TABLE "([^"]+)" \((.*?)\n\);/s.exec(ddl[model.table])[2]
    const nullable = new Map()

    for (const line of body.split('\n')) {
      const column = /^\s{4}"([^"]+)"\s+\S+(.*)$/.exec(line)
      if (column === null) continue
      nullable.set(column[1], column[2].includes('NOT NULL') === false && !column[2].includes('PRIMARY KEY'))
    }

    for (const entry of model.columns) {
      assert.ok(nullable.has(entry.column), `${model.table}.${entry.column} is missing from the DDL`)
      // `id` is `NOT NULL` through the primary key, which the regex above already allows for.
      if (entry.field === 'id') continue
      assert.equal(
        nullable.get(entry.column),
        entry.optional,
        `${model.table}.${entry.column} nullable=${nullable.get(entry.column)} but the model says optional=${entry.optional}`,
      )
    }
  }
})

test('the ESS invariants the services rely on are also written into the migrations', () => {
  const profile = readFileSync(
    new URL('20261224090300_ess_profile_change_requests/migration.sql', MIGRATIONS_DIR),
    'utf8',
  )
  const cancellation = readFileSync(
    new URL('20261224090400_leave_cancellation_requests/migration.sql', MIGRATIONS_DIR),
    'utf8',
  )

  // One outstanding request per field, and per leave: the partial unique indexes are what let a
  // service treat "the pending row" as a single row.
  assert.match(profile, /CREATE UNIQUE INDEX "ess_profile_change_request_one_pending_per_field_idx"[\s\S]*?WHERE "status" = 'PENDING'/)
  assert.match(cancellation, /CREATE UNIQUE INDEX "ess_leave_cancellation_request_one_pending_per_application_idx"[\s\S]*?WHERE "status" = 'PENDING'/)

  // A decided row proves its decision; a pending row proves it has none.
  assert.match(profile, /"ess_profile_change_request_decision_complete" CHECK/)
  assert.match(cancellation, /"ess_leave_cancellation_request_decision_complete" CHECK/)
  assert.match(profile, /"status" = 'APPROVED'[\s\S]*?"applied_at" IS NOT NULL/)
  assert.match(cancellation, /"status" = 'WITHDRAWN'[\s\S]*?"withdrawn_at" IS NOT NULL/)

  // The author of a cancellation request is part of the record, so the row cannot lose it.
  assert.match(
    cancellation,
    /"ess_leave_cancellation_request_requested_by_user_id_fkey"[\s\S]*?ON DELETE RESTRICT/,
  )
})

test('no migration creates the same index, table or type twice', () => {
  const names = (pattern) => [...allSql.matchAll(pattern)].map((match) => match[1])

  const duplicated = (values) => [...new Set(values.filter((value, index) => values.indexOf(value) !== index))]

  assert.deepEqual(duplicated(names(/CREATE TABLE "([^"]+)"/g)), [], 'duplicate CREATE TABLE')
  assert.deepEqual(duplicated(names(/CREATE TYPE "([^"]+)"/g)), [], 'duplicate CREATE TYPE')
  assert.deepEqual(duplicated(names(/CREATE (?:UNIQUE )?INDEX "([^"]+)"/g)), [], 'duplicate CREATE INDEX')
})

test('a constraint is redefined only after it is dropped', () => {
  // Two constraints are deliberately redefined (`chk_att_record_punch_count`, and
  // `chk_leave_balance_counters`); a third redefinition without a DROP would fail on apply.
  const perFile = new Map()

  for (const migration of migrations) {
    const defined = [...migration.sql.matchAll(/CONSTRAINT "([^"]+)" CHECK/g)].map((match) => match[1])
    const dropped = [...migration.sql.matchAll(/DROP CONSTRAINT (?:IF EXISTS )?"([^"]+)"/g)].map((match) => match[1])

    for (const name of defined) {
      const entry = perFile.get(name) ?? { defined: 0, dropped: 0 }
      entry.defined += 1
      perFile.set(name, entry)
    }
    for (const name of dropped) {
      const entry = perFile.get(name) ?? { defined: 0, dropped: 0 }
      entry.dropped += 1
      perFile.set(name, entry)
    }
  }

  for (const [name, entry] of perFile) {
    assert.ok(
      entry.defined - entry.dropped <= 1,
      `${name} is defined ${entry.defined} times and dropped ${entry.dropped}: add a DROP`,
    )
  }
})

test('no migration references a table created later', () => {
  const createdIn = new Map()

  migrations.forEach((migration, index) => {
    for (const match of migration.sql.matchAll(/CREATE TABLE "([^"]+)"/g)) {
      if (!createdIn.has(match[1])) createdIn.set(match[1], index)
    }
  })

  migrations.forEach((migration, index) => {
    for (const match of migration.sql.matchAll(/REFERENCES "([^"]+)"/g)) {
      const target = match[1]
      assert.ok(createdIn.has(target), `${migration.name} references unknown table ${target}`)
      assert.ok(
        createdIn.get(target) <= index,
        `${migration.name} references ${target}, created in a later migration`,
      )
    }
  })
})
