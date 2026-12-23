#!/usr/bin/env node
import { createInterface } from 'node:readline'
import { adminBootstrapService } from '../src/provisioning/adminBootstrap.service.js'
import { disconnectPrisma, isDatabaseConfigured } from '../src/utils/prisma.js'

/**
 * Provision the first system administrator.
 *
 *   npm run provision:admin
 *   BOOTSTRAP_ADMIN_EMAIL=... npm run provision:admin
 *
 * The email comes from `BOOTSTRAP_ADMIN_EMAIL` or an interactive prompt. The password is never a
 * command-line argument, because arguments are visible to every process on the host: it comes from
 * `BOOTSTRAP_ADMIN_PASSWORD` (automation only) or a hidden interactive prompt, and it is read once,
 * hashed with Argon2id and dropped. Nothing secret is printed.
 *
 * Exit codes: 0 provisioned, 1 invalid input or no database, 2 refused (an administrator exists).
 */

function promptHidden(question) {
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

async function readPassword() {
  const fromEnvironment = process.env.BOOTSTRAP_ADMIN_PASSWORD
  if (typeof fromEnvironment === 'string' && fromEnvironment !== '') {
    // Read once and remove it from the environment so a child process cannot inherit it.
    delete process.env.BOOTSTRAP_ADMIN_PASSWORD
    return fromEnvironment
  }

  if (process.stdin.isTTY !== true) {
    const chunks = []
    for await (const chunk of process.stdin) chunks.push(chunk)
    return Buffer.concat(chunks).toString('utf8').split('\n')[0]
  }

  const first = await promptHidden('Initial administrator password (input hidden): ')
  const second = await promptHidden('Repeat the password: ')

  if (first !== second) {
    console.error('The passwords do not match. Nothing was written.')
    process.exitCode = 1
    return null
  }

  return first
}

async function main() {
  if (isDatabaseConfigured() !== true) {
    console.error('provision:admin needs DATABASE_URL. Nothing was written.')
    process.exitCode = 1
    return
  }

  const email = process.env.BOOTSTRAP_ADMIN_EMAIL ?? ''
  const username = process.env.BOOTSTRAP_ADMIN_USERNAME
  const password = await readPassword()

  if (password === null) return

  try {
    const result = await adminBootstrapService.provisionFirstAdministrator({
      email,
      password,
      username,
    })

    console.log(`Administrator provisioned: ${result.email} (user ${result.userId}).`)
    console.log(`Role: ${result.roleCode} at GLOBAL scope. The account must change its password at first login.`)
  } catch (error) {
    const status = error?.statusCode
    console.error(`${error.name}: ${error.message}`)
    if (Array.isArray(error.details) && error.details.length > 0) {
      for (const detail of error.details) console.error(`  ${detail.field}: ${detail.message}`)
    }
    process.exitCode = status === 409 ? 2 : 1
  }
}

main()
  .catch((error) => {
    console.error(`provision:admin failed: ${error.message}`)
    process.exitCode = 3
  })
  .finally(async () => {
    await disconnectPrisma().catch(() => {})
  })
