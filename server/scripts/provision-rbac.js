#!/usr/bin/env node
import { CatalogueError } from '../src/provisioning/catalogue.validation.js'
import {
  ProvisioningConflictError,
  provisionRbac,
} from '../src/provisioning/rbacProvisioning.service.js'
import { disconnectPrisma, getPrismaClient, isDatabaseConfigured } from '../src/utils/prisma.js'

/**
 * Provision the permission catalogue, the system roles and their mappings.
 *
 *   npm run provision:rbac              apply
 *   npm run provision:rbac -- --dry-run report what would change
 *
 * Exit codes: 0 success or nothing to do, 1 invalid configuration or no database, 2 conflicts.
 */

const dryRun = process.argv.includes('--dry-run')

function report(summary) {
  const prefix = summary.dryRun ? '[dry run] ' : ''
  const line = (label, created, existing) =>
    `${prefix}${label}: ${created} created, ${existing} already present`

  console.log(line('permissions', summary.permissions.created.length, summary.permissions.existing.length))
  console.log(line('system roles', summary.roles.created.length, summary.roles.existing.length))
  console.log(line('role-permission mappings', summary.mappings.created.length, summary.mappings.existing.length))

  for (const warning of summary.warnings) {
    console.warn(`warning: ${warning.message}`)
  }

  if (summary.dryRun) {
    for (const code of summary.permissions.created) console.log(`  would create permission ${code}`)
    for (const code of summary.roles.created) console.log(`  would create role ${code}`)
    for (const mapping of summary.mappings.created) {
      console.log(`  would map ${mapping.permissionCode} to ${mapping.roleCode}`)
    }
  }
}

async function main() {
  if (isDatabaseConfigured() !== true) {
    console.error('provision:rbac needs DATABASE_URL. Nothing was written.')
    process.exitCode = 1
    return
  }

  try {
    const summary = await provisionRbac({ db: getPrismaClient(), dryRun })
    report(summary)
  } catch (error) {
    if (error instanceof ProvisioningConflictError) {
      console.error('Refused: the database does not match the catalogue. Nothing was written.')
      for (const conflict of error.details) console.error(`  ${conflict.type}: ${conflict.message}`)
      process.exitCode = 2
      return
    }
    if (error instanceof CatalogueError) {
      console.error('Refused: the provisioning catalogue is invalid. Nothing was written.')
      for (const problem of error.problems) console.error(`  ${problem.code}: ${problem.message}`)
      process.exitCode = 1
      return
    }
    throw error
  }
}

main()
  .catch((error) => {
    console.error(`provision:rbac failed: ${error.message}`)
    process.exitCode = 3
  })
  .finally(async () => {
    await disconnectPrisma().catch(() => {})
  })
