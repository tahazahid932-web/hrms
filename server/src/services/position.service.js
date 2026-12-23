import { ConflictError, NotFoundError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { parseIdParam, parseListQuery } from '../validation/common.js'
import {
  POSITION_LIST_FILTERS,
  validatePositionCreate,
  validatePositionUpdate,
} from '../validation/position.validation.js'
import { assertNoCycle } from './hierarchy.js'
import { buildPagination, searchFilter } from './query.js'

/**
 * Position service.
 *
 * A position is an approved headcount slot: one designation inside one department with a
 * reporting line. `isApproved` is created as `false` and is never set by this service;
 * approval belongs to the approval workflow (P8-B), which is not implemented.
 *
 * Reporting lines are an adjacency list over `reports_to_position_id`; the service rejects
 * self-reporting and cycles. Deletion is not exposed: `employees` and `employment_history`
 * reference a position with `RESTRICT`, so a position is deactivated instead.
 */
const POSITION_SELECT = {
  id: true,
  departmentId: true,
  designationId: true,
  reportsToPositionId: true,
  code: true,
  titleOverride: true,
  headcount: true,
  isApproved: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
}

function toDto(row) {
  return {
    id: row.id,
    departmentId: row.departmentId,
    designationId: row.designationId,
    reportsToPositionId: row.reportsToPositionId ?? null,
    code: row.code,
    titleOverride: row.titleOverride ?? null,
    headcount: row.headcount,
    isApproved: row.isApproved,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function createPositionService({ getDb = getPrismaClient } = {}) {
  function reportingIdOf(tx) {
    return async (nodeId) => {
      const row = await tx.position.findUnique({
        where: { id: nodeId },
        select: { reportsToPositionId: true },
      })
      return row?.reportsToPositionId ?? null
    }
  }

  async function assertDepartmentExists(tx, departmentId) {
    const row = await tx.department.findUnique({
      where: { id: departmentId },
      select: { id: true, deletedAt: true },
    })
    if (row === null || row === undefined || row.deletedAt !== null) {
      throw new NotFoundError('Department not found')
    }
  }

  async function assertDesignationExists(tx, designationId) {
    const row = await tx.designation.findUnique({
      where: { id: designationId },
      select: { id: true },
    })
    if (row === null || row === undefined) {
      throw new NotFoundError('Designation not found')
    }
  }

  async function assertManagerExists(tx, positionId) {
    const row = await tx.position.findUnique({ where: { id: positionId }, select: { id: true } })
    if (row === null || row === undefined) {
      throw new NotFoundError('Reporting position not found')
    }
  }

  async function assertCodeAvailable(tx, code, excludeId = null) {
    const existing = await tx.position.findFirst({
      where: { code, ...(excludeId === null ? {} : { id: { not: excludeId } }) },
      select: { id: true },
    })
    if (existing !== null && existing !== undefined) {
      throw new ConflictError(`Position code "${code}" is already in use`)
    }
  }

  const api = {
    async list(query = {}) {
      const db = getDb()
      const { page, pageSize, skip, take, filters } = parseListQuery(query, {
        filters: POSITION_LIST_FILTERS,
      })

      const where = {}
      if (filters.departmentId) where.departmentId = filters.departmentId
      if (filters.designationId) where.designationId = filters.designationId
      if (filters.reportsToPositionId) where.reportsToPositionId = filters.reportsToPositionId
      if (filters.isApproved !== undefined) where.isApproved = filters.isApproved
      if (filters.isActive !== undefined) where.isActive = filters.isActive

      const search = searchFilter(filters.q, ['code', 'titleOverride'])
      if (search) where.OR = search.OR

      const [rows, total] = await Promise.all([
        db.position.findMany({
          where,
          select: POSITION_SELECT,
          orderBy: { code: 'asc' },
          skip,
          take,
        }),
        db.position.count({ where }),
      ])

      return { data: rows.map(toDto), pagination: buildPagination({ page, pageSize }, total) }
    },

    async getById(id) {
      parseIdParam(id)
      const db = getDb()
      const row = await db.position.findUnique({ where: { id }, select: POSITION_SELECT })

      if (row === null || row === undefined) {
        throw new NotFoundError('Position not found')
      }

      return toDto(row)
    },

    /** The position this one reports to, or `null` for a root position. */
    async getReportsTo(id) {
      parseIdParam(id)
      const db = getDb()
      const row = await db.position.findUnique({
        where: { id },
        select: { reportsToPositionId: true },
      })

      if (row === null || row === undefined) {
        throw new NotFoundError('Position not found')
      }

      if (row.reportsToPositionId === null || row.reportsToPositionId === undefined) return null

      const manager = await db.position.findUnique({
        where: { id: row.reportsToPositionId },
        select: POSITION_SELECT,
      })

      return manager === null || manager === undefined ? null : toDto(manager)
    },

    /** Positions that report directly to this one. */
    async listReports(id, query = {}) {
      parseIdParam(id)
      const db = getDb()

      const existing = await db.position.findUnique({ where: { id }, select: { id: true } })
      if (existing === null || existing === undefined) {
        throw new NotFoundError('Position not found')
      }

      return api.list({ ...query, reportsToPositionId: id })
    },

    async create(payload) {
      const values = validatePositionCreate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {

        await assertDepartmentExists(tx, values.departmentId)
        await assertDesignationExists(tx, values.designationId)
        if (values.reportsToPositionId) {
          await assertManagerExists(tx, values.reportsToPositionId)
        }
        await assertCodeAvailable(tx, values.code)

        const created = await tx.position.create({ data: values, select: POSITION_SELECT })
        return toDto(created)
      })
    },

    async update(id, payload) {
      parseIdParam(id)
      const values = validatePositionUpdate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {

        const existing = await tx.position.findUnique({ where: { id }, select: { id: true } })
        if (existing === null || existing === undefined) {
          throw new NotFoundError('Position not found')
        }

        if (values.departmentId) await assertDepartmentExists(tx, values.departmentId)
        if (values.designationId) await assertDesignationExists(tx, values.designationId)

        if (Object.hasOwn(values, 'reportsToPositionId') && values.reportsToPositionId !== null) {
          if (values.reportsToPositionId === id) {
            throw new ConflictError('A position cannot report to itself')
          }
          await assertManagerExists(tx, values.reportsToPositionId)
          await assertNoCycle(id, values.reportsToPositionId, reportingIdOf(tx), 'Position')
        }

        if (values.code) await assertCodeAvailable(tx, values.code, id)

        const updated = await tx.position.update({
          where: { id },
          data: values,
          select: POSITION_SELECT,
        })

        return toDto(updated)
      })
    },
  }

  return api
}

export const positionService = createPositionService()
