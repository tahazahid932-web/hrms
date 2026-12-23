#!/usr/bin/env node
import { employeeAccountProvisioningService } from '../src/provisioning/employeeAccountProvisioning.service.js'
import { disconnectPrisma, getPrismaClient, isDatabaseConfigured } from '../src/utils/prisma.js'
import { readSecretOnce } from './support/hiddenPrompt.js'

/**
 * Provision an authentication account for an existing employee (ESS-00).
 *
 *   npm run provision:employee -- --employee <hr_employee.id> --actor-email <administrator email>
 *   PROVISION_EMPLOYEE_ID=... PROVISION_ACTOR_EMAIL=... npm run provision:employee
 *
 * The employee identifier and the acting administrator's email are not secrets, so they may be
 * arguments or environment variables. The initial password is never an argument: it comes from
 * `PROVISION_EMPLOYEE_PASSWORD` (automation only) or a hidden prompt asked twice, and it is hashed
 * before the first write and never printed.
 *
 * The acting administrator is resolved here to a user id and then authorised by the service, which
 * requires `employee.create` at a scope that reaches the employee. The CLI cannot widen that: it
 * only supplies the identity of the operator.
 *
 * Exit codes: 0 provisioned, 1 invalid input, no database or no such administrator, 2 refused
 * (the employee is ineligible, already linked, or the address is taken).
 */

function argument(name) {
  const index = process.argv.indexOf(`--${name}`)
  if (index === -1) return null

  const value = process.argv[index + 1]
  return typeof value === 'string' && value.startsWith('--') !== true ? value : null
}

function readOption(environmentVariable, argumentName) {
  const fromArgument = argument(argumentName)
  if (fromArgument !== null && fromArgument.trim() !== '') return fromArgument.trim()

  const fromEnvironment = process.env[environmentVariable]
  if (typeof fromEnvironment === 'string' && fromEnvironment.trim() !== '') return fromEnvironment.trim()

  return null
}

async function main() {
  if (isDatabaseConfigured() !== true) {
    console.error('provision:employee needs DATABASE_URL. Nothing was written.')
    process.exitCode = 1
    return
  }

  const employeeId = readOption('PROVISION_EMPLOYEE_ID', 'employee')
  const actorEmail = readOption('PROVISION_ACTOR_EMAIL', 'actor-email')
  const email = readOption('PROVISION_EMPLOYEE_EMAIL', 'email')
  const username = readOption('PROVISION_EMPLOYEE_USERNAME', 'username')

  if (employeeId === null) {
    console.error('provision:employee needs the employee id: --employee <uuid> or PROVISION_EMPLOYEE_ID.')
    process.exitCode = 1
    return
  }

  if (actorEmail === null) {
    console.error('provision:employee needs the acting administrator: --actor-email <email> or PROVISION_ACTOR_EMAIL.')
    process.exitCode = 1
    return
  }

  const db = getPrismaClient()

  const actor = await db.user.findFirst({
    where: { email: actorEmail.toLowerCase(), deletedAt: null },
    select: { id: true },
  })

  if (actor === null || actor === undefined) {
    console.error('No account exists with that administrator email. Nothing was written.')
    process.exitCode = 1
    return
  }

  const password = await readSecretOnce({
    environmentVariable: 'PROVISION_EMPLOYEE_PASSWORD',
    label: 'Initial password for the employee account',
  })

  if (password === null) {
    console.error('The passwords do not match. Nothing was written.')
    process.exitCode = 1
    return
  }

  try {
    const result = await employeeAccountProvisioningService.provisionEmployeeAccount({
      actorUserId: actor.id,
      employeeId,
      email,
      username,
      password,
    })

    console.log(
      `Account provisioned for employee ${result.employeeNumber} (${result.employeeId}): ${result.email} (user ${result.userId}).`,
    )
    console.log('No role was granted. The account must change its password at first login.')
  } catch (error) {
    console.error(`${error.name}: ${error.message}`)
    if (Array.isArray(error.details) && error.details.length > 0) {
      for (const detail of error.details) console.error(`  ${detail.field}: ${detail.message}`)
    }
    process.exitCode = error?.statusCode === 409 ? 2 : 1
  }
}

main()
  .catch((error) => {
    console.error(`provision:employee failed: ${error.message}`)
    process.exitCode = 3
  })
  .finally(async () => {
    await disconnectPrisma().catch(() => {})
  })
