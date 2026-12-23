import { BRANCH_TYPES as BRANCH_TYPE_VALUES } from '../domain/enums.js'
import { validatePayload } from './common.js'

export const BRANCH_TYPES = [...BRANCH_TYPE_VALUES]

export const BRANCH_CREATE_RULES = {
  organizationId: { type: 'uuid', required: true },
  code: { type: 'string', required: true, max: 24 },
  name: { type: 'string', required: true, max: 120 },
  branchType: { type: 'enum', required: true, values: BRANCH_TYPES },
  addressLocationId: { type: 'uuid', nullable: true },
  timezone: { type: 'string', max: 64, nullable: true },
  costCenterCode: { type: 'string', max: 32, nullable: true },
  isActive: { type: 'boolean' },
}

export const BRANCH_UPDATE_RULES = {
  organizationId: { type: 'uuid' },
  code: { type: 'string', max: 24 },
  name: { type: 'string', max: 120 },
  branchType: { type: 'enum', values: BRANCH_TYPES },
  addressLocationId: { type: 'uuid', nullable: true },
  timezone: { type: 'string', max: 64, nullable: true },
  costCenterCode: { type: 'string', max: 32, nullable: true },
  isActive: { type: 'boolean' },
}

export const BRANCH_LIST_FILTERS = {
  organizationId: { type: 'uuid' },
  branchType: { type: 'enum', values: BRANCH_TYPES },
  isActive: { type: 'boolean' },
  q: { type: 'string', max: 120 },
}

export function validateBranchCreate(payload) {
  return validatePayload(payload, BRANCH_CREATE_RULES)
}

export function validateBranchUpdate(payload) {
  return validatePayload(payload, BRANCH_UPDATE_RULES, { partial: true })
}
