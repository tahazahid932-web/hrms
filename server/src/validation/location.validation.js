import { LOCATION_TYPES as LOCATION_TYPE_VALUES } from '../domain/enums.js'
import { validatePayload } from './common.js'

export const LOCATION_TYPES = [...LOCATION_TYPE_VALUES]

/**
 * Limits follow `core_location`. `latitude`/`longitude` use the geographic domain of a
 * coordinate pair; the column precision is numeric(9,6). No hierarchy depth limit is
 * applied: the approved design defines one for departments only.
 */
export const LOCATION_CREATE_RULES = {
  code: { type: 'string', required: true, max: 32 },
  name: { type: 'string', required: true, max: 120 },
  locationType: { type: 'enum', required: true, values: LOCATION_TYPES },
  parentLocationId: { type: 'uuid', nullable: true },
  branchId: { type: 'uuid', nullable: true },
  floorNumber: { type: 'integer', min: -32768, max: 32767, nullable: true },
  capacity: { type: 'integer', min: 0, nullable: true },
  isBookable: { type: 'boolean' },
  addressLine1: { type: 'string', max: 200, nullable: true },
  addressLine2: { type: 'string', max: 200, nullable: true },
  city: { type: 'string', max: 80, nullable: true },
  state: { type: 'string', max: 80, nullable: true },
  postalCode: { type: 'string', max: 20, nullable: true },
  country: { type: 'string', max: 80, nullable: true },
  latitude: { type: 'number', min: -90, max: 90, nullable: true },
  longitude: { type: 'number', min: -180, max: 180, nullable: true },
  isActive: { type: 'boolean' },
}

export const LOCATION_UPDATE_RULES = {
  code: { type: 'string', max: 32 },
  name: { type: 'string', max: 120 },
  locationType: { type: 'enum', values: LOCATION_TYPES },
  parentLocationId: { type: 'uuid', nullable: true },
  branchId: { type: 'uuid', nullable: true },
  floorNumber: { type: 'integer', min: -32768, max: 32767, nullable: true },
  capacity: { type: 'integer', min: 0, nullable: true },
  isBookable: { type: 'boolean' },
  addressLine1: { type: 'string', max: 200, nullable: true },
  addressLine2: { type: 'string', max: 200, nullable: true },
  city: { type: 'string', max: 80, nullable: true },
  state: { type: 'string', max: 80, nullable: true },
  postalCode: { type: 'string', max: 20, nullable: true },
  country: { type: 'string', max: 80, nullable: true },
  latitude: { type: 'number', min: -90, max: 90, nullable: true },
  longitude: { type: 'number', min: -180, max: 180, nullable: true },
  isActive: { type: 'boolean' },
}

export const LOCATION_LIST_FILTERS = {
  locationType: { type: 'enum', values: LOCATION_TYPES },
  branchId: { type: 'uuid' },
  parentLocationId: { type: 'uuid' },
  isActive: { type: 'boolean' },
  q: { type: 'string', max: 120 },
}

export function validateLocationCreate(payload) {
  return validatePayload(payload, LOCATION_CREATE_RULES)
}

export function validateLocationUpdate(payload) {
  return validatePayload(payload, LOCATION_UPDATE_RULES, { partial: true })
}
