import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import pg from 'pg'
import { count, lockDatabase, one, seedGraph, unlockDatabase } from './harness.js'
import { connectionString, integrationEnabled, integrationTest } from './support.js'

/**
 * Closes guarantees 3, 5, 13 and 16 of `DATABASE_READINESS.md` §6 that were previously `partial` or
 * `outstanding` only because no probe existed — not because the constraint was missing.
 *
 * These write straight to the tables on purpose: the constraint is the subject here, and a service
 * call would be refused earlier, by application code, which is exactly what a constraint test must
 * not rely on. Each probe asserts the SQLSTATE, so a probe that fails for the wrong reason is visible.
 */

let sql
let graph

before(async () => {
  if (!integrationEnabled) return

  sql = new pg.Client({ connectionString: connectionString() })
  await sql.connect()
  await lockDatabase(sql)
})

after(async () => {
  if (sql) {
    await unlockDatabase(sql).catch(() => {})
    await sql.end()
  }
})

const sqlStateOf = async (statement, parameters) => {
  try {
    await sql.query(statement, parameters)
    return null
  } catch (error) {
    return error.code
  }
}

async function newRole(code) {
  return one(
    sql,
    `INSERT INTO auth_role (id, code, name, updated_at)
     VALUES (gen_random_uuid(), $1, $1, now()) RETURNING id`,
    [code],
  )
}

integrationTest('G3. one employee per account and one live work email are both enforced', async () => {
  graph = await seedGraph(sql)

  const duplicateUserLink = await sqlStateOf(
    `INSERT INTO hr_employee
       (id, employee_number, first_name, last_name, date_of_birth, gender, work_email, user_id,
        branch_id, department_id, position_id, employment_type_id, employment_status_id, hire_date,
        employee_category, updated_at)
     VALUES (gen_random_uuid(), 'E-9001', 'Duplicate', 'Link', '1990-01-01', 'UNDISCLOSED',
             'dup.link@example.test', $1, $2, $3, $4, $5, $6, '2026-01-05', 'OFFICE', now())`,
    [
      graph.userId,
      graph.branchId,
      graph.departmentId,
      graph.positionId,
      graph.employmentTypeId,
      graph.employmentStatusId,
    ],
  )
  assert.equal(duplicateUserLink, '23505', 'a second live employee for one account is refused')

  await sql.query(`UPDATE hr_employee SET work_email = 'probe.owner@example.test' WHERE id = $1`, [
    graph.employeeId,
  ])

  const duplicateEmail = await sqlStateOf(
    `INSERT INTO hr_employee
       (id, employee_number, first_name, last_name, date_of_birth, gender, work_email, branch_id,
        department_id, position_id, employment_type_id, employment_status_id, hire_date,
        employee_category, updated_at)
     VALUES (gen_random_uuid(), 'E-9002', 'Duplicate', 'Email', '1990-01-01', 'UNDISCLOSED',
             (SELECT work_email FROM hr_employee WHERE id = $1), $2, $3, $4, $5, $6, '2026-01-05',
             'OFFICE', now())`,
    [
      graph.employeeId,
      graph.branchId,
      graph.departmentId,
      graph.positionId,
      graph.employmentTypeId,
      graph.employmentStatusId,
    ],
  )
  assert.equal(duplicateEmail, '23505', 'two live employees cannot share a work email')
})

integrationTest('G5. every scope type is a distinct grant, and the window must run forwards', async () => {
  graph = await seedGraph(sql)
  const role = await newRole('SCOPE-PROBE')

  const location = await one(
    sql,
    `INSERT INTO core_location (id, code, name, location_type, is_bookable, is_active, city, country, updated_at)
     VALUES (gen_random_uuid(), 'LOC-1', 'Head office', 'SITE', false, true, 'Lahore', 'Pakistan', now())
     RETURNING id`,
  )
  const otherLocation = await one(
    sql,
    `INSERT INTO core_location (id, code, name, location_type, is_bookable, is_active, city, country, updated_at)
     VALUES (gen_random_uuid(), 'LOC-2', 'Regional office', 'SITE', false, true, 'Karachi', 'Pakistan', now())
     RETURNING id`,
  )

  const grant = ({ scope, column = null, value = null, userId = graph.userId }) =>
    sqlStateOf(
      `INSERT INTO auth_user_role_assignment
         (id, user_id, role_id, scope_type${column === null ? '' : `, ${column}`}, effective_from, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3::"ScopeType"${column === null ? '' : ', $4'}, now(), now())`,
      column === null ? [userId, role.id, scope] : [userId, role.id, scope, value],
    )

  const scopes = [
    { scope: 'GLOBAL' },
    { scope: 'SELF' },
    { scope: 'BRANCH', column: 'branch_id', value: graph.branchId },
    { scope: 'DEPARTMENT', column: 'department_id', value: graph.departmentId },
    { scope: 'LOCATION', column: 'location_id', value: location.id },
  ]

  for (const entry of scopes) {
    assert.equal(await grant(entry), null, `the first ${entry.scope} grant is accepted`)

    const duplicate = await grant(entry)
    assert.ok(
      ['23505', '23P01'].includes(duplicate),
      `a duplicate ${entry.scope} grant of the same role is refused (got ${duplicate})`,
    )
  }

  const otherLocationGrant = await grant({
    scope: 'LOCATION',
    column: 'location_id',
    value: otherLocation.id,
  })
  assert.equal(otherLocationGrant, null, 'the same role at a different location is a different grant')

  const branchWithoutBranch = await sqlStateOf(
    `INSERT INTO auth_user_role_assignment (id, user_id, role_id, scope_type, effective_from, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'BRANCH', now(), now())`,
    [graph.otherUserId, role.id],
  )
  assert.equal(branchWithoutBranch, '23514', 'a BRANCH grant must name its branch')

  const backwardsWindow = await sqlStateOf(
    `INSERT INTO auth_user_role_assignment
       (id, user_id, role_id, scope_type, effective_from, effective_to, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'GLOBAL', '2026-06-01', '2026-05-01', now())`,
    [graph.otherUserId, role.id],
  )
  assert.equal(backwardsWindow, '23514', 'a grant cannot end before it starts')
})

