import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { IMPLEMENTED_PERMISSION_CODES } from '../src/provisioning/permissionCatalogue.js'
import { SYSTEM_ROLES } from '../src/provisioning/roleCatalogue.js'

/**
 * Documentation drift guard for the leave module (LM-9).
 *
 * The leave document is the approved specification *and* the current description of what was built,
 * so it has to agree with the code: the permission codes actually provisioned, the routes actually
 * mounted, the settled decisions, and the test files it cites.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
const repositoryRoot = path.resolve(here, '../..')

const read = (relative) => readFile(path.join(repositoryRoot, relative), 'utf8')

const DOC = 'docs/backend/LEAVE_MANAGEMENT.md'

const LEAVE_CODES = IMPLEMENTED_PERMISSION_CODES.filter((code) => code.startsWith('leave'))

test('the document names every implemented leave permission, including the renames', async () => {
  const doc = await read(DOC)

  assert.deepEqual(LEAVE_CODES.sort(), [
    'leave.approve',
    'leave.read',
    'leave.update',
    'leave_accrual.execute',
    'leave_balance.read',
    'leave_balance.update',
    'leave_type.update',
  ])

  for (const code of LEAVE_CODES) {
    assert.ok(doc.includes(`\`${code}\``), `${DOC} does not mention ${code}`)
  }

  // §9 proposed dotted names; §12 records the codes that were actually provisioned.
  for (const proposed of ['leave.cancel', 'leave.balance.adjust', 'leave.accrual.run', 'leave.type.manage']) {
    assert.ok(doc.includes(`\`${proposed}\``), `${DOC} must keep the superseded proposal visible: ${proposed}`)
  }
})

test('every mounted leave route appears in the document', async () => {
  const doc = await read(DOC)
  const routes = await read('server/src/routes/leave.routes.js')

  const paths = [...routes.matchAll(/router\.(?:get|post|patch|put|delete)\(\s*'([^']+)'/g)].map((match) => match[1])

  assert.ok(paths.length >= 30, `expected the full route table, found ${paths.length}`)

  for (const routePath of paths) {
    assert.ok(doc.includes(routePath), `${DOC} does not document ${routePath}`)
  }
})

test('the data dictionary lists every value of the leave enums', async () => {
  const schema = await read('server/prisma/schema.prisma')
  const dictionary = await read('docs/database/DATABASE_DATA_DICTIONARY.md')

  // `LegalVerificationStatus` gained `UNDER_REVIEW` in LM-R5 and the dictionary did not know it, which
  // is how a reader learns a status the code can no longer produce. An enum is the cheapest thing in
  // the schema to keep in step, so it is checked rather than trusted.
  const names = [
    'AccrualFrequency',
    'EstablishmentType',
    'LeaveApplicationStatus',
    'LeaveEntitlementUnit',
    'LeaveLedgerEntryType',
    'LegalVerificationStatus',
  ]

  for (const name of names) {
    const block = schema.match(new RegExp(`enum ${name} \\{([^}]*)\\}`))
    assert.ok(block, `${name} must be declared in the schema`)

    const values = block[1]
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('/'))

    const row = dictionary.split('\n').find((line) => line.startsWith(`| \`${name}\` |`))

    assert.ok(row, `the data dictionary does not list ${name}`)

    for (const value of values) {
      assert.ok(row.includes(value), `the dictionary entry for ${name} omits ${value}`)
    }
  }
})

test('the settled decisions are recorded with the behaviour they produced', async () => {
  const doc = await read(DOC)

  assert.ok(doc.includes('LD-02'), 'LD-02 must remain traceable')
  assert.ok(doc.includes('credits the previous month'), 'LD-02 semantics must be stated plainly')
  assert.ok(doc.includes('LD-09'), 'LD-09 must remain traceable')
  assert.ok(doc.includes('allowNegativeDays'), 'the removed policy column must stay recorded')
})

test('the document cites the test files that protect the module, and they exist', async () => {
  const doc = await read(DOC)
  const testDir = path.join(repositoryRoot, 'server/test')
  const files = await readdir(testDir)

  const cited = [...doc.matchAll(/`(leave[A-Za-z]*|approvalEngine)\.test\.js`/g)].map((match) => `${match[1]}.test.js`)
  const unique = [...new Set(cited)]

  assert.ok(unique.length >= 8, `expected the leave test files to be cited, found ${unique.length}`)

  for (const file of unique) {
    assert.ok(files.includes(file), `${DOC} cites ${file}, which does not exist`)
  }
})

test('the document does not promise a sixth role or a leave role outside the five system roles', async () => {
  const doc = await read(DOC)
  const codes = SYSTEM_ROLES.map((role) => role.code)

  assert.equal(codes.length, 5, 'exactly five system roles')

  for (const code of codes) {
    assert.ok(doc.includes(`\`${code}\``), `${DOC} must mention ${code}`)
  }

  assert.ok(!doc.includes('`EMPLOYEE` role for leave'), 'no self-service role may be introduced')
})
