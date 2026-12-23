import { DEPARTMENT_TYPES as DEPARTMENT_TYPE_VALUES } from '../domain/enums.js'
import { validatePayload } from './common.js'

export const DEPARTMENT_TYPES = [...DEPARTMENT_TYPE_VALUES]

/**
 * Maximum department depth, from the approved schema design: `org_department` carries
 * "max depth 6 enforced in service". Depth counts the root as 1.
 */
export const MAX_DEPARTMENT_DEPTH = 6

export const DEPARTMENT_CREATE_RULES = {
  branchId: { type: 'uuid', required: true },
  parentDepartmentId: { type: 'uuid', nullable: true },
  code: { type: 'string', required: true, max: 32 },
  name: { type: 'string', required: true, max: 120 },
  departmentType: { type: 'enum', required: true, values: DEPARTMENT_TYPES },
  headEmployeeId: { type: 'uuid', nullable: true },
  costCenterCode: { type: 'string', max: 32, nullable: true },
  description: { type: 'string', max: 500, nullable: true },
  isActive: { type: 'boolean' },
}

export const DEPARTMENT_UPDATE_RULES = {
  branchId: { type: 'uuid' },
  parentDepartmentId: { type: 'uuid', nullable: true },
  code: { type: 'string', max: 32 },
  name: { type: 'string', max: 120 },
  departmentType: { type: 'enum', values: DEPARTMENT_TYPES },
  headEmployeeId: { type: 'uuid', nullable: true },
  costCenterCode: { type: 'string', max: 32, nullable: true },
  description: { type: 'string', max: 500, nullable: true },
  isActive: { type: 'boolean' },
}

export const DEPARTMENT_LIST_FILTERS = {
  branchId: { type: 'uuid' },
  parentDepartmentId: { type: 'uuid' },
  departmentType: { type: 'enum', values: DEPARTMENT_TYPES },
  isActive: { type: 'boolean' },
  q: { type: 'string', max: 120 },
}

export function validateDepartmentCreate(payload) {
  return validatePayload(payload, DEPARTMENT_CREATE_RULES)
}

export function validateDepartmentUpdate(payload) {
  return validatePayload(payload, DEPARTMENT_UPDATE_RULES, { partial: true })
}
