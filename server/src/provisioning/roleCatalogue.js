import { PERMISSION } from './permissionCatalogue.js'

/**
 * Initial system role catalogue (Milestone A4).
 *
 * Every role here is a **system role** (`is_system = true`): a platform-defined bundle whose
 * permission mapping is owned by this catalogue, not by administrators. Ordinary roles, created
 * later through a reviewed administrative surface, are not system roles and are not listed here.
 *
 * Priorities are distinct on purpose. Q-11 requires that two roles able to grant the same
 * permission carry different priorities; giving every system role its own number satisfies that
 * by construction and makes the ranking explicit:
 *
 *   900 SYSTEM_ADMIN > 700 HR_ADMIN > 600 HR_MANAGER > 500 OPERATIONS_MANAGER > 400 DEPARTMENT_MANAGER
 *
 * Priority is not seniority. It decides which role wins when two roles grant the same permission
 * (F-1), and it is also the ceiling an administrator may delegate at (A3).
 *
 * Least privilege: no role grants a permission for a feature that does not exist, no role receives
 * an approval permission (none exists yet), and no role is given write access to a resource another
 * role already owns when read access is enough.
 *
 * A6 (employment lifecycle) is an approved policy, not a widening of that rule: `SYSTEM_ADMIN` and
 * `HR_ADMIN` are deliberately the only roles that may confirm, transfer, promote, change the status
 * of or terminate an employee. `HR_MANAGER`, `OPERATIONS_MANAGER` and `DEPARTMENT_MANAGER` hold none
 * of the five codes, and no role can receive them implicitly — a grant is an explicit
 * `auth_role_permission` row written by provisioning.
 */

const ALL_REFERENCE_DATA = Object.freeze([
  ...Object.values(PERMISSION.ORGANISATION),
  ...Object.values(PERMISSION.BRANCH),
  ...Object.values(PERMISSION.LOCATION),
  ...Object.values(PERMISSION.DEPARTMENT),
  ...Object.values(PERMISSION.DESIGNATION),
  ...Object.values(PERMISSION.POSITION),
])

/**
 * The A6 employment lifecycle set, enumerated rather than spread.
 *
 * Approved policy: exactly two roles hold it — SYSTEM_ADMIN and HR_ADMIN. `PERMISSION.EMPLOYEE` is
 * spread into roles, so a lifecycle verb added *there* would grant itself to every role that spreads
 * the group; enumerating the five codes here means a sixth operation cannot reach a role without an
 * explicit edit to this list, and a test pins the two roles that may carry it.
 */
const EMPLOYMENT_LIFECYCLE = Object.freeze([
  PERMISSION.EMPLOYEE_LIFECYCLE.confirm,
  PERMISSION.EMPLOYEE_LIFECYCLE.transfer,
  PERMISSION.EMPLOYEE_LIFECYCLE.promote,
  PERMISSION.EMPLOYEE_LIFECYCLE.statusUpdate,
  PERMISSION.EMPLOYEE_LIFECYCLE.terminate,
])

/** Read access to the whole organisation structure, without any write. */
const STRUCTURE_READ = Object.freeze([
  PERMISSION.ORGANISATION.read,
  PERMISSION.BRANCH.read,
  PERMISSION.LOCATION.read,
  PERMISSION.DEPARTMENT.read,
  PERMISSION.DESIGNATION.read,
  PERMISSION.POSITION.read,
])

/**
 * Attendance (A7). Two groups, because the approved matrix grants them together to the two
 * administrator roles and only `shift.read` to the rest: record access is the daily work, and
 * shift/schedule configuration is the narrower administrative job.
 */
const ATTENDANCE_ADMINISTRATION = Object.freeze([
  ...Object.values(PERMISSION.ATTENDANCE),
  ...Object.values(PERMISSION.SHIFT),
  ...Object.values(PERMISSION.WORK_SCHEDULE),
  PERMISSION.SCHEDULE.assign,
])

/** Attendance approval without configuration: managers approve their team's corrections only. */
const ATTENDANCE_APPROVAL = Object.freeze([
  PERMISSION.ATTENDANCE.read,
  PERMISSION.ATTENDANCE.approve,
  PERMISSION.SHIFT.read,
])

/** Attendance read without approval: an operations manager sees the records of their branches. */
const ATTENDANCE_READ = Object.freeze([PERMISSION.ATTENDANCE.read, PERMISSION.SHIFT.read])

/**
 * Leave (LM). The approved matrix is least privilege: only the two administrator roles hold the
 * full set, an HR manager runs the queue and may cancel on the employee's behalf, and a department
 * manager approves inside their department with the balance they need to decide. Configuration,
 * adjustments and accrual runs stay administrative.
 */
const LEAVE_ADMINISTRATION = Object.freeze([
  PERMISSION.LEAVE.read,
  PERMISSION.LEAVE.approve,
  PERMISSION.LEAVE.update,
  PERMISSION.LEAVE_BALANCE.read,
  PERMISSION.LEAVE_BALANCE.update,
  PERMISSION.LEAVE_ACCRUAL.execute,
  PERMISSION.LEAVE_TYPE.update,
])

