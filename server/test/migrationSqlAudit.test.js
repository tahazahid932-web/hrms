import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { enumUsages, parseSchema, readMigrations } from './support/sqlAudit.js'

/**
 * Static audit of the migration SQL.
 *
 * These assertions answer the questions that do not need a server: references resolve, every table
 * is keyed, enums exist before they are used, nothing destructive runs. They are deliberately a
 * lint, not a proof — the behavioural guarantees are still unverified until PostgreSQL executes the
 * migrations (`docs/production/DATABASE_READINESS.md`).
 */

const migrationsDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'prisma',
  'migrations',
)
const migrations = readMigrations(migrationsDir)
const schema = parseSchema(migrations)
const allSql = migrations.map((migration) => migration.sql).join('\n')

test('every migration file is present, non-empty and terminated', () => {
  // Counts every migration *file*, including one that is prepared but not yet applied
  // (20261225090000_audit_log_truncate_guard). The static layer audits the SQL as written; the
  // catalog layer, which reads the server, is the one that knows what has been applied.
  assert.equal(migrations.length, 15)
  for (const migration of migrations) {
    assert.ok(migration.sql.trim().length > 0, `${migration.name} is empty`)
    assert.ok(migration.sql.trimEnd().endsWith(';'), `${migration.name} does not end with a statement`)
  }
})

test('the schema has the expected shape', () => {
  assert.equal(schema.tables.size, 61)
  assert.equal(schema.foreignKeys.length, 141)
  assert.equal(schema.indexes.length, 173)
  assert.equal(schema.triggers.length, 8)
  assert.equal(schema.views.length, 1)
  assert.equal(schema.exclusionConstraints, 9)
  assert.deepEqual(schema.extensions.map((extension) => extension.name), ['btree_gist'])
})

test('every table has a primary key', () => {
  for (const [table, definition] of schema.tables) {
    assert.ok(definition.hasPrimaryKey, `${table} has no PRIMARY KEY`)
  }
})

test('the parser sees every foreign key the SQL declares', () => {
  // A regex that silently skips statements makes the checks below worthless: the first version of
  // this audit missed eleven foreign keys because later migrations wrap `FOREIGN KEY` onto its own
  // line. Count the declarations independently and require the two to agree.
  const declared = (allSql.match(/FOREIGN KEY/gi) ?? []).length
  assert.equal(schema.foreignKeys.length, declared)
})

test('every foreign key names a table and column that exist', () => {
  for (const fk of schema.foreignKeys) {
    const target = schema.tables.get(fk.referencedTable)
    assert.ok(target, `${fk.table} references missing table ${fk.referencedTable} (${fk.file})`)

    for (const column of fk.referencedColumns) {
      assert.ok(
        target.columns.has(column),
        `${fk.table}(${fk.columns.join(',')}) references missing column ${fk.referencedTable}(${column})`,
      )
    }

    const source = schema.tables.get(fk.table)
    for (const column of fk.columns) {
      assert.ok(source.columns.has(column), `${fk.table}(${column}) does not exist`)
    }
  }
})

test('every enum is created no later than the migration that uses it', () => {
  for (const usage of enumUsages(migrations)) {
    const createdIn = schema.enums.get(usage.type)
    if (createdIn === undefined) continue

    assert.ok(
      createdIn <= usage.file,
      `${usage.file} uses enum ${usage.type} before ${createdIn} creates it`,
    )
  }
})

test('every trigger names an existing table and function', () => {
  for (const trigger of schema.triggers) {
    assert.ok(schema.tables.has(trigger.table), `${trigger.name} targets unknown table ${trigger.table}`)
    assert.ok(schema.functions.has(trigger.fn), `${trigger.name} calls unknown function ${trigger.fn}`)
  }
})

test('the extension the exclusion constraints depend on is created before the first one', () => {
  assert.ok(schema.firstExclusionMigration, 'expected at least one exclusion constraint')

  const extensionAt = allSql.search(/CREATE EXTENSION (?:IF NOT EXISTS )?"?btree_gist/i)
  const firstExclusionAt = allSql.search(/EXCLUDE USING gist/i)

  assert.notEqual(extensionAt, -1, 'no migration creates btree_gist')
  assert.ok(
    extensionAt < firstExclusionAt,
    'btree_gist must be created before an EXCLUDE constraint uses it',
  )
})

test('no migration runs statements that cannot work inside Prisma\'s transaction', () => {
  assert.equal(
    /CREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY/i.test(allSql),
    false,
    'CREATE INDEX CONCURRENTLY cannot run inside the transaction Prisma wraps a migration in',
  )
})

test('no migration is destructive', () => {
  for (const [pattern, description] of [
    [/\bDROP\s+TABLE\b/i, 'DROP TABLE'],
    [/\bDROP\s+COLUMN\b/i, 'DROP COLUMN'],
    [/\bDELETE\s+FROM\b/i, 'DELETE FROM'],
    [/^\s*TRUNCATE\s/im, 'TRUNCATE'],
  ]) {
    assert.equal(pattern.test(allSql), false, `migration history contains ${description}`)
  }
})
