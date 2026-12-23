import { ConflictError, NotFoundError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { parseIdParam, parseListQuery } from '../validation/common.js'
import {
  DEPARTMENT_LIST_FILTERS,
  MAX_DEPARTMENT_DEPTH,
  validateDepartmentCreate,
  validateDepartmentUpdate,
} from '../validation/department.validation.js'
import { assertNoCycle, depthOf, subtreeHeight } from './hierarchy.js'
import { buildPagination, searchFilter } from './query.js'

/**
 * Department service.
 *
 * Departments form an adjacency-list hierarchy inside a branch. The approved design sets a
 * maximum depth of 6 (root = 1), enforced here because the schema can only express the
 * self-parent check.
 *
 * Departments are soft-deleted through `deleted_at`; deletion is refused while live child
 * departments, positions or employees depend on the row.
 */
const DEPARTMENT_SELECT = {
  id: true,
  branchId: true,
  parentDepartmentId: true,
  code: true,
  name: true,
  departmentType: true,
  headEmployeeId: true,
  costCenterCode: true,
  description: true,
  isActive: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
}

function toDto(row) {
  return {
    id: row.id,
    branchId: row.branchId,
    parentDepartmentId: row.parentDepartmentId ?? null,
    code: row.code,
    name: row.name,
    departmentType: row.departmentType,
    headEmployeeId: row.headEmployeeId ?? null,
    costCenterCode: row.costCenterCode ?? null,
    description: row.description ?? null,
    isActive: row.isActive,
    deletedAt: row.deletedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function createDepartmentService({ getDb = getPrismaClient } = {}) {
  function parentIdOf(tx) {
    return async (nodeId) => {
      const row = await tx.department.findUnique({
        where: { id: nodeId },
        select: { parentDepartmentId: true },
      })
      return row?.parentDepartmentId ?? null
    }
  }

  function childIdsOf(tx) {
    return async (nodeId) => {
      const rows = await tx.department.findMany({
        where: { parentDepartmentId: nodeId, deletedAt: null },
        select: { id: true },
      })
      return rows.map((row) => row.id)
    }
  }

  async function findLiveDepartment(tx, id, label = 'Department') {
    const row = await tx.department.findUnique({
      where: { id },
      select: { id: true, deletedAt: true },
    })
    if (row === null || row === undefined || row.deletedAt !== null) {
      throw new NotFoundError(`${label} not found`)
    }
    return row
  }

  async function assertBranchExists(tx, branchId) {
    const branch = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true } })
    if (branch === null || branch === undefined) {
      throw new NotFoundError('Branch not found')
    }
  }

  async function assertHeadEmployeeExists(tx, employeeId) {
    const employee = await tx.employee.findUnique({ where: { id: employeeId }, select: { id: true } })
    if (employee === null || employee === undefined) {
      throw new NotFoundError('Head employee not found')
    }
  }

  async function assertCodeAvailable(tx, code, excludeId = null) {
    const existing = await tx.department.findFirst({
      where: { code, ...(excludeId === null ? {} : { id: { not: excludeId } }) },
      select: { id: true },
    })
    if (existing !== null && existing !== undefined) {
      throw new ConflictError(`Department code "${code}" is already in use`)
    }
  }

  function depthExceededMessage() {
    return `Department hierarchy depth limit of ${MAX_DEPARTMENT_DEPTH} would be exceeded`
  }

  const api = {
    async list(query = {}) {
      const db = getDb()
      const { page, pageSize, skip, take, filters } = parseListQuery(query, {
        filters: DEPARTMENT_LIST_FILTERS,
      })

      const where = { deletedAt: null }
      if (filters.branchId) where.branchId = filters.branchId
      if (filters.parentDepartmentId) where.parentDepartmentId = filters.parentDepartmentId
      if (filters.departmentType) where.departmentType = filters.departmentType
      if (filters.isActive !== undefined) where.isActive = filters.isActive

      const search = searchFilter(filters.q, ['code', 'name'])
      if (search) where.OR = search.OR

      const [rows, total] = await Promise.all([
        db.department.findMany({
          where,
          select: DEPARTMENT_SELECT,
          orderBy: { code: 'asc' },
          skip,
          take,
        }),
        db.department.count({ where }),
      ])

      return { data: rows.map(toDto), pagination: buildPagination({ page, pageSize }, total) }
    },

    async getById(id) {
      parseIdParam(id)
      const db = getDb()
      const row = await db.department.findUnique({ where: { id }, select: DEPARTMENT_SELECT })

      if (row === null || row === undefined || row.deletedAt !== null) {
        throw new NotFoundError('Department not found')
      }

      return toDto(row)
    },

    async listChildren(id, query = {}) {
      parseIdParam(id)
      const db = getDb()
      await findLiveDepartment(db, id)

      return api.list({ ...query, parentDepartmentId: id })
    },

    async getParent(id) {
      parseIdParam(id)
      const db = getDb()
      const row = await db.department.findUnique({
        where: { id },
        select: { parentDepartmentId: true },
      })

      if (row === null || row === undefined) {
        throw new NotFoundError('Department not found')
      }

      if (row.parentDepartmentId === null || row.parentDepartmentId === undefined) return null

      const parent = await db.department.findUnique({
        where: { id: row.parentDepartmentId },
        select: DEPARTMENT_SELECT,
      })

      if (parent === null || parent === undefined || parent.deletedAt !== null) return null

      return toDto(parent)
    },

    async create(payload) {
      const values = validateDepartmentCreate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {

        await assertBranchExists(tx, values.branchId)
        if (values.headEmployeeId) await assertHeadEmployeeExists(tx, values.headEmployeeId)

        if (values.parentDepartmentId) {
          await findLiveDepartment(tx, values.parentDepartmentId, 'Parent department')
          const parentDepth = await depthOf(values.parentDepartmentId, parentIdOf(tx))
          if (parentDepth + 1 > MAX_DEPARTMENT_DEPTH) {
            throw new ConflictError(depthExceededMessage())
          }
        }

        await assertCodeAvailable(tx, values.code)

        const created = await tx.department.create({ data: values, select: DEPARTMENT_SELECT })
        return toDto(created)
      })
    },

    async update(id, payload) {
      parseIdParam(id)
      const values = validateDepartmentUpdate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {

        await findLiveDepartment(tx, id)

        if (values.branchId) await assertBranchExists(tx, values.branchId)
        if (values.headEmployeeId) await assertHeadEmployeeExists(tx, values.headEmployeeId)

        if (Object.hasOwn(values, 'parentDepartmentId') && values.parentDepartmentId !== null) {
          if (values.parentDepartmentId === id) {
            throw new ConflictError('A department cannot be its own parent')
          }

          await findLiveDepartment(tx, values.parentDepartmentId, 'Parent department')
          await assertNoCycle(id, values.parentDepartmentId, parentIdOf(tx), 'Department')

          const parentDepth = await depthOf(values.parentDepartmentId, parentIdOf(tx))
          const movedSubtreeHeight = await subtreeHeight(id, childIdsOf(tx))

          if (parentDepth + 1 + movedSubtreeHeight > MAX_DEPARTMENT_DEPTH) {
            throw new ConflictError(depthExceededMessage())
          }
        }

        if (values.code) await assertCodeAvailable(tx, values.code, id)

        const updated = await tx.department.update({
          where: { id },
          data: values,
          select: DEPARTMENT_SELECT,
        })

        return toDto(updated)
      })
    },

    /** Soft delete. Refused while live children, positions or employees depend on the row. */
    async remove(id) {
      parseIdParam(id)
      const db = getDb()

      return db.$transaction(async (tx) => {
        await findLiveDepartment(tx, id)

        const childCount = await tx.department.count({
          where: { parentDepartmentId: id, deletedAt: null },
        })
        if (childCount > 0) {
          throw new ConflictError(
            'Department has child departments; move or delete them before deleting this department',
          )
        }

        const positionCount = await tx.position.count({ where: { departmentId: id } })
        if (positionCount > 0) {
          throw new ConflictError(
            'Department still has positions; reassign or remove them before deleting this department',
          )
        }

        const employeeCount = await tx.employee.count({ where: { departmentId: id } })
        if (employeeCount > 0) {
          throw new ConflictError(
            'Department still has employees; transfer them before deleting this department',
          )
        }

        const deleted = await tx.department.update({
          where: { id },
          data: { deletedAt: new Date(), isActive: false },
          select: DEPARTMENT_SELECT,
        })

        return toDto(deleted)
      })
    },
  }

  return api
}

export const departmentService = createDepartmentService()
