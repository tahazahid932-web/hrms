import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import * as prisma from '@prisma/client'
import {
  ACTOR_TYPES,
  AUDIT_ACTIONS,
  BRANCH_TYPES,
  CORRECTION_STATUSES,
  DEPARTMENT_TYPES,
  DOCUMENT_STATUSES,
  EMPLOYEE_CATEGORIES,
  GENDERS,
  HOLIDAY_TYPES,
  JOB_FAMILIES,
  LEAVE_APPLICATION_STATUSES,
  LOCATION_TYPES,
  MARITAL_STATUSES,
  MODULE_CODES,
  PERMISSION_ACTIONS,
} from '../src/domain/enums.js'

/**
 * `src/domain/enums.js` exists so the validation layer can be imported without the generated
 * Prisma client — the client's contract tests read those modules from a checkout that has never run
 * `prisma generate`. That is only safe while the catalogue and the schema say the same thing, so
 * this test pins every list to the enum the generated client exposes. A value added to
 * `prisma/schema.prisma` without a matching entry in the catalogue fails, and so does the reverse.
 */

const CATALOGUE = {
  ActorType: ACTOR_TYPES,
  AuditAction: AUDIT_ACTIONS,
  BranchType: BRANCH_TYPES,
  CorrectionStatus: CORRECTION_STATUSES,
  DepartmentType: DEPARTMENT_TYPES,
  DocumentStatus: DOCUMENT_STATUSES,
  EmployeeCategory: EMPLOYEE_CATEGORIES,
  Gender: GENDERS,
  HolidayType: HOLIDAY_TYPES,
  JobFamily: JOB_FAMILIES,
  LeaveApplicationStatus: LEAVE_APPLICATION_STATUSES,
  LocationType: LOCATION_TYPES,
  MaritalStatus: MARITAL_STATUSES,
  ModuleCode: MODULE_CODES,
  PermissionAction: PERMISSION_ACTIONS,
}

test('the enum catalogue matches the generated Prisma client value for value', () => {
  for (const [name, catalogue] of Object.entries(CATALOGUE)) {
    assert.ok(Array.isArray(catalogue) && Object.isFrozen(catalogue), `${name} must be a frozen list`)
    assert.deepEqual(
      [...catalogue],
      Object.values(prisma[name]),
      `${name} must match the schema, in schema order`,
    )
  }
})

test('no catalogued enum has been renamed away in the schema', async () => {
  const schema = await readFile(new URL('../prisma/schema.prisma', import.meta.url), 'utf8')
  const declared = [...schema.matchAll(/^enum (\w+) \{/gm)].map((match) => match[1])

  // A schema enum outside the catalogue is fine — only the enums validation reads are listed. The
  // opposite direction is not: an entry naming an enum the schema no longer declares is stale.
  for (const name of Object.keys(CATALOGUE)) {
    assert.ok(declared.includes(name), `${name} is catalogued but not declared in the schema`)
  }
})
