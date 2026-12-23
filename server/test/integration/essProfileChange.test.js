import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { createAuthorizationService } from '../../src/services/authorization.service.js'
import { createEssProfileChangeService } from '../../src/services/essProfileChange.service.js'
import { count, lockDatabase, one, seedGraph, unlockDatabase } from './harness.js'
import { connectionString, integrationEnabled, integrationTest } from './support.js'

/**
 * Scenario 9 of `DATABASE_READINESS.md` §7: an employee applies to change their own profile, and HR
 * decides.
 *
 * The point of the feature is that nothing moves until a decision is recorded. So every test below
 * checks the live employee row before and after the decision, not just the request row: a submission
 * that writes early, an approval that overwrites a newer value, or a rejection that leaks a change are
 * all invisible if you only read `ess_profile_change_request`.
 */

const HOME_PHONE = '+92 300 1112223'
const NEW_PHONE = '+92 301 9998887'

let sql
let prisma
let profile
let graph
let reviewer

before(async () => {
  if (!integrationEnabled) return

  sql = new pg.Client({ connectionString: connectionString() })
  await sql.connect()
  await lockDatabase(sql)
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: connectionString() }) })
  const authorization = createAuthorizationService({ getDb: () => prisma })
  profile = createEssProfileChangeService({ getDb: () => prisma, authorization })
})

after(async () => {
  if (prisma) await prisma.$disconnect()
  if (sql) {
    await unlockDatabase(sql).catch(() => {})
    await sql.end()
  }
})

/** Grants a permission at GLOBAL scope so the reviewer is in scope for every employee. */
async function grant(userId, code) {
  const [resource, action] = code.split('.')
  const role = await one(
    sql,
    `INSERT INTO auth_role (id, code, name, updated_at)
     VALUES (gen_random_uuid(), $1, $1, now()) RETURNING id`,
    [`ROLE_${userId.slice(0, 8).toUpperCase()}`],
  )
  const existing = await one(sql, `SELECT id FROM auth_permission WHERE code = $1`, [code])
  const permission =
    existing ??
    (await one(
      sql,
      `INSERT INTO auth_permission (id, code, module, resource, action, updated_at)
       VALUES (gen_random_uuid(), $1, 'HR', $2, $3, now()) RETURNING id`,
      [code, resource, action.toUpperCase()],
    ))
  await sql.query(
    `INSERT INTO auth_role_permission (id, role_id, permission_id) VALUES (gen_random_uuid(), $1, $2)`,
    [role.id, permission.id],
  )
  await sql.query(
    `INSERT INTO auth_user_role_assignment (id, user_id, role_id, scope_type, effective_from, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'GLOBAL', now(), now())`,
    [userId, role.id],
  )
}

async function seedProfile({ withAddress = true } = {}) {
  graph = await seedGraph(sql)
  await sql.query(`UPDATE hr_employee SET personal_phone = $2 WHERE id = $1`, [graph.employeeId, HOME_PHONE])

  if (withAddress === true) {
    await sql.query(
      `INSERT INTO hr_employee_address
         (id, employee_id, address_type, address_line1, city, country, is_primary, updated_at)
       VALUES (gen_random_uuid(), $1, 'CURRENT', '12 Mall Road', 'Lahore', 'Pakistan', true, now())`,
      [graph.employeeId],
    )
  }

  reviewer = { id: graph.otherUserId }
  await grant(graph.otherUserId, 'employee.update')

  return {
    employee: { id: graph.employeeId },
    user: { id: graph.userId },
  }
}

const employeePhone = async () =>
  (await one(sql, `SELECT personal_phone FROM hr_employee WHERE id = $1`, [graph.employeeId])).personal_phone

const requestRow = async (id) =>
  one(
    sql,
    `SELECT status, field_key, current_value, proposed_value, decided_by_user_id, applied_at
       FROM ess_profile_change_request WHERE id = $1`,
    [id],
  )

