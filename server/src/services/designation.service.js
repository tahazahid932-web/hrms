import { ConflictError, NotFoundError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { parseIdParam, parseListQuery } from '../validation/common.js'
import {
  DESIGNATION_LIST_FILTERS,
  validateDesignationCreate,
  validateDesignationUpdate,
} from '../validation/designation.validation.js'
import { buildPagination, searchFilter } from './query.js'

/**
 * Designation service.
 *
 * A designation is a job title in the catalogue: what a job is, independent of who holds it
 * and of how many slots exist. Headcount lives on `Position`, never here. Deletion is not
 * exposed: positions reference a designation with `RESTRICT`, so a designation is
 * deactivated instead.
 */
const DESIGNATION_SELECT = {
  id: true,
  code: true,
  title: true,
  gradeLevel: true,
  jobFamily: true,
  isManagerial: true,
  description: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
}

function toDto(row) {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    gradeLevel: row.gradeLevel,
    jobFamily: row.jobFamily,
    isManagerial: row.isManagerial,
    description: row.description ?? null,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function createDesignationService({ getDb = getPrismaClient } = {}) {
  async function assertCodeAvailable(tx, code, excludeId = null) {
    const existing = await tx.designation.findFirst({
      where: { code, ...(excludeId === null ? {} : { id: { not: excludeId } }) },
      select: { id: true },
    })
    if (existing !== null && existing !== undefined) {
      throw new ConflictError(`Designation code "${code}" is already in use`)
    }
  }

  return {
    async list(query = {}) {
      const db = getDb()
      const { page, pageSize, skip, take, filters } = parseListQuery(query, {
        filters: DESIGNATION_LIST_FILTERS,
      })

      const where = {}
      if (filters.jobFamily) where.jobFamily = filters.jobFamily
      if (filters.gradeLevel !== undefined) where.gradeLevel = filters.gradeLevel
      if (filters.isManagerial !== undefined) where.isManagerial = filters.isManagerial
      if (filters.isActive !== undefined) where.isActive = filters.isActive

      const search = searchFilter(filters.q, ['code', 'title'])
      if (search) where.OR = search.OR

      const [rows, total] = await Promise.all([
        db.designation.findMany({
          where,
          select: DESIGNATION_SELECT,
          orderBy: { code: 'asc' },
          skip,
          take,
        }),
        db.designation.count({ where }),
      ])

      return { data: rows.map(toDto), pagination: buildPagination({ page, pageSize }, total) }
    },

    async getById(id) {
      parseIdParam(id)
      const db = getDb()
      const row = await db.designation.findUnique({ where: { id }, select: DESIGNATION_SELECT })

      if (row === null || row === undefined) {
        throw new NotFoundError('Designation not found')
      }

      return toDto(row)
    },

    async create(payload) {
      const values = validateDesignationCreate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {
        await assertCodeAvailable(tx, values.code)

        const created = await tx.designation.create({ data: values, select: DESIGNATION_SELECT })
        return toDto(created)
      })
    },

    async update(id, payload) {
      parseIdParam(id)
      const values = validateDesignationUpdate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {

        const existing = await tx.designation.findUnique({ where: { id }, select: { id: true } })
        if (existing === null || existing === undefined) {
          throw new NotFoundError('Designation not found')
        }

        if (values.code) await assertCodeAvailable(tx, values.code, id)

        const updated = await tx.designation.update({
          where: { id },
          data: values,
          select: DESIGNATION_SELECT,
        })

        return toDto(updated)
      })
    },
  }
}

export const designationService = createDesignationService()
