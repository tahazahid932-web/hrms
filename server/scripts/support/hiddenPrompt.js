import { createInterface } from 'node:readline'

/**
 * Hidden credential input for the provisioning commands.
 *
 * A password is never a command-line argument: arguments are visible to every process on the host
 * and are recorded in shell history. It is read from an environment variable (automation only), from
 * standard input (a pipe), or from a prompt that does not echo. Nothing here writes a secret
 * anywhere except to the caller's variable.
 */

/**
 * Ask a question and read the answer without echoing it.
 *
 * @param {string} question
 * @returns {Promise<string>}
 */
export function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    const write = rl._writeToOutput?.bind(rl)
    let muted = false

    rl._writeToOutput = (text) => {
      if (muted !== true) write?.(text)
    }

    rl.question(question, (answer) => {
      rl.close()
      process.stdout.write('\n')
      resolve(answer)
    })

    muted = true
  })
}

/**
 * Read a secret once.
 *
 * The environment variable is deleted as soon as it is read, so a child process cannot inherit it.
 * When the prompt is used, the value is asked for twice and `null` is returned if the two differ;
 * the caller decides what that means.
 *
 * @param {{ environmentVariable: string, label: string }} options
 * @returns {Promise<string|null>}
 */
export async function readSecretOnce({ environmentVariable, label }) {
  const fromEnvironment = process.env[environmentVariable]
  if (typeof fromEnvironment === 'string' && fromEnvironment !== '') {
    delete process.env[environmentVariable]
    return fromEnvironment
  }

  if (process.stdin.isTTY !== true) {
    const chunks = []
    for await (const chunk of process.stdin) chunks.push(chunk)
    return Buffer.concat(chunks).toString('utf8').split('\n')[0]
  }

  const first = await promptHidden(`${label} (input hidden): `)
  const second = await promptHidden('Repeat the password: ')

  if (first !== second) return null

  return first
}