const submitPhoneChange = (employee, user, proposedValue = NEW_PHONE) =>
  profile.submit({
    employee,
    user,
    payload: {
      fieldKey: 'PERSONAL_PHONE',
      proposedValue,
      reason: 'New mobile number after changing provider',
    },
  })

integrationTest('9. an approved change updates the employee exactly once and after the decision', async () => {
  const { employee, user } = await seedProfile()

  const created = await submitPhoneChange(employee, user)
  assert.equal(created.status, 'PENDING')

  assert.equal(await employeePhone(), HOME_PHONE, 'submission writes nothing to the employee row')

  const stored = await requestRow(created.id)
  assert.equal(stored.current_value, HOME_PHONE, 'the request stores the value it was raised against')

  const approved = await profile.approve({ user: reviewer, id: created.id, payload: { comment: 'Verified by phone' } })
  assert.equal(approved.status, 'APPROVED')

  assert.equal(await employeePhone(), NEW_PHONE, 'approval applies the value to the employee row')

  const decided = await requestRow(created.id)
  assert.equal(decided.decided_by_user_id, graph.otherUserId)
  assert.notEqual(decided.applied_at, null, 'the applied timestamp records that the row was written')

  assert.equal(
    await count(sql, 'core_audit_log', `WHERE entity_id = $1 AND action = 'APPROVE'`, [created.id]),
    1,
    'one approval audit row',
  )
})

integrationTest('9b. a rejected change leaves the employee untouched', async () => {
  const { employee, user } = await seedProfile()
  const created = await submitPhoneChange(employee, user)

  const rejected = await profile.reject({
    user: reviewer,
    id: created.id,
    payload: { comment: 'Please raise this through the HR desk' },
  })
  assert.equal(rejected.status, 'REJECTED')

  assert.equal(await employeePhone(), HOME_PHONE, 'rejection applies nothing')
  const decided = await requestRow(created.id)
  assert.equal(decided.applied_at, null, 'a rejected request is never marked applied')
})

integrationTest('9c. the employee cannot decide their own request, even holding employee.update', async () => {
  const { employee, user } = await seedProfile()
  await grant(graph.userId, 'employee.update')

  const created = await submitPhoneChange(employee, user)

  await assert.rejects(
    () => profile.approve({ user, id: created.id, payload: {} }),
    (error) => error.name === 'ForbiddenError',
    'self-approval is refused even with the permission',
  )

  assert.equal(await employeePhone(), HOME_PHONE)
  assert.equal((await requestRow(created.id)).status, 'PENDING', 'the request stays pending')
})

integrationTest('9d. a reviewer without employee.update is refused', async () => {
  const { employee, user } = await seedProfile()
  const created = await submitPhoneChange(employee, user)

  const stranger = await one(
    sql,
    `INSERT INTO auth_user (id, email, username, password_hash, account_type, is_active, updated_at)
     VALUES (gen_random_uuid(), 'stranger@example.test', 'stranger', 'x', 'EMPLOYEE', true, now())
     RETURNING id`,
  )

  await assert.rejects(
    () => profile.approve({ user: { id: stranger.id }, id: created.id, payload: {} }),
    (error) => error.name === 'ForbiddenError',
  )

  assert.equal(await employeePhone(), HOME_PHONE)
})

integrationTest('9e. a request whose field moved in the meantime is refused, not overwritten', async () => {
  const { employee, user } = await seedProfile()
  const created = await submitPhoneChange(employee, user)

  // HR corrects the same field while the request waits: the employee's snapshot is now stale.
  await sql.query(`UPDATE hr_employee SET personal_phone = $2 WHERE id = $1`, [
    graph.employeeId,
    '+92 302 5554443',
  ])

  await assert.rejects(
    () => profile.approve({ user: reviewer, id: created.id, payload: {} }),
    (error) => error.name === 'ConflictError',
    'a stale snapshot is a conflict, not an instruction to overwrite',
  )

  assert.equal(await employeePhone(), '+92 302 5554443', 'the newer HR value survives')
  assert.equal((await requestRow(created.id)).status, 'PENDING', 'and the request stays open for review')
})

