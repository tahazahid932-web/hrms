import { ValidationError } from '../utils/AppError.js'
import { validatePayload } from './common.js'

/**
 * Organisation is a single-row resource. Field limits come from `core_organization`.
 *
 * `taxIdentifier` is deliberately absent: the column holds AES-256-GCM ciphertext and no
 * encryption service exists yet, so accepting plaintext would either store a secret in the
 * clear or store a value nobody can read. Requests that try to set it are rejected with an
 * explanation rather than silently ignored.
 */
const ORGANISATION_FIELDS = {
  legalName: { type: 'string', max: 200 },
  displayName: { type: 'string', max: 120 },
  registrationNumber: { type: 'string', max: 64, nullable: true },
  defaultCurrency: { type: 'currency' },
  timezone: { type: 'string', max: 64 },
  fiscalYearStartMonth: { type: 'month' },
  logoAttachmentId: { type: 'uuid', nullable: true },
  isActive: { type: 'boolean' },
}

export const ORGANISATION_CREATE_RULES = {
  ...ORGANISATION_FIELDS,
  legalName: { ...ORGANISATION_FIELDS.legalName, required: true },
  displayName: { ...ORGANISATION_FIELDS.displayName, required: true },
  defaultCurrency: { ...ORGANISATION_FIELDS.defaultCurrency, required: true },
  timezone: { ...ORGANISATION_FIELDS.timezone, required: true },
  fiscalYearStartMonth: { ...ORGANISATION_FIELDS.fiscalYearStartMonth, required: true },
}

export const ORGANISATION_UPDATE_RULES = ORGANISATION_FIELDS

function rejectEncryptedFields(payload) {
  if (payload !== null && typeof payload === 'object' && Object.hasOwn(payload, 'taxIdentifier')) {
    throw new ValidationError('Validation failed', [
      {
        field: 'taxIdentifier',
        message:
          'cannot be written through this API until the application-layer encryption service exists',
      },
    ])
  }
}

export function validateOrganisationCreate(payload) {
  rejectEncryptedFields(payload)
  return validatePayload(payload, ORGANISATION_CREATE_RULES)
}

export function validateOrganisationUpdate(payload) {
  rejectEncryptedFields(payload)
  return validatePayload(payload, ORGANISATION_UPDATE_RULES, { partial: true })
}
