import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { canAccessEmployee } from '../../src/authorization/employeeScope.js'
import {
  IMPLEMENTED_PERMISSIONS,
  PERMISSION,
} from '../../src/provisioning/permissionCatalogue.js'
import { provisionRbac } from '../../src/provisioning/rbacProvisioning.service.js'
import { SYSTEM_ROLES, SYSTEM_ROLE_CODES, SYSTEM_ROLE_PERMISSIONS } from '../../src/provisioning/roleCatalogue.js'
import { createAuthorizationService } from '../../src/services/authorization.service.js'
import {
  count,
  lockDatabase,
  one,
  seedGraph,
  unlockDatabase,
} from './harness.js'
import { connectionString, integrationEnabled, integrationTest } from './support.js'

/**
 * Scenarios 3 and 8 of `DATABASE_READINESS.md` §7, plus guarantee 6.
 *
 * Scenario 3 — the five system roles, provisioned by the real `provisionRbac` and read back by the
 * real authorization resolver, must grant exactly the permission codes the catalogue declares.
 * Scenario 8 — a `SELF` grant must reach the principal's own employee row and no other.
 * Guarantee 6 — a second schedule assignment that overlaps an open one must be refused.
 *
 * Every call below crosses real joins: `auth_role` → `auth_role_permission` → `auth_permission`,
 * `auth_user_role_assignment` → scopes, and `hr_employee` → branch/department. Nothing is mocked.
 */

let sql
let prisma
let authorization

before(async () => {
  if (!integrationEnabled) return

  sql = new pg.Client({ connectionString: connectionString() })
  await sql.connect()
  await lockDatabase(sql)
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: connectionString() }) })
  authorization = createAuthorizationService({ getDb: () => prisma })
})

after(async () => {
  if (prisma) await prisma.$disconnect()
  if (sql) {
    await unlockDatabase(sql).catch(() => {})
    await sql.end()
  }
})

const assign = (userId, roleId, scope = `'GLOBAL'`) =>
  sql.query(
    `INSERT INTO auth_user_role_assignment (id, user_id, role_id, scope_type, effective_from, updated_at)
     VALUES (gen_random_uuid(), $1, $2, ${scope}, now(), now())`,
    [userId, roleId],
  )

// 3 ----------------------------------------------------------------------------------------------
integrationTest('3a. M-10 fixed: provisionRbac seeds the whole catalogue against the real schema', async () => {
  await seedGraph(sql)

  const first = await provisionRbac({ db: prisma })

  assert.deepEqual(first.roles.existing, [], 'nothing exists before the first run')
  assert.deepEqual(
    first.roles.created.sort(),
    [...SYSTEM_ROLE_CODES].sort(),
    'exactly the five system roles must be created',
  )
  assert.equal(first.permissions.created.length, IMPLEMENTED_PERMISSIONS.length)
  assert.equal(first.warnings.length, 0, 'a fresh catalogue must produce no drift warnings')

  assert.equal(
    await count(sql, 'auth_role', `WHERE is_system = true`),
    5,
    'exactly five system roles — the EMPLOYEE row the fixture creates is not one of them',
  )
  assert.equal(
    await count(sql, 'auth_permission'),
    IMPLEMENTED_PERMISSIONS.length,
    'every implemented permission, once',
  )

  // The descriptions must be stored verbatim — the column is VARCHAR(300) and the catalogue is the
  // authority. `one` reads the row the database actually holds, not the object that was written.
  for (const spec of SYSTEM_ROLES) {
    const stored = await one(
      sql,
      `SELECT code, name, description, priority, is_system, is_active FROM auth_role WHERE code = $1`,
      [spec.code],
    )
    assert.ok(stored, `${spec.code} must exist`)
    assert.equal(stored.description, spec.description, `${spec.code} description must be stored verbatim`)
    assert.equal(stored.name, spec.name)
    assert.equal(stored.priority, spec.priority)
    assert.equal(stored.is_system, true)
    assert.equal(stored.is_active, true)
  }

  // Every role must hold exactly the mappings the catalogue declares — compared as sets, so a
  // missing mapping and an extra one both fail. Both sides are sorted here: the server's collation
  // ignores punctuation, so an `ORDER BY` on the database side ranks `leave_accrual.execute` before
  // `leave.read`, while JavaScript ranks `leave.read` first.
  for (const spec of SYSTEM_ROLES) {
    const { rows } = await sql.query(
      `SELECT p.code
         FROM auth_role_permission rp
         JOIN auth_role r ON r.id = rp.role_id
         JOIN auth_permission p ON p.id = rp.permission_id
        WHERE r.code = $1`,
      [spec.code],
    )
    assert.deepEqual(
      rows.map((row) => row.code).sort(),
      [...spec.permissions].sort(),
      `${spec.code} must hold exactly its catalogue permissions`,
    )
  }
})