integrationTest('G13. only ON_LEAVE may carry a leave link, and it must have one', async () => {
  graph = await seedGraph(sql)

  const leave = await one(
    sql,
    `INSERT INTO leave_application
       (id, application_number, employee_id, leave_type_id, start_date, end_date, total_days,
        entitlement_unit, is_retrospective, reason, status, updated_at)
     VALUES (gen_random_uuid(), 'LV-G13-1', $1, $2, '2027-02-01', '2027-02-02', 2,
             'WORKING_DAY', false, 'Constraint probe', 'DRAFT', now()) RETURNING id`,
    [graph.employeeId, graph.leaveTypeId],
  )

  const attendance = (status, leaveId) =>
    sqlStateOf(
      `INSERT INTO att_attendance_record
         (id, employee_id, work_date, status, source, worked_minutes, break_minutes, late_minutes,
          early_departure_minutes, is_corrected, leave_application_id, updated_at)
       VALUES (gen_random_uuid(), $1, '2027-02-01', $2, 'SYSTEM', 0, 0, 0, 0, false, $3, now())`,
      [graph.employeeId, status, leaveId],
    )

  assert.equal(await attendance('PRESENT', leave.id), '23514', 'a PRESENT day cannot cite leave')
  assert.equal(await attendance('ON_LEAVE', null), '23514', 'an ON_LEAVE day must cite leave')
  assert.equal(await attendance('ON_LEAVE', leave.id), null, 'and one that cites leave is accepted')
})

integrationTest('G16. one open profile change per field and one open cancellation per application', async () => {
  graph = await seedGraph(sql)

  const request = () =>
    sqlStateOf(
      `INSERT INTO ess_profile_change_request
         (id, employee_id, field_key, current_value, proposed_value, reason, status, submitted_at, updated_at)
       VALUES (gen_random_uuid(), $1, 'PERSONAL_PHONE', 'a', 'b', 'probe', $2, now(), now())`,
      [graph.employeeId, 'PENDING'],
    )

  assert.equal(await request(), null, 'the first pending request is accepted')
  assert.equal(await request(), '23505', 'a second pending request for the same field is refused')

  const decided = await request()
  assert.equal(decided, '23505', 'a decided request does not free the slot; the pending one still holds it')

  await sql.query(
    `UPDATE ess_profile_change_request
        SET status = 'APPROVED', decided_at = now(), decided_by_user_id = $2, applied_at = now()
      WHERE employee_id = $1 AND status = 'PENDING'`,
    [graph.employeeId, graph.otherUserId],
  )
  assert.equal(await request(), null, 'once the open request is decided, a new one is allowed')

  const leave = await one(
    sql,
    `INSERT INTO leave_application
       (id, application_number, employee_id, leave_type_id, start_date, end_date, total_days,
        entitlement_unit, is_retrospective, reason, status, updated_at)
     VALUES (gen_random_uuid(), 'LV-G16-1', $1, $2, '2027-03-01', '2027-03-02', 2,
             'WORKING_DAY', false, 'Constraint probe', 'DRAFT', now()) RETURNING id`,
    [graph.employeeId, graph.leaveTypeId],
  )

  const cancellation = (status, { decided = false } = {}) =>
    sqlStateOf(
      `INSERT INTO ess_leave_cancellation_request
         (id, leave_application_id, employee_id, reason, status, requested_by_user_id, submitted_at,
          decided_at, decided_by_user_id, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'probe', $3, $4, now(), $5, $6, now())`,
      [
        leave.id,
        graph.employeeId,
        status,
        graph.userId,
        decided ? new Date() : null,
        decided ? graph.otherUserId : null,
      ],
    )

  assert.equal(await cancellation('PENDING'), null, 'the first pending cancellation is accepted')
  assert.equal(
    await cancellation('PENDING'),
    '23505',
    'a second pending cancellation for the same application is refused',
  )
  assert.equal(
    await cancellation('APPROVED', { decided: true }),
    null,
    'a decided cancellation does not collide with the pending one',
  )

  assert.equal(
    await count(sql, 'ess_leave_cancellation_request', 'WHERE leave_application_id = $1', [leave.id]),
    2,
    'two rows exist: one pending, one decided',
  )
})
