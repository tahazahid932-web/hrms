import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

/**
 * A deliberately small reader for the generated migration SQL.
 *
 * It exists to answer questions a PostgreSQL server would answer, without one: does every foreign
 * key name a table and a column that exist, is every table keyed, is every enum created before it is
 * used, does every trigger name a function. It is not a SQL parser and must not grow into one — a
 * regex that starts modelling expressions is a parser that will be wrong quietly.
 */

export function stripComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => (line.trimStart().startsWith('--') ? '' : line.replace(/--.*$/, '')))
    .join('\n')
}

export function readMigrations(rootDir) {
  return readdirSync(rootDir)
    .filter((entry) => statSync(path.join(rootDir, entry)).isDirectory())
    .sort()
    .map((name) => ({
      name,
      sql: stripComments(readFileSync(path.join(rootDir, name, 'migration.sql'), 'utf8')),
    }))
}

const quoteList = (text) => [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1])

/**
 * Split on statement boundaries, keeping dollar-quoted function bodies intact.
 *
 * Statement boundaries matter: an `ALTER TABLE` binds only to the constraints in its own
 * statement, and a regex that is allowed to run across `;` will quietly attach a foreign key to
 * the wrong table.
 */
export function splitStatements(sql) {
  return sql
    .replace(/\$\$[\s\S]*?\$\$/g, '$$$$')
    .split(';')
    .map((statement) => statement.trim())
    .filter((statement) => statement !== '')
}

export function parseSchema(migrations) {
  const tables = new Map()
  const enums = new Map()
  const functions = new Set()
  const extensions = []
  const indexes = []
  const foreignKeys = []
  const triggers = []
  const views = []
  let exclusionConstraints = 0
  let firstExclusionMigration = null

  for (const { name: file, sql } of migrations) {
    for (const match of sql.matchAll(/CREATE EXTENSION (?:IF NOT EXISTS )?"?([a-z_0-9]+)"?/gi)) {
      extensions.push({ name: match[1], file })
    }

    for (const match of sql.matchAll(/CREATE (?:OR REPLACE )?VIEW "?([a-z_0-9]+)"?/gi)) {
      views.push({ name: match[1], file })
    }

    for (const match of sql.matchAll(/CREATE TYPE "([^"]+)" AS ENUM/g)) {
      enums.set(match[1], file)
    }

    for (const match of sql.matchAll(/CREATE (?:OR REPLACE )?FUNCTION "?([a-z_0-9]+)"?\s*\(/gi)) {
      functions.add(match[1])
    }

    for (const match of sql.matchAll(/CREATE TABLE "([^"]+)" \(([\s\S]*?)\n\);/g)) {
      const [, table, body] = match
      const columns = new Set()
      for (const line of body.split('\n')) {
        const column = line.trim().match(/^"([^"]+)"\s+/)
        if (column) columns.add(column[1])
      }

      tables.set(table, { columns, hasPrimaryKey: /PRIMARY KEY/.test(body), file })

      for (const fk of body.matchAll(
        /FOREIGN KEY \(([^)]+)\) REFERENCES "([^"]+)"\(([^)]+)\)/g,
      )) {
        foreignKeys.push({
          table,
          columns: quoteList(fk[1]),
          referencedTable: fk[2],
          referencedColumns: quoteList(fk[3]),
          file,
        })
      }
    }

    for (const statement of splitStatements(sql)) {
      const alterTable = statement.match(/^ALTER TABLE "([^"]+)"([\s\S]*)$/i)
      if (alterTable === null) continue

      const table = tables.get(alterTable[1])
      if (table !== undefined) {
        for (const added of alterTable[2].matchAll(/ADD COLUMN "([^"]+)"/gi)) {
          table.columns.add(added[1])
        }
      }

      for (const fk of alterTable[2].matchAll(
        /ADD CONSTRAINT "[^"]+"\s+FOREIGN KEY\s*\(([^)]+)\)\s+REFERENCES\s+"([^"]+)"\s*\(([^)]+)\)/gi,
      )) {
        foreignKeys.push({
          table: alterTable[1],
          columns: quoteList(fk[1]),
          referencedTable: fk[2],
          referencedColumns: quoteList(fk[3]),
          file,
        })
      }
    }

    for (const match of sql.matchAll(
      /CREATE (?:UNIQUE )?INDEX "([^"]+)" ON "([^"]+)"\s*\(([^;\n]*?)\)(?: WHERE [^\n]*)?;/g,
    )) {
      indexes.push({ name: match[1], table: match[2], columns: quoteList(match[3]), file })
    }

    const exclusions = [...sql.matchAll(/EXCLUDE USING/g)]
    exclusionConstraints += exclusions.length
    if (exclusions.length > 0 && firstExclusionMigration === null) firstExclusionMigration = file

    for (const statement of splitStatements(sql)) {
      const trigger = statement.match(
        /^CREATE TRIGGER "?([a-z_0-9]+)"?[\s\S]*?\bON "?([a-z_0-9]+)"?[\s\S]*?EXECUTE FUNCTION "?([a-z_0-9]+)"?\(\)/i,
      )
      if (trigger !== null) {
        triggers.push({ name: trigger[1], table: trigger[2], fn: trigger[3], file })
      }
    }
  }

  return {
    tables,
    enums,
    functions,
    extensions,
    indexes,
    foreignKeys,
    triggers,
    views,
    exclusionConstraints,
    firstExclusionMigration,
  }
}

/** Enum names used as a column type, per migration, in file order. */
export function enumUsages(migrations) {
  const usages = []
  for (const { name: file, sql } of migrations) {
    for (const match of sql.matchAll(/^\s{2}"([^"]+)"\s+"([^"]+)"/gm)) {
      usages.push({ file, column: match[1], type: match[2] })
    }
  }
  return usages
}
