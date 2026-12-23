/**
 * The permission codes the server implements, and the areas of the interface they gate.
 *
 * This file is a *copy* of the server's catalogue, which is the owner of the truth
 * (`server/src/provisioning/permissionCatalogue.js`). `test/access.test.js` reads that file and
 * fails when the two drift apart, so a code added on the server cannot silently go missing here.
 *
 * The client never decides authority. It uses these codes to decide what to *draw*, and every
 * request is still checked by the API. A list of permissions on the client is a description of the
 * interface, not a security control.
 */

/** Every implemented code, grouped the way the server groups them. */
export const PERMISSIONS = Object.freeze({
  ORGANISATION: Object.freeze({
    READ: 'organisation.read',
    CREATE: 'organisation.create',
    UPDATE: 'organisation.update',
  }),
  BRANCH: Object.freeze({ READ: 'branch.read', CREATE: 'branch.create', UPDATE: 'branch.update' }),
  LOCATION: Object.freeze({
    READ: 'location.read',
    CREATE: 'location.create',
    UPDATE: 'location.update',
    DELETE: 'location.delete',
  }),
  DEPARTMENT: Object.freeze({
    READ: 'department.read',
    CREATE: 'department.create',
    UPDATE: 'department.update',
    DELETE: 'department.delete',
  }),
  DESIGNATION: Object.freeze({
    READ: 'designation.read',
    CREATE: 'designation.create',
    UPDATE: 'designation.update',
  }),
  POSITION: Object.freeze({
    READ: 'position.read',
    CREATE: 'position.create',
    UPDATE: 'position.update',
  }),
  EMPLOYEE: Object.freeze({
    READ: 'employee.read',
    CREATE: 'employee.create',
    UPDATE: 'employee.update',
    CONFIRM: 'employee.confirm',
    TRANSFER: 'employee.transfer',
    PROMOTE: 'employee.promote',
    STATUS_UPDATE: 'employee.status_update',
    TERMINATE: 'employee.terminate',
  }),
  ATTENDANCE: Object.freeze({
    READ: 'attendance.read',
    UPDATE: 'attendance.update',
    APPROVE: 'attendance.approve',
  }),
  SCHEDULE: Object.freeze({
    SHIFT_READ: 'shift.read',
    SHIFT_CREATE: 'shift.create',
    SHIFT_UPDATE: 'shift.update',
    WORK_SCHEDULE_CREATE: 'work_schedule.create',
    WORK_SCHEDULE_UPDATE: 'work_schedule.update',
    ASSIGN: 'schedule.assign',
  }),
  LEAVE: Object.freeze({
    READ: 'leave.read',
    APPROVE: 'leave.approve',
    UPDATE: 'leave.update',
    TYPE_UPDATE: 'leave_type.update',
    BALANCE_READ: 'leave_balance.read',
    BALANCE_UPDATE: 'leave_balance.update',
    ACCRUAL_EXECUTE: 'leave_accrual.execute',
  }),
})

/** Flat list of every implemented code, alphabetical, exactly as the server exports it. */
export const IMPLEMENTED_PERMISSIONS = Object.freeze([
  'attendance.approve',
  'attendance.read',
  'attendance.update',
  'branch.create',
  'branch.read',
  'branch.update',
  'department.create',
  'department.delete',
  'department.read',
  'department.update',
  'designation.create',
  'designation.read',
  'designation.update',
  'employee.confirm',
  'employee.create',
  'employee.promote',
  'employee.read',
  'employee.status_update',
  'employee.terminate',
  'employee.transfer',
  'employee.update',
  'leave.approve',
  'leave.read',
  'leave.update',
  'leave_accrual.execute',
  'leave_balance.read',
  'leave_balance.update',
  'leave_type.update',
  'location.create',
  'location.delete',
  'location.read',
  'location.update',
  'organisation.create',
  'organisation.read',
  'organisation.update',
  'position.create',
  'position.read',
  'position.update',
  'schedule.assign',
  'shift.create',
  'shift.read',
  'shift.update',
  'work_schedule.create',
  'work_schedule.update',
])

/** The five system roles, with the labels the interface uses. Display names only, never authority. */
export const ROLE_LABELS = Object.freeze({
  SYSTEM_ADMIN: 'Administrator',
  HR_ADMIN: 'HR administrator',
  HR_MANAGER: 'HR manager',
  OPERATIONS_MANAGER: 'Operations manager',
  DEPARTMENT_MANAGER: 'Department manager',
})

/** True for a code this client knows about. Used by the navigation registry's own tests. */
export function isKnownPermission(code) {
  return IMPLEMENTED_PERMISSIONS.includes(code)
}
