import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import {
  BASELINE_PATH,
  collectDiffStatements,
  compareDrift,
  loadBaseline,
  statementKey,
} from './lib/schemaDrift.js'

/**
 * Fail when the database has drifted from what the repository expects.
 *
 * `prisma migrate diff` is run in the "database → Prisma schema" direction, so the result is the set
 * of changes Prisma would make to bring `schema.prisma` in line with the database. Six of those are
 * accepted and explained in `prisma/expected-schema-drift.json`; anything else is drift.
 *
 * Exit codes: 0 clean or exactly the accepted differences, 1 drift or a stale baseline, 2 the check
 * could not run (no DATABASE_URL). A check that cannot run is never reported as a pass.
 */

const serverRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const databaseUrl = (process.env.DATABASE_URL ?? '').trim()

if (databaseUrl === '') {
  console.error('check-schema-drift: DATABASE_URL is not set, so no comparison is possible.')
  console.error('This is not a pass. Point DATABASE_URL at a disposable database and run it again.')
  process.exit(2)
}

const baseline = await loadBaseline(resolve(serverRoot, BASELINE_PATH))

if (baseline.acceptedDifferenceCount !== baseline.entries.length) {
  console.error(
    `check-schema-drift: baseline declares ${baseline.acceptedDifferenceCount} accepted differences ` +
      `but lists ${baseline.entries.length}.`,
  )
  process.exit(1)
}

const actual = await collectDiffStatements({ cwd: serverRoot, databaseUrl })
const result = compareDrift({ actual, baseline: baseline.entries })

if (result.accepted.length > 0) {
  console.log(`Accepted differences (${result.accepted.length}):`)
  for (const key of result.accepted) {
    const entry = baseline.entries.find((candidate) => candidate.key === key)
    console.log(`  ok  ${key}`)
    console.log(`      ${entry.reason.split('. ')[0]}.`)
    console.log(`      source: ${entry.authoritativeSource}`)
  }
}

if (result.unexpected.length > 0) {
  console.error(`\nUnexpected schema drift (${result.unexpected.length}):`)
  for (const sql of result.unexpected) {
    console.error(`  key: ${statementKey(sql)}`)
    console.error(`  sql: ${sql};`)
  }
  console.error(
    '\nThe database contains something the repository does not describe. Either the change belongs in a\n' +
      'migration and in `schema.prisma`/the baseline, or it was made by hand and must be reverted.\n' +
      'Do not add it to the baseline to silence it: the baseline records decisions, not surprises.',
  )
}

if (result.stale.length > 0) {
  console.error(`\nStale baseline entries (${result.stale.length}) — accepted but no longer present:`)
  for (const entry of result.stale) {
    console.error(`  key: ${entry.key}`)
    console.error(`  was accepted because: ${entry.reason}`)
    console.error(`  source: ${entry.authoritativeSource}`)
    console.error(`  what that protected: ${entry.consequenceIfLost}`)
  }
  console.error(
    '\nEither the object was removed (then remove the baseline entry and say why) or Prisma now\n' +
      'describes it (then remove the entry as well). A stale entry documents a database that is gone.',
  )
}

if (result.unexpected.length === 0 && result.stale.length === 0) {
  console.log(
    `Schema drift check passed: ${result.accepted.length} accepted difference(s), 0 unexpected, 0 stale.`,
  )
  process.exit(0)
}

process.exit(1)
