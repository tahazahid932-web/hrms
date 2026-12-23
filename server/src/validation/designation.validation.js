import { JOB_FAMILIES as JOB_FAMILY_VALUES } from '../domain/enums.js'
import { validatePayload } from './common.js'

export const JOB_FAMILIES = [...JOB_FAMILY_VALUES]

/**
 * A designation is a job title in the catalogue, not a headcount slot. No grading scale
 * is assumed: `gradeLevel` is validated only against the `smallint` column domain.
 */
export const DESIGNATION_CREATE_RULES = {
  code: { type: 'string', required: true, max: 32 },
  title: { type: 'string', required: true, max: 120 },
  gradeLevel: { type: 'integer', required: true, min: -32768, max: 32767 },
  jobFamily: { type: 'enum', required: true, values: JOB_FAMILIES },
  isManagerial: { type: 'boolean' },
  description: { type: 'string', max: 500, nullable: true },
  isActive: { type: 'boolean' },
}

export const DESIGNATION_UPDATE_RULES = {
  code: { type: 'string', max: 32 },
  title: { type: 'string', max: 120 },
  gradeLevel: { type: 'integer', min: -32768, max: 32767 },
  jobFamily: { type: 'enum', values: JOB_FAMILIES },
  isManagerial: { type: 'boolean' },
  description: { type: 'string', max: 500, nullable: true },
  isActive: { type: 'boolean' },
}

export const DESIGNATION_LIST_FILTERS = {
  jobFamily: { type: 'enum', values: JOB_FAMILIES },
  gradeLevel: { type: 'integer', min: -32768, max: 32767 },
  isManagerial: { type: 'boolean' },
  isActive: { type: 'boolean' },
  q: { type: 'string', max: 120 },
}

export function validateDesignationCreate(payload) {
  return validatePayload(payload, DESIGNATION_CREATE_RULES)
}

export function validateDesignationUpdate(payload) {
  return validatePayload(payload, DESIGNATION_UPDATE_RULES, { partial: true })
}
