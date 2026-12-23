import { ConflictError, NotFoundError } from '../utils/AppError.js'
import { parseIdParam } from '../validation/common.js'
import { getPrismaClient } from '../utils/prisma.js'
import {
  validateOrganisationCreate,
  validateOrganisationUpdate,
} from '../validation/organisation.validation.js'

/**
 * Organisation service.
 *
 * Systems Workforce holds exactly one active organisation, enforced by the partial unique
 * index `uq_core_organization_single_active`. The service checks the rule before writing so
 * the caller receives a clear conflict instead of a database error.
 *
 * `taxIdentifier` is ciphertext. It is never returned; responses carry `hasTaxIdentifier`
 * so a client can tell whether one is stored without seeing it.
 */
const ORGANISATION_SELECT = {
  id: true,
  legalName: true,
  displayName: true,
  registrationNumber: true,
  taxIdentifier: true,
  defaultCurrency: true,
  timezone: true,
  fiscalYearStartMonth: true,
  logoAttachmentId: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
}

function toDto(row) {
  if (row === null || row === undefined) return null

  return {
    id: row.id,
    legalName: row.legalName,
    displayName: row.displayName,
    registrationNumber: row.registrationNumber ?? null,
    hasTaxIdentifier: Boolean(row.taxIdentifier),
    defaultCurrency: row.defaultCurrency,
    timezone: row.timezone,
    fiscalYearStartMonth: row.fiscalYearStartMonth,
    logoAttachmentId: row.logoAttachmentId ?? null,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function createOrganisationService({ getDb = getPrismaClient } = {}) {
  async function assertAttachmentExists(tx, attachmentId) {
    const attachment = await tx.attachment.findUnique({
      where: { id: attachmentId },
      select: { id: true },
    })
    if (attachment === null || attachment === undefined) {
      throw new NotFoundError('Logo attachment not found')
    }
  }

  async function assertRegistrationNumberAvailable(tx, registrationNumber, excludeId = null) {
    if (registrationNumber === null || registrationNumber === undefined) return

    const existing = await tx.organization.findFirst({
      where: {
        registrationNumber,
        ...(excludeId === null ? {} : { id: { not: excludeId } }),
      },
      select: { id: true },
    })

    if (existing !== null && existing !== undefined) {
      throw new ConflictError(
        `Registration number "${registrationNumber}" is already used by another organisation`,
      )
    }
  }

  return {
    /** The single active organisation. */
    async getActive() {
      const db = getDb()
      const row = await db.organization.findFirst({
        where: { isActive: true },
        select: ORGANISATION_SELECT,
        orderBy: { createdAt: 'asc' },
      })

      if (row === null || row === undefined) {
        throw new NotFoundError('No active organisation is configured')
      }

      return toDto(row)
    },

    async getById(id) {
      // A malformed id is the caller's mistake, not a server fault: the driver would raise on the
      // query and the route would answer 500 where every other module answers 400.
      parseIdParam(id)
      const db = getDb()
      const row = await db.organization.findUnique({ where: { id }, select: ORGANISATION_SELECT })

      if (row === null || row === undefined) {
        throw new NotFoundError('Organisation not found')
      }

      return toDto(row)
    },

    async create(payload) {
      const values = validateOrganisationCreate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {
        const willBeActive = values.isActive ?? true

        if (willBeActive) {
          const activeCount = await tx.organization.count({ where: { isActive: true } })
          if (activeCount > 0) {
            throw new ConflictError(
              'An active organisation already exists; only one active organisation is permitted',
            )
          }
        }

        await assertRegistrationNumberAvailable(tx, values.registrationNumber)

        if (values.logoAttachmentId) {
          await assertAttachmentExists(tx, values.logoAttachmentId)
        }

        const created = await tx.organization.create({
          data: values,
          select: ORGANISATION_SELECT,
        })

        return toDto(created)
      })
    },

    async update(id, payload) {
      const values = validateOrganisationUpdate(payload)
      const db = getDb()

      return db.$transaction(async (tx) => {

        const existing = await tx.organization.findUnique({
          where: { id },
          select: { id: true, isActive: true },
        })

        if (existing === null || existing === undefined) {
          throw new NotFoundError('Organisation not found')
        }

        if (values.isActive === true && existing.isActive === false) {
          const otherActive = await tx.organization.count({
            where: { isActive: true, id: { not: id } },
          })
          if (otherActive > 0) {
            throw new ConflictError(
              'Another organisation is already active; only one active organisation is permitted',
            )
          }
        }

        await assertRegistrationNumberAvailable(tx, values.registrationNumber, id)

        if (values.logoAttachmentId) {
          await assertAttachmentExists(tx, values.logoAttachmentId)
        }

        const updated = await tx.organization.update({
          where: { id },
          data: values,
          select: ORGANISATION_SELECT,
        })

        return toDto(updated)
      })
    },
  }
}

export const organisationService = createOrganisationService()
