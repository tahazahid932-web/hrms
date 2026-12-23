import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_GATE, evaluateRun, parseTap } from '../scripts/lib/dbSuiteGate.js'

/**
 * The CI gate that decides whether "the database suite ran" — tested against recorded TAP output so
 * the decision can be exercised without breaking a database on purpose.
 */

const healthyRun = `ok 1 - a unit test
ok 2 - another unit test
ok 3 - readiness reports 503 when DATABASE_URL is missing # SKIP a DATABASE_URL is present in this environment
ok 4 - the M-9 guard is applied # SKIP a DATABASE_URL is present in this environment
1..${DEFAULT_GATE.minPassing}
# tests ${DEFAULT_GATE.minPassing + 2}
# suites 0
# pass ${DEFAULT_GATE.minPassing}
# fail 0
# cancelled 0
# skipped 2
# todo 0
`

test('the summary counts and every skip reason are read from TAP', () => {
  const { summary, skips } = parseTap(healthyRun)

  assert.equal(summary.tests, DEFAULT_GATE.minPassing + 2)
  assert.equal(summary.pass, DEFAULT_GATE.minPassing)
  assert.equal(summary.skipped, 2)
  assert.equal(skips.length, 2)
  assert.match(skips[0], /a DATABASE_URL is present/)
})

test('a run in which the database suite executed has no problems', () => {
  const { problems, unexpectedSkips } = evaluateRun({ exitCode: 0, output: healthyRun })

  assert.deepEqual(problems, [])
  assert.deepEqual(unexpectedSkips, [])
})

test('database tests skipped because no database was configured fail the gate', () => {
  const output = `ok 1 - a unit test
ok 2 - the M-9 guard is applied # SKIP TEST_DATABASE_URL is not set
ok 3 - leave approval consumes the balance once # SKIP TEST_DATABASE_URL is not set
# tests 3
# pass 1
# fail 0
# skipped 2
`

  const { problems, unexpectedSkips } = evaluateRun({ exitCode: 0, output })

  assert.equal(unexpectedSkips.length, 2)
  assert.ok(problems.some((problem) => problem.includes('skipped for a reason other than')))
})

test('eighty-four skipped database tests cannot pass, even with a zero exit code', () => {
  const output = `# tests 1278
# pass 1194
# fail 0
# skipped 84
`

  const { problems } = evaluateRun({ exitCode: 0, output })

  assert.ok(problems.some((problem) => problem.includes('at most 2 are expected')))
  assert.ok(problems.some((problem) => problem.includes('below the')))
})

test('a failing test fails the gate even when the run looks otherwise healthy', () => {
  const output = healthyRun.replace('# fail 0', '# fail 1')

  const { problems } = evaluateRun({ exitCode: 0, output })

  assert.ok(problems.some((problem) => problem.includes('1 test(s) failed')))
})

test('a non-zero runner exit fails the gate', () => {
  const { problems } = evaluateRun({ exitCode: 1, output: healthyRun })

  assert.ok(problems.some((problem) => problem.includes('exited with code 1')))
})

test('a run that produced no tests at all fails the gate', () => {
  const { problems } = evaluateRun({ exitCode: 0, output: '# tests 0\n# pass 0\n# fail 0\n# skipped 0\n' })

  assert.ok(problems.some((problem) => problem.includes('no tests ran')))
})

test('the pass floor is a floor: a larger suite passes', () => {
  const output = healthyRun.replace(`# tests ${DEFAULT_GATE.minPassing + 2}`, `# tests ${DEFAULT_GATE.minPassing + 40}`).replace(
    `# pass ${DEFAULT_GATE.minPassing}`,
    `# pass ${DEFAULT_GATE.minPassing + 40}`,
  )

  const { problems } = evaluateRun({ exitCode: 0, output })

  assert.deepEqual(problems, [])
})
