import { AppError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { auditService as defaultAuditService } from '../services/audit.service.js'
import { validateCatalogue } from './catalogue.validation.js'
import { IMPLEMENTED_PERMISSIONS } from './permissionCatalogue.js'
import { SYSTEM_ROLES } from './roleCatalogue.js'

/**
 * Idempotent RBAC provisioning (Milestone A4).
 *
 * Two phases, deliberately separated:
 *
 * 1. **Plan.** Read the current state and compare it with the catalogue. Nothing is written.
 *    Any difference from an existing record is a conflict, never a silent update.
 * 2. **Apply.** If the plan has no conflict, create what is missing in one transaction, auditing
 *    each created row through the A8 writer with a `SYSTEM` actor.
 *
 * The plan never updates and never deletes. A permission, role or mapping that already exists and
 * matches the catalogue is left exactly as it is, so administrator edits survive; anything that
 * does not match stops the run before the first write, so a half-applied catalogue is impossible.
 *
 * **Catalogue extension (A5).** A later milestone adds capabilities to the catalogue. A mapping to
 * a permission that this run is creating cannot overwrite an administrator decision, because the
 * permission did not exist when they made one, so it is created and reported as an extension. A
 * mapping that is missing for a permission that already exists stays a conflict: that mapping was
 * visible to an administrator and may have been removed on purpose. No flag relaxes either rule.
 *
 * Starting the API server does not call any of this. Provisioning is a command an operator runs.
 */

const AUDIT_MODULE = 'AUTH'

export class ProvisioningConflictError extends AppError {
  constructor(conflicts) {
    super('Provisioning conflicts detected; nothing was written', 409, {
      details: conflicts,
      code: 'PROVISIONING_CONFLICT',
    })
    this.name = 'ProvisioningConflictError'
  }
}

function describePermission(spec) {
  return {
    code: spec.code,
    module: spec.module,
    resource: spec.resource,
    action: spec.action,
    isSensitive: spec.isSensitive,
  }
}

function describeRole(spec) {
  return { code: spec.code, priority: spec.priority, isSystem: true }
}

function mappingKey(roleCode, permissionCode) {
  return `${roleCode}:${permissionCode}`
}

/**
 * Compare the catalogue with the database without writing anything.
 *
 * @returns {Promise<{
 *   permissions: { create: object[], existing: string[] },
 *   roles: { create: object[], existing: string[] },
 *   mappings: { create: Array<{ roleCode: string, permissionCode: string }>, existing: string[] },
 *   conflicts: object[],
 *   warnings: object[],
 * }>}
 */
export async function planRbacProvisioning({
  db,
  permissions = IMPLEMENTED_PERMISSIONS,
  roles = SYSTEM_ROLES,
} = {}) {
  validateCatalogue({ permissions, roles })

  const client = db ?? getPrismaClient()

  const existingPermissions = (await client.permission.findMany({})) ?? []
  const existingRoles = (await client.role.findMany({})) ?? []
  const existingMappings = (await client.rolePermission.findMany({})) ?? []

  const permissionByCode = new Map(existingPermissions.map((row) => [row.code, row]))
  const permissionCodeById = new Map(existingPermissions.map((row) => [row.id, row.code]))
  const roleByCode = new Map(existingRoles.map((row) => [row.code, row]))

  const conflicts = []
  const warnings = []

  const permissionsToCreate = []
  const permissionsExisting = []

  for (const spec of permissions) {
    const existing = permissionByCode.get(spec.code)

    if (existing === undefined) {
      permissionsToCreate.push(spec)
      continue
    }

    const drifted = ['module', 'resource', 'action'].filter((field) => existing[field] !== spec[field])
    if ((existing.isSensitive === true) !== spec.isSensitive) drifted.push('isSensitive')

    if (drifted.length > 0) {
      conflicts.push({
        type: 'PERMISSION_DRIFT',
        code: spec.code,
        fields: drifted,
        expected: describePermission(spec),
        actual: describePermission({ ...existing, isSensitive: existing.isSensitive === true }),
        message: `permission ${spec.code} exists with different ${drifted.join(', ')}`,
      })
      continue
    }

    if (existing.description !== spec.description) {
      warnings.push({
        type: 'PERMISSION_DESCRIPTION_DIFFERS',
        code: spec.code,
        message: `description of ${spec.code} differs from the catalogue and was left unchanged`,
      })
    }

    permissionsExisting.push(spec.code)
  }

  const rolesToCreate = []
  const rolesExisting = []

  for (const spec of roles) {
    const existing = roleByCode.get(spec.code)

    if (existing === undefined) {
      rolesToCreate.push(spec)
      continue
    }

    if (existing.isSystem !== true) {
      conflicts.push({
        type: 'ROLE_NOT_SYSTEM',
        code: spec.code,
        message: `role ${spec.code} exists but is not a system role`,
      })
      continue
    }

    if (existing.priority !== spec.priority) {
      conflicts.push({
        type: 'ROLE_PRIORITY_DRIFT',
        code: spec.code,
        expected: spec.priority,
        actual: existing.priority,
        message: `role ${spec.code} has priority ${existing.priority}, catalogue requires ${spec.priority}`,
      })
      continue
    }

    if (existing.isActive !== true) {
      conflicts.push({
        type: 'ROLE_INACTIVE',
        code: spec.code,
        message: `system role ${spec.code} is inactive`,
      })
      continue
    }

    if (existing.name !== spec.name) {
      warnings.push({
        type: 'ROLE_NAME_DIFFERS',
        code: spec.code,
        message: `name of ${spec.code} differs from the catalogue and was left unchanged`,
      })
    }

    rolesExisting.push(spec.code)
  }

  const mappingsToCreate = []
  const mappingsExisting = []
  const mappingExtensions = []

  for (const spec of roles) {
    const role = roleByCode.get(spec.code)
    if (role === undefined) continue

    const currentIds = new Set(
      existingMappings.filter((row) => row.roleId === role.id).map((row) => row.permissionId),
    )
    const expectedIds = new Set()

    for (const permissionCode of spec.permissions) {
      const permission = permissionByCode.get(permissionCode)

      if (permission === undefined) {
        if (permissionsToCreate.some((entry) => entry.code === permissionCode)) {
          // Extension: the capability is new in this catalogue, so no administrator has ever
          // seen this mapping. Create it rather than stopping the run.
          mappingsToCreate.push({ roleCode: spec.code, permissionCode, extension: true })
          mappingExtensions.push(mappingKey(spec.code, permissionCode))
        } else {
          conflicts.push({
            type: 'MAPPING_PERMISSION_MISSING',
            roleCode: spec.code,
            permissionCode,
            message: `role ${spec.code} grants ${permissionCode}, which does not exist`,
          })
        }
        continue
      }

      expectedIds.add(permission.id)

      if (currentIds.has(permission.id) !== true) {
        conflicts.push({
          type: 'MAPPING_MISSING',
          roleCode: spec.code,
          permissionCode,
          message: `system role ${spec.code} is missing its catalogue mapping to ${permissionCode}`,
        })
      }
    }

    for (const row of existingMappings.filter((entry) => entry.roleId === role.id)) {
      if (expectedIds.has(row.permissionId)) {
        mappingsExisting.push(mappingKey(spec.code, permissionCodeById.get(row.permissionId) ?? row.permissionId))
        continue
      }

      const permission = existingPermissions.find((entry) => entry.id === row.permissionId)
      conflicts.push({
        type: 'MAPPING_UNEXPECTED',
        roleCode: spec.code,
        permissionCode: permission?.code ?? null,
        message: `system role ${spec.code} grants ${permission?.code ?? row.permissionId}, which the catalogue does not`,
      })
    }
  }

  for (const spec of rolesToCreate) {
    for (const permissionCode of spec.permissions) {
      mappingsToCreate.push({ roleCode: spec.code, permissionCode, extension: false })
    }
  }

  return {
    permissions: { create: permissionsToCreate, existing: permissionsExisting.sort() },
    roles: { create: rolesToCreate, existing: rolesExisting.sort() },
    mappings: {
      create: mappingsToCreate,
      existing: mappingsExisting.sort(),
      extensions: mappingExtensions.sort(),
    },
    conflicts,
    warnings,
  }
}

/**
 * Provision the permission catalogue, the system roles and their mappings.
 *
 * @returns {Promise<{
 *   dryRun: boolean,
 *   permissions: { created: string[], existing: string[] },
 *   roles: { created: string[], existing: string[] },
 *   mappings: { created: string[], existing: string[] },
 *   warnings: object[],
 * }>}
 * @throws {ProvisioningConflictError} when existing configuration differs from the catalogue
 * @throws {CatalogueError} when the catalogue itself is invalid
 */
export async function provisionRbac({
  db,
  audit = defaultAuditService,
  permissions = IMPLEMENTED_PERMISSIONS,
  roles = SYSTEM_ROLES,
  dryRun = false,
} = {}) {
  const client = db ?? getPrismaClient()
  const plan = await planRbacProvisioning({ db: client, permissions, roles })

  if (plan.conflicts.length > 0) throw new ProvisioningConflictError(plan.conflicts)

  // A dry run reports what it would create; an apply run fills these lists as rows are written.
  const summary = {
    dryRun,
    permissions: {
      created: dryRun ? plan.permissions.create.map((spec) => spec.code) : [],
      existing: plan.permissions.existing,
    },
    roles: {
      created: dryRun ? plan.roles.create.map((spec) => spec.code) : [],
      existing: plan.roles.existing,
    },
    mappings: {
      created: dryRun
        ? plan.mappings.create.map((mapping) => mappingKey(mapping.roleCode, mapping.permissionCode))
        : [],
      existing: plan.mappings.existing,
      extended: dryRun ? [...plan.mappings.extensions] : [],
    },
    warnings: plan.warnings,
  }

  const nothingToDo =
    plan.permissions.create.length === 0 &&
    plan.roles.create.length === 0 &&
    plan.mappings.create.length === 0

  if (dryRun || nothingToDo) return summary

  await client.$transaction(async (tx) => {
    const permissionIdByCode = new Map(
      ((await tx.permission.findMany({})) ?? []).map((row) => [row.code, row.id]),
    )

    for (const spec of plan.permissions.create) {
      const created = await tx.permission.create({
        data: {
          code: spec.code,
          module: spec.module,
          resource: spec.resource,
          action: spec.action,
          description: spec.description,
          isSensitive: spec.isSensitive,
        },
      })

      permissionIdByCode.set(created.code, created.id)
      summary.permissions.created.push(created.code)

      await audit.record(
        {
          actorType: 'SYSTEM',
          action: 'CREATE',
          module: AUDIT_MODULE,
          entityType: 'auth_permission',
          entityId: created.id,
          afterData: describePermission(spec),
          changedFields: ['code', 'module', 'resource', 'action'],
          reason: 'RBAC bootstrap: permission catalogue',
        },
        { db: tx },
      )
    }

    const roleIdByCode = new Map(
      ((await tx.role.findMany({})) ?? []).map((row) => [row.code, row.id]),
    )

    for (const spec of plan.roles.create) {
      const created = await tx.role.create({
        data: {
          code: spec.code,
          name: spec.name,
          description: spec.description,
          priority: spec.priority,
          isSystem: true,
          isActive: true,
        },
      })

      roleIdByCode.set(created.code, created.id)
      summary.roles.created.push(created.code)

      await audit.record(
        {
          actorType: 'SYSTEM',
          action: 'CREATE',
          module: AUDIT_MODULE,
          entityType: 'auth_role',
          entityId: created.id,
          afterData: describeRole(spec),
          changedFields: ['code', 'priority', 'isSystem'],
          reason: 'RBAC bootstrap: system role catalogue',
        },
        { db: tx },
      )
    }

    for (const mapping of plan.mappings.create) {
      const roleId = roleIdByCode.get(mapping.roleCode)
      const permissionId = permissionIdByCode.get(mapping.permissionCode)

      if (roleId === undefined || permissionId === undefined) {
        throw new AppError(
          `Cannot map ${mapping.permissionCode} to ${mapping.roleCode}: record missing after creation`,
          500,
        )
      }

      const created = await tx.rolePermission.create({
        data: { roleId, permissionId, grantedByUserId: null },
      })

      summary.mappings.created.push(mappingKey(mapping.roleCode, mapping.permissionCode))
      if (mapping.extension === true) {
        summary.mappings.extended.push(mappingKey(mapping.roleCode, mapping.permissionCode))
      }

      await audit.record(
        {
          actorType: 'SYSTEM',
          action: 'ASSIGN',
          module: AUDIT_MODULE,
          entityType: 'auth_role_permission',
          entityId: created.id,
          afterData: { roleCode: mapping.roleCode, permissionCode: mapping.permissionCode },
          changedFields: ['roleId', 'permissionId'],
          reason: 'RBAC bootstrap: system role permission mapping',
        },
        { db: tx },
      )
    }
  })

  return summary
}
