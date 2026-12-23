import { ConflictError, NotFoundError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { parseIdParam, parseListQuery } from '../validation/common.js'
import {
  LOCATION_LIST_FILTERS,
  validateLocationCreate,
  validateLocationUpdate,
} from '../validation/location.validation.js'
import { assertNoCycle } from './hierarchy.js'
import { buildPagination, searchFilter, toNumberOrNull } from './query.js'

/**
 * Location service.
 *
 * Locations form one tree shared by facilities, attendance and bookings. The hierarchy is
 * an adjacency list, so the service guards against self-parenting and cycles. The approved
 * design sets no depth limit for locations; only departments have one.
 *
 * Locations are soft-deleted through `deleted_at`, and only when no live child location and
 * no branch address depend on them.
 */
const LOCATION_SELECT = {
  id: true,
  code: true,
  name: true,
  locationType: true,
  parentLocationId: true,
  branchId: true,
  floorNumber: true,
  capacity: true,
  isBookable: true,
  addressLine1: true,
  addressLine2: true,
  city: true,
  state: true,
  postalCode: true,
  country: true,
  latitude: true,
  longitude: true,
  isActive: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
}

function toDto(row) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    locationType: row.locationType,
    parentLocationId: row.parentLocationId ?? null,
    branchId: row.branchId ?? null,
    floorNumber: row.floorNumber ?? null,
    capacity: row.capacity ?? null,
    isBookable: row.isBookable,
    addressLine1: row.addressLine1 ?? null,
    addressLine2: row.addressLine2 ?? null,
    city: row.city ?? null,
    state: row.state ?? null,
    postalCode: row.postalCode ?? null,
    country: row.country ?? null,
    latitude: toNumberOrNull(row.latitude),
    longitude: toNumberOrNull(row.longitude),
    isActive: row.isActive,
    deletedAt: row.deletedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function createLocationService({ getDb = getPrismaClient } = {}) {
  function parentIdOf(tx) {
    return async (nodeId) => {
      const row = await tx.location.findUnique({
        where: { id: nodeId },
        select: { parentLocationId: true },
      })
      return row?.parentLocationId ?? null
    }
  }

  async function findLiveLocation(tx, id, label = 'Location') {
    const row = await tx.location.findUnique({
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

  async function assertCodeAvailable(tx, code, excludeId = null) {
    const existing = await tx.location.findFirst({
      where: { code, ...(excludeId === null ? {} : { id: { not: excludeId } }) },
      select: { id: true },
    })
    if (existing !== null && existing !== undefined) {
      throw new ConflictError(`Location code "${code}" is already in use`)
    }
  }

  const api = {
    async list(query = {}) {
      const db = getDb()
      const { page, pageSize, skip, take, filters } = parseListQuery(query, {
        filters: LOCATION_LIST_FILTERS,
      })

      const where = { deletedAt: null }
      if (filters.locationType) where.locationType = filters.locationType
      if (filters.branchId) where.branchId = filters.branchId
      if (filters.parentLocationId) where.parentLocationId = filters.parentLocationId
      if (filters.isActive !== undefined) where.isActive = filters.isActive

      const search = searchFilter(filters.q, ['code', 'name'])
      if (search) where.OR = search.OR

      const [rows, total] = await Promise.all([
        db.location.findMany({ where, select: LOCATION_SELECT, orderBy: { code: 'asc' }, skip, take }),
        db.location.count({ where }),
      ])

      return { data: rows.map(toDto), pagination: buildPagination({ page, pageSize }, total) }
    },

    async getById(id) {
      parseIdParam(id)
      const db = getDb()
      const row = await db.location.findUnique({ where: { id }, select: LOCATION_SELECT })

      if (row === null || row === undefined || row.deletedAt !== null) {
        throw new NotFoundError('Location not found')
      }

      return toDto(row)
    },

    /** Direct children of a location. */
    async listChildren(id, query = {}) {
      parseIdParam(id)
      const db = getDb()
      await findLiveLocation(db, id)

      const merged = { ...query, parentLocationId: id }
      return api.list(merged)
    },

    /** Parent of a location, or `null` when it is a root. */
    async getParent(id) {
      parseIdParam(id)
      const db = getDb()
      const row = await db.location.findUnique({
        where: { id },
        select: { parentLocationId: true },
      })

      if (row === null || row === undefined) {
        throw new NotFoundError('Location not found')
      }

      if (row.parentLocationId === null || row.parentLocationId === undefined) return null

      const parent = await db.location.findUnique({
        where: { id: row.parentLocationId },
        select: LOCATION_SELECT,
      })

      if (parent === null || parent === undefined || parent.deletedAt !== null) return null

      return toDto(parent)
    },

    async create(payload) {
      const values = validateLocationCreate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {

        if (values.branchId) await assertBranchExists(tx, values.branchId)
        if (values.parentLocationId) {
          await findLiveLocation(tx, values.parentLocationId, 'Parent location')
        }
        await assertCodeAvailable(tx, values.code)

        const created = await tx.location.create({ data: values, select: LOCATION_SELECT })
        return toDto(created)
      })
    },

    async update(id, payload) {
      parseIdParam(id)
      const values = validateLocationUpdate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {

        await findLiveLocation(tx, id)

        if (values.branchId) await assertBranchExists(tx, values.branchId)

        if (Object.hasOwn(values, 'parentLocationId') && values.parentLocationId !== null) {
          if (values.parentLocationId === id) {
            throw new ConflictError('A location cannot be its own parent')
          }
          await findLiveLocation(tx, values.parentLocationId, 'Parent location')
          await assertNoCycle(id, values.parentLocationId, parentIdOf(tx), 'Location')
        }

        if (values.code) await assertCodeAvailable(tx, values.code, id)

        const updated = await tx.location.update({
          where: { id },
          data: values,
          select: LOCATION_SELECT,
        })

        return toDto(updated)
      })
    },

    /** Soft delete. Refused while live children or a branch address depend on the row. */
    async remove(id) {
      parseIdParam(id)
      const db = getDb()

      return db.$transaction(async (tx) => {
        await findLiveLocation(tx, id)

        const childCount = await tx.location.count({
          where: { parentLocationId: id, deletedAt: null },
        })
        if (childCount > 0) {
          throw new ConflictError(
            'Location has child locations; move or delete them before deleting this location',
          )
        }

        const branchAddressCount = await tx.branch.count({ where: { addressLocationId: id } })
        if (branchAddressCount > 0) {
          throw new ConflictError(
            'Location is the registered address of a branch; reassign the branch first',
          )
        }

        const deleted = await tx.location.update({
          where: { id },
          data: { deletedAt: new Date(), isActive: false },
          select: LOCATION_SELECT,
        })

        return toDto(deleted)
      })
    },
  }

  return api
}

export const locationService = createLocationService()
