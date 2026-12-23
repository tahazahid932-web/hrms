import { ConflictError, NotFoundError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { parseIdParam, parseListQuery } from '../validation/common.js'
import {
  BRANCH_LIST_FILTERS,
  validateBranchCreate,
  validateBranchUpdate,
} from '../validation/branch.validation.js'
import { buildPagination, searchFilter } from './query.js'

/**
 * Branch service.
 *
 * A branch belongs to the organisation and sits above departments. Deletion is not
 * exposed: `code` is a permanent identifier and every dependent row (`departments`,
 * `employees`, `holidays`) references the branch with `RESTRICT`, so a branch is
 * deactivated rather than removed.
 */
const BRANCH_SELECT = {
  id: true,
  organizationId: true,
  code: true,
  name: true,
  branchType: true,
  addressLocationId: true,
  timezone: true,
  costCenterCode: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
}

function toDto(row) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    code: row.code,
    name: row.name,
    branchType: row.branchType,
    addressLocationId: row.addressLocationId ?? null,
    timezone: row.timezone ?? null,
    costCenterCode: row.costCenterCode ?? null,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function createBranchService({ getDb = getPrismaClient } = {}) {
  async function assertOrganisationExists(tx, organizationId) {
    const organisation = await tx.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    })
    if (organisation === null || organisation === undefined) {
      throw new NotFoundError('Organisation not found')
    }
  }

  async function assertAddressLocationExists(tx, locationId) {
    const location = await tx.location.findUnique({
      where: { id: locationId },
      select: { id: true, deletedAt: true },
    })
    if (location === null || location === undefined || location.deletedAt !== null) {
      throw new NotFoundError('Address location not found')
    }
  }

  async function assertCodeAvailable(tx, code, excludeId = null) {
    const existing = await tx.branch.findFirst({
      where: { code, ...(excludeId === null ? {} : { id: { not: excludeId } }) },
      select: { id: true },
    })
    if (existing !== null && existing !== undefined) {
      throw new ConflictError(`Branch code "${code}" is already in use`)
    }
  }

  return {
    async list(query = {}) {
      const db = getDb()
      const { page, pageSize, skip, take, filters } = parseListQuery(query, {
        filters: BRANCH_LIST_FILTERS,
      })

      const where = {}
      if (filters.organizationId) where.organizationId = filters.organizationId
      if (filters.branchType) where.branchType = filters.branchType
      if (filters.isActive !== undefined) where.isActive = filters.isActive

      const search = searchFilter(filters.q, ['code', 'name'])
      if (search) where.OR = search.OR

      const [rows, total] = await Promise.all([
        db.branch.findMany({ where, select: BRANCH_SELECT, orderBy: { code: 'asc' }, skip, take }),
        db.branch.count({ where }),
      ])

      return { data: rows.map(toDto), pagination: buildPagination({ page, pageSize }, total) }
    },

    async getById(id) {
      parseIdParam(id)
      const db = getDb()
      const row = await db.branch.findUnique({ where: { id }, select: BRANCH_SELECT })

      if (row === null || row === undefined) {
        throw new NotFoundError('Branch not found')
      }

      return toDto(row)
    },

    async create(payload) {
      const values = validateBranchCreate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {

        await assertOrganisationExists(tx, values.organizationId)
        if (values.addressLocationId) {
          await assertAddressLocationExists(tx, values.addressLocationId)
        }
        await assertCodeAvailable(tx, values.code)

        const created = await tx.branch.create({ data: values, select: BRANCH_SELECT })
        return toDto(created)
      })
    },

    async update(id, payload) {
      parseIdParam(id)
      const values = validateBranchUpdate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {

        const existing = await tx.branch.findUnique({ where: { id }, select: { id: true } })
        if (existing === null || existing === undefined) {
          throw new NotFoundError('Branch not found')
        }

        if (values.organizationId) {
          await assertOrganisationExists(tx, values.organizationId)
        }
        if (values.addressLocationId) {
          await assertAddressLocationExists(tx, values.addressLocationId)
        }
        if (values.code) {
          await assertCodeAvailable(tx, values.code, id)
        }

        const updated = await tx.branch.update({
          where: { id },
          data: values,
          select: BRANCH_SELECT,
        })

        return toDto(updated)
      })
    },
  }
}

export const branchService = createBranchService()