integrationTest('3a-ii. a second provisioning run is a no-op: same rows, no duplicates', async () => {
  const before = {
    roles: await count(sql, 'auth_role'),
    permissions: await count(sql, 'auth_permission'),
    mappings: await count(sql, 'auth_role_permission'),
    roleIds: (await sql.query(`SELECT code, id FROM auth_role ORDER BY code`)).rows,
  }

  const second = await provisionRbac({ db: prisma })

  assert.deepEqual(second.roles.created, [], 'nothing to create on a rerun')
  assert.deepEqual(second.permissions.created, [])
  assert.deepEqual(second.mappings.created, [])
  assert.deepEqual(second.warnings, [], 'a rerun must not warn about drift it just wrote')

  assert.equal(await count(sql, 'auth_role'), before.roles)
  assert.equal(await count(sql, 'auth_permission'), before.permissions)
  assert.equal(await count(sql, 'auth_role_permission'), before.mappings)
  assert.deepEqual(
    (await sql.query(`SELECT code, id FROM auth_role ORDER BY code`)).rows,
    before.roleIds,
    'a rerun must reuse the existing rows, not replace them',
  )

  const duplicates = await one(
    sql,
    `SELECT count(*)::int AS n FROM (
       SELECT role_id, permission_id FROM auth_role_permission
        GROUP BY role_id, permission_id HAVING count(*) > 1
     ) d`,
  )
  assert.equal(duplicates.n, 0, 'no duplicate role/permission pair may exist')
})

integrationTest('3a-iii. every role description fits the column the schema actually declares', async () => {
  const column = await one(
    sql,
    `SELECT character_maximum_length AS max
       FROM information_schema.columns
      WHERE table_name = 'auth_role' AND column_name = 'description'`,
  )
  assert.ok(column?.max > 0, 'auth_role.description must be a bounded varchar')

  const roles = await sql.query(
    `SELECT code, length(description) AS len FROM auth_role WHERE is_system = true ORDER BY code`,
  )
  assert.equal(roles.rows.length, 5)
  for (const row of roles.rows) {
    assert.ok(
      row.len <= column.max,
      `${row.code} description is ${row.len} characters, column holds ${column.max}`,
    )
  }

  for (const spec of SYSTEM_ROLES) {
    assert.ok(
      spec.description.length <= column.max,
      `${spec.code} catalogue description is ${spec.description.length}, column holds ${column.max}`,
    )
  }
})

integrationTest('3b. each system role resolves to exactly the permissions the catalogue declares', async () => {
  const graph = await seedGraph(sql)

  // Provisioned by the real service, not hand-seeded: since M-10 is fixed the catalogue can be
  // written to the real schema, so what follows verifies the resolver against rows the product
  // created itself.
  await provisionRbac({ db: prisma })

  for (const roleCode of SYSTEM_ROLE_CODES) {
    const role = await one(sql, `SELECT id FROM auth_role WHERE code = $1`, [roleCode])

    const user = await one(
      sql,
      `INSERT INTO auth_user (id, email, username, password_hash, account_type, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'x', 'SYSTEM_ADMIN', now()) RETURNING id`,
      [`${roleCode.toLowerCase()}@example.test`, roleCode.toLowerCase()],
    )
    await assign(user.id, role.id)

    const granted = [...(await authorization.loadPermissionMap(user.id)).keys()].sort()
    assert.deepEqual(
      granted,
      SYSTEM_ROLE_PERMISSIONS[roleCode],
      `${roleCode} must resolve to the catalogue's permission set`,
    )

    const foreign = SYSTEM_ROLE_CODES.filter((code) => code !== roleCode)
      .flatMap((code) => SYSTEM_ROLE_PERMISSIONS[code])
      .find((code) => SYSTEM_ROLE_PERMISSIONS[roleCode].includes(code) === false)

    if (foreign !== undefined) {
      assert.equal(
        await authorization.hasPermission(user.id, foreign),
        false,
        `${roleCode} must not hold ${foreign}`,
      )
    }
  }

  assert.equal(
    await count(sql, 'auth_role', 'WHERE code = ANY($1)', [[...SYSTEM_ROLE_CODES]]),
    SYSTEM_ROLE_CODES.length,
  )
  assert.equal(
    (await authorization.loadPermissionMap(graph.userId)).size,
    0,
    'the graph user holds no grant and must resolve to nothing',
  )
})

