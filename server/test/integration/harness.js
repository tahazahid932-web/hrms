import { hash } from '@node-rs/argon2'

/**
 * Shared integration fixtures and harness privileges.
 *
 * `resetDatabase` empties the disposable database. Five tables refuse `DELETE` and `TRUNCATE` by
 * trigger — that is their purpose — so the reset disables the user triggers as the table owner.
 * Nothing in `src/` may do that; it exists only here and only against a database whose name the
 * gate has already accepted as disposable.
 */

export const PASSWORD = 'correct horse battery staple'

const LOCKED_TABLES = [
  'core_audit_log',
  'hr_employment_history',
  'att_clock_event',
  'leave_accrual',
  'leave_application_status_history',
]

export async function resetDatabase(sql) {
  for (const table of LOCKED_TABLES) await sql.query(`ALTER TABLE "${table}" DISABLE TRIGGER USER`)

  const { rows } = await sql.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
  )
  await sql.query(`TRUNCATE ${rows.map((row) => `"${row.tablename}"`).join(', ')} CASCADE`)

  for (const table of LOCKED_TABLES) await sql.query(`ALTER TABLE "${table}" ENABLE TRIGGER USER`)
}

/**
 * Integration files share one database and every one of them truncates it, so they must not run at
 * the same time. Node's test runner executes files in parallel by default; a session-level advisory
 * lock makes the files queue instead, in whichever order the runner starts them.
 */
const INTEGRATION_LOCK = 814_263_951

export const lockDatabase = (sql) => sql.query('SELECT pg_advisory_lock($1)', [INTEGRATION_LOCK])

export const unlockDatabase = (sql) =>
  sql.query('SELECT pg_advisory_unlock($1)', [INTEGRATION_LOCK])

export const one = async (sql, query, params = []) => (await sql.query(query, params)).rows[0]

export const count = async (sql, table, where = '', params = []) =>
  (await one(sql, `SELECT count(*)::int AS n FROM "${table}" ${where}`, params)).n

/** One coherent graph: an organisation, a placement, two accounts and one employee each. */
export async function seedGraph(sql) {
  await resetDatabase(sql)

  const org = await one(
    sql,
    `INSERT INTO core_organization
       (id, legal_name, display_name, default_currency, timezone, fiscal_year_start_month, updated_at)
     VALUES (gen_random_uuid(), 'SW Legal Entity', 'Systems Workforce', 'USD', 'UTC', 1, now())
     RETURNING id`,
  )
  const branch = await one(
    sql,
    `INSERT INTO core_branch (id, organization_id, code, name, branch_type, updated_at)
     VALUES (gen_random_uuid(), $1, 'BR-1', 'Head Office', 'HEAD_OFFICE', now()) RETURNING id`,
    [org.id],
  )
  const department = await one(
    sql,
    `INSERT INTO org_department (id, branch_id, code, name, department_type, updated_at)
     VALUES (gen_random_uuid(), $1, 'DEP-1', 'Operations', 'OPERATIONAL', now()) RETURNING id`,
    [branch.id],
  )
  const designation = await one(
    sql,
    `INSERT INTO org_designation (id, code, title, grade_level, job_family, updated_at)
     VALUES (gen_random_uuid(), 'DES-1', 'Engineer', 3, 'TECHNICAL', now()) RETURNING id`,
  )
  const position = await one(
    sql,
    `INSERT INTO org_position (id, department_id, designation_id, code, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'POS-1', now()) RETURNING id`,
    [department.id, designation.id],
  )
  const employmentType = await one(
    sql,
    `INSERT INTO org_employment_type (id, code, name, updated_at)
     VALUES (gen_random_uuid(), 'PERM', 'Permanent', now()) RETURNING id`,
  )
  const statusActive = await one(
    sql,
    `INSERT INTO org_employment_status (id, code, name, status_category, updated_at)
     VALUES (gen_random_uuid(), 'ACTIVE', 'Active', 'ACTIVE', now()) RETURNING id`,
  )
  const passwordHash = await hash(PASSWORD)

  const makeAccount = async (email, username) =>
    one(
      sql,
      `INSERT INTO auth_user (id, email, username, password_hash, account_type, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 'EMPLOYEE', now()) RETURNING id`,
      [email, username, passwordHash],
    )

  const makeEmployee = async (number, userId) =>
    one(
      sql,
      `INSERT INTO hr_employee
         (id, employee_number, first_name, last_name, date_of_birth, gender, branch_id, department_id,
          position_id, employment_type_id, employment_status_id, hire_date, employee_category,
          user_id, updated_at)
       VALUES (gen_random_uuid(), $1, 'Test', $1, '1990-01-01', 'UNDISCLOSED', $2, $3, $4, $5, $6,
               '2024-01-01', 'OFFICE', $7, now())
       RETURNING id`,
      [number, branch.id, department.id, position.id, employmentType.id, statusActive.id, userId],
    )

  const user = await makeAccount('employee@example.test', 'employee')
  const otherUser = await makeAccount('other@example.test', 'other')
  const employee = await makeEmployee('E-0001', user.id)
  const otherEmployee = await makeEmployee('E-0002', otherUser.id)

  const leaveType = await one(
    sql,
    `INSERT INTO leave_type (id, code, name, is_paid, updated_at)
     VALUES (gen_random_uuid(), 'ANNUAL', 'Annual Leave', true, now()) RETURNING id`,
  )

  const role = await one(
    sql,
    `INSERT INTO auth_role (id, code, name, updated_at)
     VALUES (gen_random_uuid(), 'EMPLOYEE', 'Employee', now()) RETURNING id`,
  )

  return {
    orgId: org.id,
    branchId: branch.id,
    departmentId: department.id,
    positionId: position.id,
    employmentTypeId: employmentType.id,
    employmentStatusId: statusActive.id,
    userId: user.id,
    otherUserId: otherUser.id,
    employeeId: employee.id,
    otherEmployeeId: otherEmployee.id,
    leaveTypeId: leaveType.id,
    roleId: role.id,
  }
}
