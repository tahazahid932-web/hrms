import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { validateCatalogue } from '../src/provisioning/catalogue.validation.js'
import { IMPLEMENTED_PERMISSIONS } from '../src/provisioning/permissionCatalogue.js'
import { SYSTEM_ROLES, SYSTEM_ROLE_CODE } from '../src/provisioning/roleCatalogue.js'

/**
 * M-10 — a role description must fit the column that stores it.
 *
 * The defect was a `HR_ADMIN` description of 306 characters against
 * `auth_role.description VARCHAR(300)`: the catalogue validated everything except the length, so the
 * failure surfaced only when provisioning reached the database. Three things are pinned here:
 *
 *   1. the limits used by the test come from `prisma/schema.prisma`, not from a number invented here;
 *   2. the validator rejects a description one character over that limit — the guard that was missing;
 *   3. every catalogue description fits, and the five roles and their permission counts are unchanged.
 */

const SCHEMA = readFileSync(path.join('prisma', 'schema.prisma'), 'utf8')

function descriptionLimit(model) {
  const block = SCHEMA.split(`model ${model} {`)[1]
  assert.ok(block, `model ${model} must exist in the schema`)
  const body = block.split('\n}')[0]
  const line = body.split('\n').find((row) => /^\s*description\s/.test(row))
  assert.ok(line, `${model}.description must exist`)
  const match = line.match(/@db\.VarChar\((\d+)\)/)
  assert.ok(match, `${model}.description must declare a bounded VarChar`)
  return Number(match[1])
}

const ROLE_LIMIT = descriptionLimit('Role')

test('the role description limit comes from the schema, and it is 300', () => {
  assert.equal(ROLE_LIMIT, 300, 'if this changes, re-measure every catalogue description')
  assert.equal(descriptionLimit('Permission'), 300, 'permissions share the limit')
})

test('every catalogue role description fits the column', () => {
  for (const role of SYSTEM_ROLES) {
    assert.ok(
      role.description.length <= ROLE_LIMIT,
      `${role.code} is ${role.description.length} characters, the column holds ${ROLE_LIMIT}`,
    )
    assert.ok(role.description.length > 0)
    assert.ok(role.description.endsWith('.'), `${role.code} description must be a sentence`)
  }
})

test('five roles, no EMPLOYEE system role, and the priorities the catalogue fixes', () => {
  assert.deepEqual(
    SYSTEM_ROLES.map((role) => role.code),
    ['SYSTEM_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'OPERATIONS_MANAGER', 'DEPARTMENT_MANAGER'],
  )
  assert.equal(Object.keys(SYSTEM_ROLE_CODE).length, 5)
  assert.equal(SYSTEM_ROLES.some((role) => role.code === 'EMPLOYEE'), false)
  assert.deepEqual(
    SYSTEM_ROLES.map((role) => [role.code, role.priority]),
    [
      ['SYSTEM_ADMIN', 900],
      ['HR_ADMIN', 700],
      ['HR_MANAGER', 600],
      ['OPERATIONS_MANAGER', 500],
      ['DEPARTMENT_MANAGER', 400],
    ],
  )
})

test('the permission mappings are the ones M-10 left untouched', () => {
  // M-10 changed one description and nothing else. These counts are the contract: a change here is
  // a change to authorisation, which needs its own decision.
  const counts = Object.fromEntries(
    SYSTEM_ROLES.map((role) => [role.code, role.permissions.length]),
  )
  assert.deepEqual(counts, {
    SYSTEM_ADMIN: 44,
    HR_ADMIN: 37,
    HR_MANAGER: 17,
    OPERATIONS_MANAGER: 12,
    DEPARTMENT_MANAGER: 13,
  })

  for (const role of SYSTEM_ROLES) {
    assert.equal(
      new Set(role.permissions).size,
      role.permissions.length,
      `${role.code} must not list a permission twice`,
    )
  }
})

test('the validator rejects a role description one character over the limit', () => {
  const base = SYSTEM_ROLES.find((role) => role.code === 'HR_ADMIN')

  assert.doesNotThrow(() =>
    validateCatalogue({
      permissions: IMPLEMENTED_PERMISSIONS,
      roles: [{ ...base, description: 'x'.repeat(ROLE_LIMIT) }],
    }),
  )

  assert.throws(
    () =>
      validateCatalogue({
        permissions: IMPLEMENTED_PERMISSIONS,
        roles: [{ ...base, description: 'x'.repeat(ROLE_LIMIT + 1) }],
      }),
    (error) => {
      assert.equal(error.name, 'CatalogueError')
      assert.match(error.message, /at most 300 characters/)
      return true
    },
  )
})

test('the whole shipped catalogue validates', () => {
  assert.doesNotThrow(() =>
    validateCatalogue({ permissions: IMPLEMENTED_PERMISSIONS, roles: SYSTEM_ROLES }),
  )
})