// 8 ----------------------------------------------------------------------------------------------
integrationTest('8. a SELF grant reaches the principal’s own employee row and no other', async () => {
  const graph = await seedGraph(sql)

  const role = await one(
    sql,
    `INSERT INTO auth_role (id, code, name, updated_at)
     VALUES (gen_random_uuid(), 'SELF_SERVICE', 'Self service', now()) RETURNING id`,
  )
  const permission = await one(
    sql,
    `INSERT INTO auth_permission (id, code, module, resource, action, updated_at)
     VALUES (gen_random_uuid(), $1, 'HR', 'employee', 'READ', now()) RETURNING id`,
    [PERMISSION.EMPLOYEE.read],
  )
  await sql.query(
    `INSERT INTO auth_role_permission (id, role_id, permission_id)
     VALUES (gen_random_uuid(), $1, $2)`,
    [role.id, permission.id],
  )
  await assign(graph.otherUserId, role.id, `'SELF'`)

  const call = (userId, employee) =>
    canAccessEmployee(authorization, {
      userId,
      permission: PERMISSION.EMPLOYEE.read,
      employee,
      db: prisma,
    })

  assert.equal(
    await call(graph.otherUserId, { id: graph.otherEmployeeId, userId: graph.otherUserId, branchId: graph.branchId, departmentId: graph.departmentId }),
    true,
    'the principal may reach its own employee record',
  )
  assert.equal(
    await call(graph.otherUserId, { id: graph.employeeId, userId: graph.userId, branchId: graph.branchId, departmentId: graph.departmentId }),
    false,
    'a SELF grant must not reach another employee, even in the same branch and department',
  )
  assert.equal(
    await call(graph.userId, { id: graph.employeeId, userId: graph.userId, branchId: graph.branchId, departmentId: graph.departmentId }),
    false,
    'a principal with no grant reaches nothing',
  )

  // Same denial through the resolver the ESS screens use, not just the helper.
  const scopes = await authorization.permissionScopes(graph.otherUserId, PERMISSION.EMPLOYEE.read)
  assert.equal(scopes.granted, true)
  assert.deepEqual(scopes.scopes.map((scope) => scope.type), ['SELF'])

  const nobody = await authorization.permissionScopes(graph.userId, PERMISSION.EMPLOYEE.read)
  assert.equal(nobody.granted, false)

  assert.equal(await count(sql, 'auth_role_permission'), 1)
})

// guarantee 6 ------------------------------------------------------------------------------------
integrationTest('6. one schedule assignment per employee at a time', async () => {
  const graph = await seedGraph(sql)

  const schedule = await one(
    sql,
    `INSERT INTO att_work_schedule (id, code, name, updated_at)
     VALUES (gen_random_uuid(), 'WS-1', 'General', now()) RETURNING id`,
  )

  const assignSchedule = (from, to) =>
    sql.query(
      `INSERT INTO att_schedule_assignment
         (id, employee_id, work_schedule_id, effective_from, effective_to, assigned_by_user_id, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`,
      [graph.employeeId, schedule.id, from, to, graph.userId],
    )

  await assignSchedule('2026-01-01', null)
  await assert.rejects(
    () => assignSchedule('2026-06-01', null),
    (error) => error.code === '23P01',
    'ex_att_schedule_assignment_no_overlap must refuse a second open assignment',
  )

  // Closing the first assignment makes room for the next one.
  await sql.query(
    `UPDATE att_schedule_assignment SET effective_to = '2026-05-31' WHERE employee_id = $1`,
    [graph.employeeId],
  )
  await assignSchedule('2026-06-01', null)
  assert.equal(await count(sql, 'att_schedule_assignment'), 2)
})