integrationTest('9f. a second pending request for the same field is refused', async () => {
  const { employee, user } = await seedProfile()
  const created = await submitPhoneChange(employee, user)

  await assert.rejects(
    () => submitPhoneChange(employee, user, '+92 303 7776665'),
    (error) => {
      assert.equal(error.name, 'ConflictError')
      assert.equal(error.details?.requestId, created.id, 'the refusal names the request already open')
      return true
    },
  )

  assert.equal(
    await count(sql, 'ess_profile_change_request', `WHERE employee_id = $1 AND status = 'PENDING'`, [
      graph.employeeId,
    ]),
    1,
    'one open request, not two',
  )
})

integrationTest('9g. a no-op change and a field outside the allowlist are both refused', async () => {
  const { employee, user } = await seedProfile()

  await assert.rejects(
    () => submitPhoneChange(employee, user, HOME_PHONE),
    (error) => error.name === 'ConflictError',
    'requesting the value already on record is refused',
  )

  await assert.rejects(
    () =>
      profile.submit({
        employee,
        user,
        payload: { fieldKey: 'SALARY', proposedValue: '999999', reason: 'A raise' },
      }),
    (error) => error.name === 'ValidationError',
    'a field outside the catalogue cannot be requested',
  )

  assert.equal(await count(sql, 'ess_profile_change_request'), 0, 'neither refusal wrote a request')
})

integrationTest('9h. two concurrent approvals decide once and write the employee once', async () => {
  const { employee, user } = await seedProfile()
  const created = await submitPhoneChange(employee, user)

  const results = await Promise.allSettled([
    profile.approve({ user: reviewer, id: created.id, payload: {} }),
    profile.approve({ user: reviewer, id: created.id, payload: {} }),
  ])

  const fulfilled = results.filter((result) => result.status === 'fulfilled')
  assert.equal(fulfilled.length, 1, 'the request row lock lets exactly one decision through')

  const rejected = results.filter((result) => result.status === 'rejected')
  assert.equal(rejected.length, 1)
  assert.equal(rejected[0].reason.name, 'ConflictError')

  assert.equal(await employeePhone(), NEW_PHONE)
  assert.equal(
    await count(sql, 'core_audit_log', `WHERE entity_id = $1 AND action = 'APPROVE'`, [created.id]),
    1,
    'one approval audit row, not two',
  )
})

integrationTest('9i. an address change writes the address row and not the employee row', async () => {
  const { employee, user } = await seedProfile()

  const created = await profile.submit({
    employee,
    user,
    payload: {
      fieldKey: 'ADDRESS_CITY',
      proposedValue: 'Islamabad',
      reason: 'Moved to the capital',
    },
  })

  const before = await one(sql, `SELECT city FROM hr_employee_address WHERE employee_id = $1`, [
    graph.employeeId,
  ])
  assert.equal(before.city, 'Lahore', 'nothing moves before the decision')

  await profile.approve({ user: reviewer, id: created.id, payload: {} })

  const after = await one(sql, `SELECT city FROM hr_employee_address WHERE employee_id = $1`, [
    graph.employeeId,
  ])
  assert.equal(after.city, 'Islamabad', 'the address row carries the new value')
  assert.equal(await employeePhone(), HOME_PHONE, 'the employee row is untouched by an address change')
  assert.equal(
    await count(sql, 'hr_employee_address', 'WHERE employee_id = $1', [graph.employeeId]),
    1,
    'no duplicate address row was created',
  )
})

integrationTest('9j. a field with nothing on record is refused before a request is created', async () => {
  const { employee, user } = await seedProfile({ withAddress: false })

  await assert.rejects(
    () =>
      profile.submit({
        employee,
        user,
        payload: {
          fieldKey: 'ADDRESS_CITY',
          proposedValue: 'Karachi',
          reason: 'No address exists yet',
        },
      }),
    (error) => error.name === 'ConflictError',
    'a request to change a value that does not exist yet is not a change',
  )

  assert.equal(await count(sql, 'ess_profile_change_request'), 0)
})
