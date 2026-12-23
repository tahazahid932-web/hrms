import { spawn } from 'node:child_process'
import { evaluateRun } from './lib/dbSuiteGate.js'

/**
 * Run the whole server suite against a real database and refuse to call it a pass when the
 * database-dependent tests did not execute.
 *
 * The suite reports a skipped test honestly, which is the right behaviour locally — but a CI gate
 * that read only the exit code would promote a build in which 84 database tests never ran. The
 * decision itself lives in `lib/dbSuiteGate.js` so it can be tested against recorded output.
 *
 * Exit codes: 0 the database suite ran and passed, 1 it did not, 2 no database was configured.
 */

const databaseUrl = (process.env.TEST_DATABASE_URL ?? '').trim()

if (databaseUrl === '') {
  console.error('verify-db-suite: TEST_DATABASE_URL is not set.')
  console.error('Without it every database test skips, so this cannot be reported as a pass.')
  process.exit(2)
}

const child = spawn(process.execPath, ['--test', '--test-reporter=tap'], {
  cwd: process.cwd(),
  env: process.env,
  stdio: ['ignore', 'pipe', 'inherit'],
})

let output = ''
child.stdout.on('data', (chunk) => {
  output += chunk.toString()
  // The full TAP stream stays in the CI log: a failure has to be readable.
  process.stdout.write(chunk)
})

child.on('close', (code) => {
  const { summary, skips, problems } = evaluateRun({ exitCode: code ?? 1, output })

  console.log('')
  console.log('database-backed suite summary')
  console.log(
    `  tests ${summary.tests ?? 0}  pass ${summary.pass ?? 0}  fail ${summary.fail ?? 0}  skip ${summary.skipped ?? 0}`,
  )
  console.log(`  skips: ${skips.length === 0 ? 'none' : skips.join('; ')}`)

  if (problems.length > 0) {
    console.error('\nverify-db-suite: FAILED')
    for (const problem of problems) console.error(`  - ${problem}`)
    console.error(
      '\nA skipped database test is not a passing database test. Fix the database configuration\n' +
        'before treating this run as a gate.',
    )
    process.exit(1)
  }

  console.log('verify-db-suite: the database suite ran and passed.')
  process.exit(0)
})
