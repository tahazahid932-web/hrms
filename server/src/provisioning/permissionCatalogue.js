/**
 * Initial permission catalogue (Milestone A4).
 *
 * A permission code is `resource.action`, the convention the architecture already uses
 * (`DATABASE_ARCHITECTURE.md` section 13) and the codes the A3 route guards already require. The
 * `module` column groups a resource into a product module; the code itself stays `resource.action`
 * so a route never has to know which module owns a table.
 *
 * Only resources that exist in code are listed here. `PLANNED_PERMISSIONS` records the shape of
 * future modules for planning; it is never written by the provisioning command.
 */

/** Module that owns the organisation-structure reference data and the employee record. */
export const REFERENCE_DATA_MODULE = 'HR'

/** Module that owns attendance, its configuration and its calendar. */
export const ATTENDANCE_MODULE = 'ATTENDANCE'

/** Module that owns leave requests, balances, the accrual ledger and leave configuration. */
export const LEAVE_MODULE = 'LEAVE'

/**
 * Permission codes, grouped by resource. Roles reference these constants rather than strings, so a
 * typo in a role definition fails at import time instead of producing a role that grants nothing.
 */
export const PERMISSION = Object.freeze({
  ORGANISATION: Object.freeze({
    read: 'organisation.read',
    create: 'organisation.create',
    update: 'organisation.update',
  }),
  BRANCH: Object.freeze({
    read: 'branch.read',
    create: 'branch.create',
    update: 'branch.update',
  }),
  LOCATION: Object.freeze({
    read: 'location.read',
    create: 'location.create',
    update: 'location.update',
    delete: 'location.delete',
  }),
  DEPARTMENT: Object.freeze({
    read: 'department.read',
    create: 'department.create',
    update: 'department.update',
    delete: 'department.delete',
  }),
  DESIGNATION: Object.freeze({
    read: 'designation.read',
    create: 'designation.create',
    update: 'designation.update',
  }),
  POSITION: Object.freeze({
    read: 'position.read',
    create: 'position.create',
    update: 'position.update',
  }),
  EMPLOYEE: Object.freeze({
    read: 'employee.read',
    create: 'employee.create',
    update: 'employee.update',
  }),
  /**
   * Employment lifecycle operations (A6).
   *
   * Deliberately a separate group rather than more keys on `EMPLOYEE`: role definitions spread
   * `Object.values(PERMISSION.EMPLOYEE)`, so an action added there is granted by the spread and
   * never appears in the role's own entry. Keeping the verbs in their own group lets the two roles
   * that hold them — SYSTEM_ADMIN and HR_ADMIN — name them explicitly, so the approved assignment
   * is visible where it is decided and a later operation cannot be inherited by accident.
   */
  EMPLOYEE_LIFECYCLE: Object.freeze({
    confirm: 'employee.confirm',
    transfer: 'employee.transfer',
    promote: 'employee.promote',
    statusUpdate: 'employee.status_update',
    terminate: 'employee.terminate',
  }),
  /**
   * Attendance (A7). `attendance.read/update/approve` cover the record surface; shifts, work
   * schedules and assignments carry their own codes because they are configuration with a narrower
   * audience. There is no `attendance.create`: administrative entry on behalf of an employee is
   * deferred (BD-19), and a route that does not exist gets no permission.
   */
  ATTENDANCE: Object.freeze({
    read: 'attendance.read',
    update: 'attendance.update',
    approve: 'attendance.approve',
  }),
  SHIFT: Object.freeze({
    read: 'shift.read',
    create: 'shift.create',
    update: 'shift.update',
  }),
  WORK_SCHEDULE: Object.freeze({
    create: 'work_schedule.create',
    update: 'work_schedule.update',
  }),
  SCHEDULE: Object.freeze({
    assign: 'schedule.assign',
  }),
  LEAVE: Object.freeze({
    read: 'leave.read',
    approve: 'leave.approve',
    update: 'leave.update',
  }),
  LEAVE_BALANCE: Object.freeze({
    read: 'leave_balance.read',
    update: 'leave_balance.update',
  }),
  LEAVE_ACCRUAL: Object.freeze({
    execute: 'leave_accrual.execute',
  }),
  LEAVE_TYPE: Object.freeze({
    update: 'leave_type.update',
  }),
})

function define(resource, action, description, module = REFERENCE_DATA_MODULE, { sensitive = false } = {}) {
  return Object.freeze({
    code: `${resource}.${action.toLowerCase()}`,
    module,
    resource,
    action,
    description,
    isSensitive: sensitive,
  })
}

/**
 * The permissions this milestone provisions. Every one is enforced by an existing route; none is
 * speculative, and there is no wildcard.
 */
