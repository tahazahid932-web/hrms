import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

/**
 * Schema drift detection.
 *
 * Six objects in this database are created by raw SQL and cannot be expressed in `schema.prisma`, so
 * `prisma migrate diff` always reports them. The answer is not to ignore the diff — it is to compare
 * it against an explicit baseline of accepted differences and fail on anything else, including a
 * baseline entry that no longer occurs. An ignored diff hides the seventh object; a baseline with a
 * stale entry becomes documentation that no longer describes the database.
 *
 * The comparison uses structured keys derived from the diff statements, not SQL text, so reformatting
 * inside Prisma does not register as drift. A statement this module does not recognise falls back to
 * its normalised text, which means an unrecognised change is reported as unexpected rather than
 * dropped.
 */

export const BASELINE_PATH = 'prisma/expected-schema-drift.json'

const NOISE = [/^npm notice/, /^npm warn/, /^Loaded Prisma/, /^>/, /^\s*$/, /^--.*$/]

const normalise = (sql) => sql.replace(/\s+/g, ' ').trim()

/**
 * Split a `prisma migrate diff --script` result into single normalised statements.
 *
 * Prisma separates statements with `;` and precedes each with a one-line comment naming the kind of
 * change. The comment is dropped here: the statement carries the object it touches.
 */
export function splitStatements(script) {
  return script
    .split('\n')
    .filter((line) => !NOISE.some((pattern) => pattern.test(line)))
    .join('\n')
    .split(';')
    .map(normalise)
    .filter((statement) => statement !== '')
}

/**
 * A stable identifier for one diff statement.
 *
 * Recognised shapes carry the object name, so a new object of the same kind produces a different key
 * and therefore an unexpected difference. Everything else falls back to its normalised text: coarse,
 * but it cannot silently match an accepted entry, which is the property that matters.
 */
export function statementKey(sql) {
  const statement = normalise(sql)

  let match = statement.match(/^DROP INDEX "([^"]+)"$/)
  if (match) return `drop-index:${match[1]}`

  match = statement.match(/^CREATE (?:UNIQUE )?INDEX "([^"]+)"/)
  if (match) return `create-index:${match[1]}`

  match = statement.match(/^ALTER TABLE "([^"]+)" ALTER COLUMN "([^"]+)" DROP DEFAULT$/)
  if (match) return `drop-column-default:${match[1]}.${match[2]}`

  match = statement.match(/^ALTER TABLE "([^"]+)" ALTER COLUMN "([^"]+)" SET DEFAULT /)
  if (match) return `set-column-default:${match[1]}.${match[2]}`

  match = statement.match(/^ALTER INDEX "([^"]+)" RENAME TO "([^"]+)"$/)
  if (match) return `rename-index:${match[1]}->${match[2]}`

  match = statement.match(/^ALTER TABLE "([^"]+)" DROP CONSTRAINT "([^"]+)"$/)
  if (match) return `drop-constraint:${match[1]}.${match[2]}`

  match = statement.match(/^ALTER TABLE "[^"]+" DROP COLUMN "([^"]+)"$/)
  if (match) return `drop-column:${match[1]}`

  match = statement.match(/^ALTER TABLE "([^"]+)" ADD COLUMN "([^"]+)" /)
  if (match) return `add-column:${match[1]}.${match[2]}`

  match = statement.match(/^CREATE TABLE "([^"]+)"/)
  if (match) return `create-table:${match[1]}`

  match = statement.match(/^DROP TABLE "([^"]+)"/)
  if (match) return `drop-table:${match[1]}`

  return `statement:${statement}`
}

/** Compare the statements a database actually produces with the accepted baseline. */
export function compareDrift({ actual, baseline }) {
  const actualKeys = new Set(actual.map(statementKey))
  const baselineKeys = new Set(baseline.map((entry) => entry.key))

  const accepted = [...actualKeys].filter((key) => baselineKeys.has(key)).sort()
  const unexpected = actual.filter((sql) => !baselineKeys.has(statementKey(sql)))
  const stale = baseline.filter((entry) => !actualKeys.has(entry.key))

  return { accepted, unexpected, stale, actualKeys: [...actualKeys].sort() }
}

/** Read and validate the baseline file. A malformed entry is an error, never a silent pass. */
export async function loadBaseline(path = BASELINE_PATH) {
  const parsed = JSON.parse(await readFile(path, 'utf8'))
  const entries = parsed.entries

  if (!Array.isArray(entries)) throw new Error(`${path}: "entries" must be an array`)
  if (!Number.isInteger(parsed.acceptedDifferenceCount)) {
    throw new Error(`${path}: "acceptedDifferenceCount" must be an integer`)
  }

  for (const [index, entry] of entries.entries()) {
    if (typeof entry.key !== 'string' || entry.key.trim() === '') {
      throw new Error(`${path}: entry ${index} has no key`)
    }
    if (typeof entry.reason !== 'string' || entry.reason.trim() === '') {
      throw new Error(`${path}: entry "${entry.key}" has no reason`)
    }
    if (entry.reason.trim().length < 20) {
      throw new Error(`${path}: entry "${entry.key}" has a reason too short to explain anything`)
    }
    if (typeof entry.authoritativeSource !== 'string' || entry.authoritativeSource.trim() === '') {
      throw new Error(`${path}: entry "${entry.key}" names no authoritative source`)
    }
    if (typeof entry.consequenceIfLost !== 'string' || entry.consequenceIfLost.trim() === '') {
      throw new Error(`${path}: entry "${entry.key}" does not say what breaks if the object is lost`)
    }
  }

  const keys = entries.map((entry) => entry.key)
  const duplicate = keys.find((key, index) => keys.indexOf(key) !== index)
  if (duplicate !== undefined) throw new Error(`${path}: duplicate key "${duplicate}"`)

  return { entries, acceptedDifferenceCount: parsed.acceptedDifferenceCount }
}

/**
 * Ask Prisma what it would change to make the database match `schema.prisma`.
 *
 * The database is the *source* and the Prisma schema the *target*: the direction that reports "what
 * the Prisma schema does not describe" rather than "what the migrations would do".
 */
export async function collectDiffStatements({ cwd, databaseUrl }) {
  const { stdout, stderr } = await promisify(execFile)(
    'npx',
    ['prisma', 'migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--script'],
    {
      cwd,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      maxBuffer: 16 * 1024 * 1024,
    },
  )

  const statements = splitStatements(stdout)
  // `migrate diff` writes the script to stdout; warnings on stderr belong to the caller.
  if (stderr.trim() !== '') process.stderr.write(stderr)

  return statements
}
