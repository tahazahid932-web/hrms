/**
 * The gate that decides whether a test run may be treated as "the database suite ran".
 *
 * Kept separate from the script that runs the suite so the decision can be tested against recorded
 * TAP output instead of by breaking a database on purpose.
 */

/**
 * `allowedSkipReason` is the reason the suite gives for the two tests that assert the *absence* of a
 * database. With a database configured those are the only legitimate skips.
 *
 * `minPassing` is the number of passing tests observed when the database suite runs in full
 * (1284 on 2026-12-23: 1286 tests with 2 inverse skips). Raising it as tests are added is expected;
 * lowering it means tests disappeared.
 */
export const DEFAULT_GATE = {
  allowedSkipReason: 'DATABASE_URL is present in this environment',
  allowedSkips: 2,
  minPassing: 1284,
}

/** The TAP summary counts node reports, and every `# SKIP` reason. */
export function parseTap(output) {
  const summary = {}
  for (const match of output.matchAll(/^# (tests|pass|fail|skipped|todo) (\d+)$/gm)) {
    summary[match[1]] = Number(match[2])
  }

  const skips = [...output.matchAll(/^(?:ok|not ok) \d+ - .+ # SKIP (.*)$/gm)].map((match) =>
    match[1].trim(),
  )

  return { summary, skips }
}

/** Decide whether a finished run counts as a database-backed pass. Returns the problems it found. */
export function evaluateRun({ exitCode, output, gate = DEFAULT_GATE }) {
  const { summary, skips } = parseTap(output)
  const unexpectedSkips = skips.filter((reason) => !reason.includes(gate.allowedSkipReason))
  const problems = []

  if (exitCode !== 0) problems.push(`the test runner exited with code ${exitCode}`)
  if ((summary.fail ?? 0) !== 0) problems.push(`${summary.fail} test(s) failed`)
  if (unexpectedSkips.length > 0) {
    problems.push(
      `${unexpectedSkips.length} test(s) skipped for a reason other than ` +
        `"${gate.allowedSkipReason}": ${unexpectedSkips.join('; ')}`,
    )
  }
  if ((summary.skipped ?? 0) > gate.allowedSkips) {
    problems.push(
      `${summary.skipped} test(s) skipped, at most ${gate.allowedSkips} are expected with a database`,
    )
  }
  if ((summary.pass ?? 0) < gate.minPassing) {
    problems.push(
      `${summary.pass ?? 0} test(s) passed, below the ${gate.minPassing} observed when the database suite runs in full`,
    )
  }
  if ((summary.tests ?? 0) === 0) problems.push('no tests ran at all')

  return { summary, skips, unexpectedSkips, problems }
}