export const IMPLEMENTED_PERMISSIONS = Object.freeze([
  define('organisation', 'READ', 'View the organisation record'),
  define('organisation', 'CREATE', 'Create the organisation record during initial setup'),
  define('organisation', 'UPDATE', 'Change the organisation record and its legal details'),

  define('branch', 'READ', 'View branches'),
  define('branch', 'CREATE', 'Create a branch'),
  define('branch', 'UPDATE', 'Change a branch, including activating or deactivating it'),

  define('location', 'READ', 'View locations and the location hierarchy'),
  define('location', 'CREATE', 'Create a location inside a branch'),
  define('location', 'UPDATE', 'Change a location'),
  define('location', 'DELETE', 'Soft-delete a location'),

  define('department', 'READ', 'View departments and the department hierarchy'),
  define('department', 'CREATE', 'Create a department inside a branch'),
  define('department', 'UPDATE', 'Change a department'),
  define('department', 'DELETE', 'Soft-delete a department'),

  define('designation', 'READ', 'View designations'),
  define('designation', 'CREATE', 'Create a designation'),
  define('designation', 'UPDATE', 'Change a designation'),

  define('position', 'READ', 'View positions and their reporting lines'),
  define('position', 'CREATE', 'Create a position inside a department'),
  define('position', 'UPDATE', 'Change a position'),

  // Sensitive: these reads and writes carry personal data, so the flag records the fact for a
  // future policy layer. It does not change how A3 resolves a grant today.
  define('employee', 'READ', 'View the employee directory and employee profiles', REFERENCE_DATA_MODULE, { sensitive: true }),
  define('employee', 'CREATE', 'Create an employee record', REFERENCE_DATA_MODULE, { sensitive: true }),
  define('employee', 'UPDATE', 'Change an employee profile', REFERENCE_DATA_MODULE, { sensitive: true }),

  // Employment lifecycle (A6). One verb per operation, so an operator can grant confirmation
  // without granting termination. None of these is mapped to a system role.
  define('employee', 'CONFIRM', 'Confirm an employee out of probation', REFERENCE_DATA_MODULE, { sensitive: true }),
  define('employee', 'TRANSFER', 'Move an employee to a position in another department or branch', REFERENCE_DATA_MODULE, { sensitive: true }),
  define('employee', 'PROMOTE', 'Move an employee to a position with a different designation', REFERENCE_DATA_MODULE, { sensitive: true }),
  define('employee', 'STATUS_UPDATE', 'Change an employment status that is not terminal', REFERENCE_DATA_MODULE, { sensitive: true }),
  define('employee', 'TERMINATE', 'End an employment and set its terminal status', REFERENCE_DATA_MODULE, { sensitive: true }),

  // Attendance (A7). Record access is sensitive: it is personal data, and `attendance.update`
  // includes a direct administrative correction that overrides an employee's own punch.
  define('attendance', 'READ', 'View attendance records', ATTENDANCE_MODULE, { sensitive: true }),
  define('attendance', 'UPDATE', 'Write an administrative correction or finalize absences', ATTENDANCE_MODULE, { sensitive: true }),
  define('attendance', 'APPROVE', 'Approve or reject an attendance correction request', ATTENDANCE_MODULE, { sensitive: true }),

  define('shift', 'READ', 'View shifts, work schedules and holidays', ATTENDANCE_MODULE),
  define('shift', 'CREATE', 'Create a shift or a holiday', ATTENDANCE_MODULE),
  define('shift', 'UPDATE', 'Change a shift or a holiday', ATTENDANCE_MODULE),

  define('work_schedule', 'CREATE', 'Create a work schedule and its weekly pattern', ATTENDANCE_MODULE),
  define('work_schedule', 'UPDATE', 'Change a work schedule or replace its weekly pattern', ATTENDANCE_MODULE),

  define('schedule', 'ASSIGN', 'Assign a work schedule to an employee', ATTENDANCE_MODULE, { sensitive: true }),

  // Leave (LM). Seven codes, one dot each, and every action already exists in the enum: the
  // earlier planned `leave.request.*` names were invalid (two dots) and are gone.
  define('leave', 'READ', 'View leave requests, calendars and reports inside the assigned scope', LEAVE_MODULE, { sensitive: true }),
  define('leave', 'APPROVE', 'Approve, reject or return a leave request at a step', LEAVE_MODULE, { sensitive: true }),
  define('leave', 'UPDATE', 'Withdraw or cancel leave on behalf of an employee', LEAVE_MODULE, { sensitive: true }),
  define('leave_balance', 'READ', "View an employee's leave balance and ledger", LEAVE_MODULE, { sensitive: true }),
  define('leave_balance', 'UPDATE', 'Record an authorised opening balance or adjustment', LEAVE_MODULE, { sensitive: true }),
  define('leave_accrual', 'EXECUTE', 'Run accrual, carry-forward, expiry or a reconciliation', LEAVE_MODULE, { sensitive: true }),
  define('leave_type', 'UPDATE', 'Create and change leave types and policies', LEAVE_MODULE),
])

/** Every implemented code, sorted, for exact-set comparisons. */
export const IMPLEMENTED_PERMISSION_CODES = Object.freeze(
  IMPLEMENTED_PERMISSIONS.map((permission) => permission.code).sort(),
)

/**
 * Permissions for modules that do not exist yet. They are documentation and planning input only:
 * `provisionRbac` never reads this list, and a test asserts that none of these codes reaches the
 * database. Move an entry into `IMPLEMENTED_PERMISSIONS` in the milestone that implements it.
 */
export const PLANNED_PERMISSIONS = Object.freeze([
  Object.freeze({ code: 'payroll.run.approve', module: 'PAYROLL', plannedFor: 'Payroll' }),
  Object.freeze({ code: 'role_assignment.assign', module: 'AUTH', plannedFor: 'Administrative RBAC surface' }),
])