/** Leave approval for managers: read, decide, adjust the request, and see the balance behind it. */
const LEAVE_APPROVAL = Object.freeze([
  PERMISSION.LEAVE.read,
  PERMISSION.LEAVE.approve,
  PERMISSION.LEAVE_BALANCE.read,
])

/** Leave read only: an operations manager needs team availability, not decisions. */
const LEAVE_READ = Object.freeze([PERMISSION.LEAVE.read])

export const SYSTEM_ROLE_CODE = Object.freeze({
  SYSTEM_ADMIN: 'SYSTEM_ADMIN',
  HR_ADMIN: 'HR_ADMIN',
  HR_MANAGER: 'HR_MANAGER',
  OPERATIONS_MANAGER: 'OPERATIONS_MANAGER',
  DEPARTMENT_MANAGER: 'DEPARTMENT_MANAGER',
})

export const SYSTEM_ROLES = Object.freeze([
  Object.freeze({
    code: SYSTEM_ROLE_CODE.SYSTEM_ADMIN,
    name: 'System Administrator',
    description:
      'Platform administration: full access to every implemented resource, including employee records and every employment lifecycle operation. Granted to the first administrator by the bootstrap command and to nobody else by default.',
    priority: 900,
    permissions: Object.freeze([
      ...ALL_REFERENCE_DATA,
      ...Object.values(PERMISSION.EMPLOYEE),
      ...EMPLOYMENT_LIFECYCLE,
      ...ATTENDANCE_ADMINISTRATION,
      ...LEAVE_ADMINISTRATION,
    ]),
  }),
  Object.freeze({
    code: SYSTEM_ROLE_CODE.HR_ADMIN,
    name: 'HR Administrator',
    description:
      'Owns the HR side of the organisation: creates and maintains departments, designations, positions and employee records, and performs employment lifecycle operations (confirm, transfer, promote, change status, terminate). Reads the structure above them but cannot change it.',
    priority: 700,
    permissions: Object.freeze([
      PERMISSION.ORGANISATION.read,
      PERMISSION.BRANCH.read,
      PERMISSION.LOCATION.read,
      PERMISSION.DEPARTMENT.read,
      PERMISSION.DEPARTMENT.create,
      PERMISSION.DEPARTMENT.update,
      PERMISSION.DEPARTMENT.delete,
      PERMISSION.DESIGNATION.read,
      PERMISSION.DESIGNATION.create,
      PERMISSION.DESIGNATION.update,
      PERMISSION.POSITION.read,
      PERMISSION.POSITION.create,
      PERMISSION.POSITION.update,
      ...Object.values(PERMISSION.EMPLOYEE),
      ...EMPLOYMENT_LIFECYCLE,
      ...ATTENDANCE_ADMINISTRATION,
      ...LEAVE_ADMINISTRATION,
    ]),
  }),
  Object.freeze({
    code: SYSTEM_ROLE_CODE.HR_MANAGER,
    name: 'HR Manager',
    description:
      'HR manager for one part of the organisation: reads the whole structure, maintains the departments and positions in the part assigned to them, and reads and updates the profiles of the employees there. Expected to be assigned at a DEPARTMENT scope.',
    priority: 600,
    permissions: Object.freeze([
      ...STRUCTURE_READ,
      PERMISSION.DEPARTMENT.update,
      PERMISSION.POSITION.update,
      PERMISSION.EMPLOYEE.read,
      PERMISSION.EMPLOYEE.update,
      ...ATTENDANCE_APPROVAL,
      PERMISSION.LEAVE.read,
      PERMISSION.LEAVE.approve,
      PERMISSION.LEAVE.update,
      PERMISSION.LEAVE_BALANCE.read,
    ]),
  }),
  Object.freeze({
    code: SYSTEM_ROLE_CODE.OPERATIONS_MANAGER,
    name: 'Operations Manager',
    description:
      'Owns physical locations: creates, changes and retires them. Reads the rest of the structure. Expected to be assigned at a BRANCH scope.',
    priority: 500,
    permissions: Object.freeze([
      ...STRUCTURE_READ,
      PERMISSION.LOCATION.create,
      PERMISSION.LOCATION.update,
      PERMISSION.LOCATION.delete,
      ...ATTENDANCE_READ,
      ...LEAVE_READ,
    ]),
  }),
  Object.freeze({
    code: SYSTEM_ROLE_CODE.DEPARTMENT_MANAGER,
    name: 'Department Manager',
    description:
      'Reads the organisation structure and the employee directory for the department they run. Carries no write permission: employee records are created and changed by HR, and location changes by operations.',
    priority: 400,
    permissions: Object.freeze([
      ...STRUCTURE_READ,
      PERMISSION.EMPLOYEE.read,
      ...ATTENDANCE_APPROVAL,
      ...LEAVE_APPROVAL,
    ]),
  }),
])

/** Every system role code, sorted. */
export const SYSTEM_ROLE_CODES = Object.freeze(SYSTEM_ROLES.map((role) => role.code).sort())

/** A role code to its permission codes, for the provisioning plan and the tests. */
export const SYSTEM_ROLE_PERMISSIONS = Object.freeze(
  Object.fromEntries(SYSTEM_ROLES.map((role) => [role.code, [...role.permissions].sort()])),
)
